// Who is really hearing whom, measured.
//
// WSPR stations are automatic beacons that announce their own power, so every
// report can be turned into "how strong would 100 W have been". wspr.live puts
// all reports into a public database run by volunteers. We ask it for the whole
// world at once, as a table of 5 x 10 degree squares, and cut each visitor's
// surroundings out of that table here: a thousand visitors cost it nothing.
//
//   wspr        the last 30 minutes
//   wspr.hours  the last 24 whole hours, one query each, kept on disk
import { defineFeed, feed, getJson, NotModified } from './core.js';
import { BANDS, distanceKm, regionOf, wrapLon } from '../shared/regions.js';

const HOUR = 3_600_000;
const MINUTES = 30;          // length of the "now" window
const LATE = 8 * 60_000;     // reports for an hour keep arriving for some minutes after it
const PAUSE = 15_000;        // between two history queries
const RADII = [500, 800, 1200, 1800]; // km around the visitor
const ENOUGH = 40;           // pairs in the window: a fair picture of the bands
// The table has 4,000 rows or more at any time of day. Far fewer means that the
// reports are not getting through, which must not be shown as dead bands.
const FEW_ROWS = 800;

// 2 m has too few beacons to say anything about
const BAND = new Map(BANDS.filter((b) => b.id !== '2m').map((b) => [b.wspr, b.id]));

// ── Squares and rows ────────────────────────────────────────────────────────

const COLS = 36, SQUARES = 36 * COLS; // counted from 90 S, 180 W, eastward first

/** Number of the square a point is in; NaN outside the world. */
const squareAt = (lat, lon) => (lat >= -90 && lat <= 90 && lon >= -180 && lon < 180
  ? Math.min(35, Math.floor((lat + 90) / 5)) * COLS + Math.floor((lon + 180) / 10) : NaN);

// Antarctic stations are heard all over the world, and ships and balloons turn up
// in the middle of an ocean. No region covers those, and the nearest one would
// turn them into openings to Southern Africa or Southeast Asia.
const CENTRE = Array.from({ length: SQUARES }, (_, n) => {
  const lat = Math.floor(n / COLS) * 5 - 87.5, lon = (n % COLS) * 10 - 175;
  return { lat, lon, region: lat < -60 ? null : regionOf(lat, lon, 3000) };
});

/**
 * The answer's rows as flat numbers, four each: where (band, transmitting and
 * receiving square in one number), pairs, snr, reports. Small in memory and on
 * disk, and quick to walk through.
 */
export function parseTable(raw) {
  if (!Array.isArray(raw?.data)) throw new Error('the answer had no table of reports');
  const out = [];
  for (const row of raw.data) {
    if (!Array.isArray(row) || row.length < 8 || row.includes(null)) continue;
    const [band, a, b, c, d, reports, pairs, snr] = row.map(Number);
    const where = (band * SQUARES + squareAt(a, b)) * SQUARES + squareAt(c, d);
    if (!BAND.has(band) || !Number.isInteger(where) || !(pairs > 0) || !(reports > 0) || !Number.isFinite(snr)) continue;
    out.push(where, pairs, snr, reports);
  }
  if (!out.length && raw.data.length) throw new Error('none of the reports could be read');
  return out;
}

// `q` is the signal the better quarter of the reports reaches, scaled to 100 W (50 dBm).
// No callsign begins with 0, 1 or Q. Balloons use those to send temperatures and
// voltages, packed into the fields for place and power: 20 stations hearing one
// overhead would pass for a strong opening to wherever the numbers happen to point.
export const queryUrl = (when) => `https://db1.wspr.live/?enable_http_compression=1&query=${encodeURIComponent(
  'SELECT band, toInt16(floor(tx_lat/5)*5) AS a, toInt16(floor(tx_lon/10)*10) AS b, '
  + 'toInt16(floor(rx_lat/5)*5) AS c, toInt16(floor(rx_lon/10)*10) AS d, '
  + 'count() AS n, uniqExact(tx_sign, rx_sign) AS p, toInt16(quantile(0.75)(snr - power + 50)) AS q '
  + `FROM wspr.rx WHERE ${when} AND band IN (${[...BAND.keys()].join()}) AND distance > 300 AND NOT match(tx_sign, '^[01Q]') `
  + 'GROUP BY band,a,b,c,d FORMAT JSONCompact')}`;

