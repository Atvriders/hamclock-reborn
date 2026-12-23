// KC2G's ionosphere forecast, as numbers.
//
// prop.kc2g.com publishes, every 15 minutes, a map of the 3000 km MUF for now
// and each of the next 24 hours: a model corrected by real ionosondes. The maps
// come as contour lines. A contour line is an exact measurement along its whole
// length, so the grid is rebuilt by pinning the cells a line crosses to its
// value, nudging the cells just beside it a little higher or lower (the higher
// side is on the left), and relaxing everything in between (Laplace).
//
// Checked on 2026-12-22 against KC2G's own point-to-point answers for nine paths
// over 25 hours: MUF within 10 % rms, same open/closed answer 95 % of the time.
import { setImmediate as breathe } from 'node:timers/promises';
import { defineFeed, getJson, NotModified } from './core.js';

const BASE = 'https://prop.kc2g.com';
const STEP = 2, COLS = 180, ROWS = 91;
const HOURS = 24;
const FOF2_EVERY = 3; // the MUF/foF2 ratio drifts slowly, every third hour is plenty

const wrap = (x) => ((x % COLS) + COLS) % COLS;
const cell = (lat, lon) =>
  Math.max(0, Math.min(ROWS - 1, Math.round((lat + 90) / STEP))) * COLS + wrap(Math.round((lon + 180) / STEP));

/** Contour lines (GeoJSON LineStrings with `level-value`) to ROWS x COLS values. */
export function gridFromContours(geo) {
  const lines = (geo?.features || []).filter((f) => f?.geometry?.type === 'LineString' && Number.isFinite(f.properties?.['level-value']));
  if (lines.length < 3) throw new Error('forecast map had no contour lines');
  const size = ROWS * COLS;
  const sum = new Float64Array(size), weight = new Float64Array(size);
  const put = (lat, lon, v, w) => { const k = cell(lat, lon); sum[k] += v * w; weight[k] += w; };

  for (const f of lines) {
    const level = f.properties['level-value'], pts = f.geometry.coordinates;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], dx = pts[i][0] - x0, dy = pts[i][1] - y0;
      const len = Math.hypot(dx, dy);
      if (!(len > 0) || len > 40) continue; // a jump across the date line, not a line
      const n = Math.max(1, Math.ceil(len)), nx = (-dy / len) * 1.6 * STEP, ny = (dx / len) * 1.6 * STEP;
      for (let j = 0; j < n; j++) {
        const x = x0 + (dx * (j + 0.5)) / n, y = y0 + (dy * (j + 0.5)) / n;
        put(y, x, level, 1);
        if (Math.abs(y + ny) <= 90) put(y + ny, x + nx, level * 1.042, 0.02);
        if (Math.abs(y - ny) <= 90) put(y - ny, x - nx, level * 0.958, 0.02);
      }
    }
  }

  const g = new Float32Array(size), seen = new Uint8Array(size), pinned = new Uint8Array(size), queue = [];
  for (let k = 0; k < size; k++) if (weight[k] > 0) { g[k] = sum[k] / weight[k]; pinned[k] = seen[k] = 1; queue.push(k); }

  // Start every free cell from its nearest pinned one, then let it settle
  for (let h = 0; h < queue.length; h++) {
    const k = queue[h], y = Math.floor(k / COLS), x = k % COLS;
    for (const [yy, xx] of [[y, wrap(x + 1)], [y, wrap(x - 1)], [y + 1, x], [y - 1, x]]) {
      const n = yy * COLS + xx;
      if (yy >= 0 && yy < ROWS && !seen[n]) { seen[n] = 1; g[n] = g[k]; queue.push(n); }
    }
  }
  for (let pass = 0; pass < 260; pass++) {
    for (let y = 0; y < ROWS; y++) {
      const cx = 1 / Math.max(0.05, Math.cos(((-90 + y * STEP) * Math.PI) / 180) ** 2);
      for (let x = 0; x < COLS; x++) {
        const k = y * COLS + x;
        if (pinned[k]) continue;
        let s = (g[y * COLS + wrap(x + 1)] + g[y * COLS + wrap(x - 1)]) * cx, c = 2 * cx;
        if (y > 0) { s += g[k - COLS]; c++; }
        if (y < ROWS - 1) { s += g[k + COLS]; c++; }
        g[k] += 1.7 * (s / c - g[k]);
      }
    }
  }
  return g;
}

// One printable character per cell on a log scale: 91 steps, so about 2 % each
// for the MUF. Same alphabet as src/lib/grid.ts. A fifth of the size of base64
// once gzipped, because equal neighbours stay equal.
const ALPHABET = Array.from({ length: 92 }, (_, i) => String.fromCharCode(35 + i)).filter((c) => c !== '\\').join('');