// ── The two feeds ───────────────────────────────────────────────────────────

defineFeed({
  key: 'wspr', source: 'WSPR.live', everyMs: 10 * 60_000, freshMs: 25 * 60_000, delayMs: 1_500,
  load: async () => {
    const rows = parseTable(await getJson(queryUrl(`time > now() - INTERVAL ${MINUTES} MINUTE`), { timeout: 30_000 }));
    if (rows.length < FEW_ROWS * 4) throw new Error('hardly any reports came in');
    return { rows };
  },
});

/** Start times of the 24 whole hours worth having, newest first. */
export function wantedHours(now) {
  const last = Math.floor((now - LATE) / HOUR) * HOUR - HOUR;
  return Array.from({ length: 24 }, (_, k) => last - k * HOUR);
}

/**
 * Fetches one missing hour, the newest first. One that gave trouble waits until
 * the others have had their turn, so a hole at the source can't block the rest.
 * Returns `previous` itself when nothing is missing.
 */
export async function loadHours({ previous, state, now, get = getJson }) {
  const want = wantedHours(now), held = new Map((previous?.hours ?? []).map((h) => [h.t, h]));
  const asked = (state.asked ??= new Map()), times = (t) => asked.get(t) ?? 0;
  const t = want.filter((h) => !held.has(h)).sort((a, b) => times(a) - times(b) || b - a)[0];
  if (t === undefined) return previous;

  asked.set(t, times(t) + 1);
  const from = t / 1000;
  const table = parseTable(await get(queryUrl(`time >= toDateTime(${from}) AND time < toDateTime(${from + 3600})`), { timeout: 30_000 }));
  // After the third time we believe it: the source really has little for that hour
  if (table.length < FEW_ROWS * 4 && times(t) < 3) throw new Error('hardly any reports for that hour');
  held.set(t, { t, rows: table });
  for (const h of asked.keys()) if (held.has(h) || !want.includes(h)) asked.delete(h);
  return { hours: want.filter((h) => held.has(h)).reverse().map((h) => held.get(h)) };
}

/** How long until the next hour should be asked for. */
export function pauseAfter(data, now) {
  const want = wantedHours(now), held = new Set(data.hours.map((h) => h.t));
  return want.every((t) => held.has(t)) ? Math.max(PAUSE, want[0] + 2 * HOUR + LATE - now) : PAUSE;
}

const history = defineFeed({
  key: 'wspr.hours', source: 'WSPR.live', everyMs: PAUSE, freshMs: 2.5 * HOUR, delayMs: 8_000,
  load: async (ctx) => {
    history.everyMs = HOUR; // should this fail, the waits grow from half a minute towards this
    const data = await loadHours(ctx);
    history.everyMs = pauseAfter(data, ctx.now);
    if (data === ctx.previous) throw new NotModified();
    return data;
  },
});

// ── One visitor's view ──────────────────────────────────────────────────────

/**
 * Everything in a table with one end near and the other far, gathered per band
 * and far square, both directions apart. Paths inside the near area say nothing
 * about distance and are left out.
 */
function gather(rows, near) {
  const found = new Map();
  for (let i = 0; i < rows.length; i += 4) {
    const where = rows[i], to = where % SQUARES, from = Math.floor(where / SQUARES) % SQUARES;
    if (near[from] === near[to]) continue;
    const far = near[from] ? to : from;
    if (!CENTRE[far].region) continue;
    const band = Math.floor(where / (SQUARES * SQUARES)), id = band * SQUARES + far;
    let p = found.get(id);
    if (!p) found.set(id, p = { band, far, pairs: 0, reports: 0, out: [], in: [] });
    p.pairs += rows[i + 1]; p.reports += rows[i + 3];
    (near[from] ? p.out : p.in).push(i);
  }
  return found;
}

/** The better quarter again, now over several near squares, one vote per pair. */
function strength(rows, cells) {
  cells.sort((i, j) => rows[j + 2] - rows[i + 2]);
  let pairs = 0; for (const i of cells) pairs += rows[i + 1];
  let votes = pairs / 4;
  return { pairs, snr: rows[cells.find((i) => (votes -= rows[i + 1]) <= 0) + 2] };
}

// Some stations announce the wrong power, so a value needs two pairs behind it
// if there is one that has them.
const best = (list) => {
  const sure = list.filter((x) => x.pairs >= 2);
  return Math.max(...(sure.length ? sure : list).map((x) => x.snr));
};
const signal = (rows, p) => best([p.out, p.in].filter((c) => c.length).map((c) => strength(rows, c)));

/**
 * @param {{ lat: number, lon: number }} here
 * @param {number[]} rows   the last 30 minutes, from parseTable
 * @param {{ t: number, rows: number[] }[]} hours
 */
export function slice(here, rows, hours) {
  const away = CENTRE.map((c) => distanceKm(here.lat, here.lon, c.lat, c.lon));
  let radiusKm, near, found;
  for (radiusKm of RADII) {
    near = Uint8Array.from(away, (km) => (km <= radiusKm ? 1 : 0));
    near[squareAt(here.lat, here.lon)] = 1; // even if its centre is a long way off
    found = [...gather(rows, near).values()];
    if (found.reduce((sum, p) => sum + p.pairs, 0) >= ENOUGH) break;
  }

  const paths = found.map((p) => ({
    band: BAND.get(p.band), lat: CENTRE[p.far].lat, lon: CENTRE[p.far].lon, region: CENTRE[p.far].region,
    km: Math.round(away[p.far]), reports: p.reports, pairs: p.pairs, snr: signal(rows, p),
    dir: !p.in.length ? 'out' : !p.out.length ? 'in' : 'both',
  })).sort((a, b) => b.pairs - a.pairs || b.snr - a.snr || a.km - b.km);

  const past = [];
  for (const h of hours) {
    const groups = new Map();
    for (const p of gather(h.rows, near).values()) {
      const key = `${BAND.get(p.band)} ${CENTRE[p.far].region}`, squares = groups.get(key);
      const one = { pairs: p.pairs, snr: signal(h.rows, p) };
      if (squares) squares.push(one); else groups.set(key, [one]);
    }
    for (const [key, squares] of groups) {
      const [band, region] = key.split(' ');
      past.push({ t: h.t, band, region, pairs: squares.reduce((sum, s) => sum + s.pairs, 0), snr: best(squares) });
    }
  }
  return { lat: here.lat, lon: here.lon, radiusKm, minutes: MINUTES, paths, past };
}

const MAX_PLACES = 200;
const places = new Map();
let basis = [];

/** Feed<Reception> for a place, to the nearest degree: the squares are far coarser anyway. */
export function reception({ lat, lon }, now = Date.now()) {
  const window = feed('wspr'), past = feed('wspr.hours');
  // `at` belongs to the last 30 minutes, the part that ages quickly
  const failing = [window, past].find((f) => f.error && (f.at === null || now - f.at > f.freshMs));
  const answer = (data) => ({ data, at: window.at, freshMs: window.freshMs, error: failing?.error ?? null, source: window.source });
  if (!window.data) return answer(null);

  const hour = Math.floor(now / HOUR);
  if (basis[0] !== window.data || basis[1] !== past.data || basis[2] !== hour) {
    places.clear();
    basis = [window.data, past.data, hour];
  }
  const here = { lat: Math.round(lat), lon: wrapLon(Math.round(lon)) }, id = `${here.lat} ${here.lon}`;
  let data = places.get(id);
  if (!data) {
    if (places.size >= MAX_PLACES) places.delete(places.keys().next().value);
    // While the source is down, yesterday's hours must not linger as "the last 24"
    const hours = (past.data?.hours ?? []).filter((h) => h.t >= (hour - 25) * HOUR);
    places.set(id, data = slice(here, window.data.rows, hours));
  }
  return answer(data);
}