/** One layer as text. */
function encode(layer, lo, hi) {
  const top = ALPHABET.length - 1, k = top / Math.log(hi / lo);
  let cells = '';
  for (const v of layer) cells += ALPHABET[Math.max(0, Math.min(top, Math.round(Math.log(Math.max(lo, v) / lo) * k)))];
  return cells;
}
/** What a cell of a finished grid says, the way the screen reads it. */
const decode = (g, i) => g.lo * (g.hi / g.lo) ** (ALPHABET.indexOf(g.cells[i]) / (ALPHABET.length - 1));

export function packGrid(hours, layers, shape) {
  const { lat0, lon0, step, rows, cols, lo, hi } = shape;
  const g = { hours, lat0, lon0, dLat: step, dLon: step, rows, cols, lo, hi, cells: layers.map((layer) => encode(layer, lo, hi)).join('') };
  // Read some of it back. When this was one function with everything in its big loop, Node 24
  // now and then returned the limits of the call before along with the new cells (an optimiser
  // fault, seen in 6 % of test runs). On such a scale every band looks closed for an hour.
  const size = rows * cols;
  layers.forEach((layer, n) => {
    for (const i of [0, size >> 1, size - 1]) {
      const want = Math.max(shape.lo, Math.min(shape.hi, layer[i]));
      if (!(Math.abs(decode(g, n * size + i) / want - 1) < 0.03)) throw new Error('the forecast did not survive being packed');
    }
  });
  return g;
}

/** Average of the 3 x 3 cells around every third cell: a smooth 6-degree grid. */
function thin(g) {
  const out = [];
  for (let y = 0; y < ROWS; y += 3) for (let x = 0; x < COLS; x += 3) {
    let s = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      if (y + j >= 0 && y + j < ROWS) { s += g[(y + j) * COLS + wrap(x + i)]; n++; }
    }
    out.push(s / n);
  }
  return out;
}

/**
 * @param {number[]} hours   epoch ms of each MUF layer
 * @param {Float32Array[]} muf  one grid per hour
 * @param {Map<number, Float32Array>} fof2  layer index -> foF2 grid
 */
export function packForecast(hours, muf, fof2, ssn) {
  const known = [...fof2.keys()].sort((a, b) => a - b);
  const factor = known.map((h) => thin(muf[h].map((v, k) => Math.max(2, Math.min(4.4, v / Math.max(0.5, fof2.get(h)[k]))))));
  return {
    muf: packGrid(hours, muf, { lat0: -90, lon0: -180, step: STEP, rows: ROWS, cols: COLS, lo: 2, hi: 60 }),
    m: packGrid(known.map((h) => hours[h]), factor, { lat0: -90, lon0: -180, step: STEP * 3, rows: (ROWS - 1) / 3 + 1, cols: COLS / 3, lo: 2, hi: 4.4 }),
    ssn: Math.round(Math.max(0, ssn) * 10) / 10,
  };
}

const mapUrl = (kind, h) => `${BASE}/renders/current/${kind}-normal-${h ? `${h}h` : 'now'}.geojson`;

export async function loadForecast({ state, previous, get = getJson }) {
  const run = await get(`${BASE}/api/latest_run.json`);
  const hours = (run?.maps || []).slice(0, HOURS + 1).map((m) => m.ts * 1000);
  if (hours.length !== HOURS + 1 || hours.some((t, i) => !Number.isFinite(t) || (i && t <= hours[i - 1]))) throw new Error('forecast run was incomplete');
  if (previous && state.run === run.run_id) throw new NotModified();

  const jobs = [];
  for (let h = 0; h <= HOURS; h++) { jobs.push(['mufd', h]); if (h % FOF2_EVERY === 0) jobs.push(['fof2', h]); }
  const muf = [], fof2 = new Map();
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const grid = gridFromContours(await get(mapUrl(...job)));
      if (job[0] === 'mufd') muf[job[1]] = grid; else fof2.set(job[1], grid);
      await breathe(); // each map is ~60 ms of arithmetic; let visitors in between
    }
  }));
  // The maps are replaced in place: if a new run landed meanwhile, we hold a mix
  const after = await get(`${BASE}/api/latest_run.json`);
  if (after?.run_id !== run.run_id) throw new Error('a new forecast arrived while reading the old one');
  const packed = packForecast(hours, muf, fof2, run.essn);
  state.run = run.run_id;
  return packed;
}

defineFeed({
  key: 'forecast', source: 'KC2G', everyMs: 45 * 60_000, freshMs: 3 * 3_600_000, delayMs: 2_000, saveState: true,
  load: loadForecast,
  valid: (d) => d.muf?.hours.length === HOURS + 1 && d.muf.cells.length === (HOURS + 1) * ROWS * COLS,
});
