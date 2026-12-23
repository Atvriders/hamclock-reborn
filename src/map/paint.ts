// The layers of the map, bottom to top. Things that only change with the window
// (coast, borders, lights) are drawn once and kept; day, night, aurora and the
// reach of a band are recomputed on a coarse raster and stretched over it.
import { geoGraticule, geoInterpolate } from 'd3-geo';
import type { Aurora, LatLon } from '../data/types.ts';
import { darkness } from '../lib/sky.ts';
import { subsolar } from '../lib/sun.ts';
import { token } from '../ui/canvas.ts';
import type { Atlas } from './atlas.ts';
import type { Field } from './coverage.ts';
import type { View } from './view.ts';

type G = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const D2R = Math.PI / 180;

const rgb = (name: string): [number, number, number] => {
  const h = token(name);
  return /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number] : [128, 128, 128];
};

export interface Still {
  base: OffscreenCanvas; lines: OffscreenCanvas; lights: OffscreenCanvas;
  /** the tiles of `lights` with anything in them, by their top left corner */
  lit: [number, number][];
  key: string;
}
const TILE = 40;

function sheet(v: View, ratio: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const c = new OffscreenCanvas(Math.max(1, Math.round(v.width * ratio)), Math.max(1, Math.round(v.height * ratio)));
  const g = c.getContext('2d')!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  return [c, g];
}

/** Everything that stays put while the view does. */
export function paintStill(v: View, atlas: Atlas | null, ratio: number, em: number, theme: string): Still {
  const [base, b] = sheet(v, ratio), [lines, l] = sheet(v, ratio), [lights, s] = sheet(v, ratio);

  b.fillStyle = v.disc ? 'rgb(0 0 0 / 0)' : token('--sea-day');
  b.fillRect(0, 0, v.width, v.height);
  if (v.disc) { b.fillStyle = token('--sea-day'); b.beginPath(); b.arc(v.disc.x, v.disc.y, v.disc.r, 0, 7); b.fill(); }
  if (atlas) {
    b.fillStyle = token('--land-day');
    v.each((path) => { b.beginPath(); path(atlas.land); b.fill(); }, b);
  }
  if (v.ends) {
    b.fillStyle = token('--ground');
    b.fillRect(0, 0, v.width, Math.max(0, v.ends[0]));
    b.fillRect(0, v.ends[1], v.width, Math.max(0, v.height - v.ends[1]));
  }

  l.lineJoin = 'round';
  const grid = geoGraticule().step([30, 30]).extentMajor([[-180, -90], [180, 90]]);
  v.each((path) => {
    l.strokeStyle = token('--coast');
    if (!v.disc) { l.globalAlpha = 0.13; l.lineWidth = 0.75; l.beginPath(); path(grid()); l.stroke(); }
    if (atlas) {
      l.globalAlpha = 0.26; l.lineWidth = 0.7; l.beginPath(); path(atlas.borders); l.stroke();
      l.globalAlpha = 0.72; l.lineWidth = Math.max(0.8, em * 0.055); l.beginPath(); path(atlas.coast); l.stroke();
    }
    l.globalAlpha = 1;
  }, l);

  const lit = new Set<string>();
  if (atlas) {
    const color = token('--lights');
    const dot = sprite(color, 24);
    s.globalCompositeOperation = 'lighter';
    const size = Math.max(0.55, Math.min(2.4, (em / 16) * Math.sqrt(v.zoom)));
    for (const p of atlas.lights) for (const [x, y] of v.spots(p.lat, p.lon)) {
      const r = size * (0.9 + 3.4 * p.glow ** 2.2);
      s.globalAlpha = Math.min(1, 0.22 + 0.7 * p.glow);
      s.drawImage(dot, x - r, y - r, r * 2, r * 2);
      for (const a of [x - r, x + r]) for (const c of [y - r, y + r]) if (a >= 0 && c >= 0 && a < v.width && c < v.height) lit.add(`${Math.floor(a / TILE)},${Math.floor(c / TILE)}`);
    }
  }
  return { base, lines, lights, lit: [...lit].map((k) => k.split(',').map((n) => +n * TILE) as [number, number]), key: `${v.key}/${ratio}/${theme}/${atlas ? 1 : 0}` };
}

/** Aurora percent at a place, smooth between the grid points. */
function chance(a: Aurora, cells: Uint8Array, lat: number, lon: number): number {
  const y = Math.max(0, Math.min(a.rows - 1.001, (lat - a.lat0) / a.dLat)), x = ((((lon - a.lon0) / a.dLon) % a.cols) + a.cols) % a.cols;
  const y0 = Math.floor(y), x0 = Math.floor(x), x1 = (x0 + 1) % a.cols, u = x - x0, v = y - y0, p = y0 * a.cols;
  return (cells[p + x0] * (1 - u) + cells[p + x1] * u) * (1 - v) + (cells[p + a.cols + x0] * (1 - u) + cells[p + a.cols + x1] * u) * v;
}

const sprites = new Map<string, OffscreenCanvas>();
/** A soft round glow, drawn once and stamped thousands of times. */
export function sprite(color: string, r: number): OffscreenCanvas {
  const key = `${color}/${r}`, had = sprites.get(key);
  if (had && !lost(had)) return had;
  const c = new OffscreenCanvas(r * 2, r * 2), g = c.getContext('2d')!, f = g.createRadialGradient(r, r, 0, r, r, r);
  f.addColorStop(0, color); f.addColorStop(0.22, `color-mix(in srgb, ${color} 55%, transparent)`); f.addColorStop(1, `color-mix(in srgb, ${color} 0%, transparent)`);
  g.fillStyle = f; g.fillRect(0, 0, r * 2, r * 2);
  sprites.set(key, c);
  return c;
}

/** The place under every point of the coarse raster, worked out once per view. */
export interface Raster { w: number; h: number; step: number; lat: Float32Array; lon: Float32Array; sin: Float32Array; cos: Float32Array; key: string }
export function makeRaster(v: View, step: number): Raster {
  const w = Math.ceil(v.width / step) + 1, h = Math.ceil(v.height / step) + 1, n = w * h;
  const r: Raster = { w, h, step, lat: new Float32Array(n), lon: new Float32Array(n), sin: new Float32Array(n), cos: new Float32Array(n), key: `${v.key}/${step}` };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = v.at(x * step, y * step);
    if (!p) { r.lat[i] = NaN; continue; }
    r.lat[i] = p.lat; r.lon[i] = p.lon; r.sin[i] = Math.sin(p.lat * D2R); r.cos[i] = Math.cos(p.lat * D2R);
  }
  return r;
}

export interface Moment { t: number; field: Field | null; aurora: Aurora | null; auroraBytes: Uint8Array | null; day: boolean }

/** The line where the field crosses `level`, smooth to a fraction of a raster step. */
function edge(f: Float32Array, w: number, h: number, step: number, level: number): Path2D {
  const path = new Path2D();
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x, a = f[i], b = f[i + 1], c = f[i + w + 1], d = f[i + w];
    if (Number.isNaN(a + b + c + d)) continue;
    const k = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
    if (k === 0 || k === 15) continue;
    const t = (p: number, q: number) => (level - p) / (q - p);
    const top = [x + t(a, b), y], right = [x + 1, y + t(b, c)], bottom = [x + t(d, c), y + 1], left = [x, y + t(a, d)];
    const line = (p: number[], q: number[]) => { path.moveTo(p[0] * step, p[1] * step); path.lineTo(q[0] * step, q[1] * step); };
    if (k === 1 || k === 14) line(left, top);
    else if (k === 2 || k === 13) line(top, right);
    else if (k === 4 || k === 11) line(right, bottom);
    else if (k === 8 || k === 7) line(bottom, left);
    else if (k === 3 || k === 12) line(left, right);
    else if (k === 6 || k === 9) line(top, bottom);
    else if (k === 5) { line(left, top); line(right, bottom); } else { line(top, right); line(bottom, left); }
  }
  return path;
}

/** A graphics card that resets or falls asleep takes its canvases with it. */
export const lost = (c: OffscreenCanvas): boolean => (c.getContext('2d') as { isContextLost?: () => boolean } | null)?.isContextLost?.() ?? false;

const scratch = new Map<string, OffscreenCanvas>();
/** Helper canvases, kept between frames. They are filled pixel by pixel, so they stay in main memory, where nothing can take them away. */
function small(name: string, w: number, h: number): OffscreenCanvasRenderingContext2D {
  let c = scratch.get(name);
  if (!c || lost(c)) { c = new OffscreenCanvas(w, h); c.getContext('2d', { willReadFrequently: true }); scratch.set(name, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c.getContext('2d')!;
}

/** Puts the picture for one moment together. */
export function paintMoment(g: G, v: View, still: Still, r: Raster, m: Moment, ratio: number) {
  const { w, h, step } = r, over = subsolar(m.t), sinD = Math.sin(over.lat * D2R), cosD = Math.cos(over.lat * D2R);
  const night = small('night', w, h), glow = small('glow', w, h);
  const nImg = night.createImageData(w, h), gImg = glow.createImageData(w, h), dImg = new Float32Array(w * h);
  const sea = rgb('--sea-day'), deep = rgb('--sea-night');
  // Multiplying by this turns the day colours into the night ones, sea and land alike
  const tint = sea.map((c, i) => Math.min(1, deep[i] / Math.max(1, c))) as [number, number, number];
  const reach = rgb('--open-3'), green = rgb('--aurora'), a = m.aurora, ab = m.auroraBytes;
  const strong = m.day ? 0.45 : 0.3, open = new Float32Array(m.field ? w * h : 0);

  for (let i = 0, k = 0; i < w * h; i++, k += 4) {
    if (Number.isNaN(r.lat[i])) { nImg.data[k] = nImg.data[k + 1] = nImg.data[k + 2] = nImg.data[k + 3] = 255; if (m.field) open[i] = NaN; continue; }
    const s = r.sin[i] * sinD + r.cos[i] * cosD * Math.cos((r.lon[i] - over.lon) * D2R);
    const d = darkness(Math.asin(Math.max(-1, Math.min(1, s))) / D2R);
    // The day side isn't flat either: a little brighter under the sun
    const lift = 0.86 + 0.14 * Math.max(0, Math.min(1, s * 1.6));
    for (let c = 0; c < 3; c++) nImg.data[k + c] = 255 * (lift * (1 - d) + d * tint[c]);
    nImg.data[k + 3] = 255;
    dImg[i] = d;

    let al = 0;
    if (m.field) {
      const f = m.field.at(r.lat[i], r.lon[i]);
      al = f > 0.02 ? strong * f ** 1.4 : 0;
      open[i] = r.lat[i] < -56 ? NaN : f; // no line across the ice, where nobody lives and every hop count shows
    }
    let ag = 0;
    if (a && ab && Math.abs(r.lat[i]) > 40) {
      ag = Math.min(0.7, (chance(a, ab, r.lat[i], r.lon[i]) / 100) * 1.5) * (0.25 + 0.75 * d);
    }
    if (al || ag) {
      const out = ag + al * (1 - ag);
      for (let c = 0; c < 3; c++) gImg.data[k + c] = (green[c] * ag + reach[c] * al * (1 - ag)) / out;
      gImg.data[k + 3] = 255 * out;
    }
  }
  night.putImageData(nImg, 0, 0); glow.putImageData(gImg, 0, 0);

  const W = v.width, H = v.height, put = (c: OffscreenCanvas) => g.drawImage(c, -step / 2, -step / 2, w * step, h * step);
  g.save();
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'low';
  if (v.disc) { g.beginPath(); g.arc(v.disc.x, v.disc.y, v.disc.r, 0, 7); g.clip(); }
  g.drawImage(still.base, 0, 0, W, H);
  g.globalCompositeOperation = 'multiply'; put(night.canvas);

  g.globalCompositeOperation = 'source-over'; put(glow.canvas);

  // City lights, tile by tile, as bright as it is dark there
  g.globalCompositeOperation = m.day ? 'source-over' : 'lighter';
  for (const [x, y] of still.lit) {
    const i = Math.min(h - 1, Math.round((y + TILE / 2) / step)) * w + Math.min(w - 1, Math.round((x + TILE / 2) / step)), d = dImg[i];
    if (d < 0.04) continue;
    g.globalAlpha = 0.85 * d;
    g.drawImage(still.lights, x * ratio, y * ratio, TILE * ratio, TILE * ratio, x, y, TILE, TILE);
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.drawImage(still.lines, 0, 0, W, H);
  if (m.field) {
    g.strokeStyle = token('--open-4'); g.globalAlpha = 0.7; g.lineWidth = Math.max(1, step / 4); g.lineCap = 'round';
    g.stroke(edge(open, w, h, step, 0.62));
    g.globalAlpha = 1;
  }
  // The world fades out under the panels, at the sides and below
  const f = v.free;
  if (!v.disc && f.x > 40) {
    const dark = token('--ground'), fade = (shade: CanvasGradient, most: number) => {
      shade.addColorStop(0, `color-mix(in srgb, ${dark} 0%, transparent)`); shade.addColorStop(1, `color-mix(in srgb, ${dark} ${most}%, transparent)`);
      return shade;
    };
    for (const [from, to] of [[f.x, 0], [f.x + f.w, W]]) {
      g.fillStyle = fade(g.createLinearGradient(from, 0, to, 0), 72); g.fillRect(Math.min(from, to), 0, Math.abs(to - from), H);
    }
    const foot = f.y + f.h, end = Math.min(H, v.ends ? v.ends[1] : H);
    if (end - foot > 40) { g.fillStyle = fade(g.createLinearGradient(0, foot, 0, end), 100); g.fillRect(0, foot, W, H - foot); }
  }
  g.restore();
}

/** Heading ring and distance circles round the beam view. */
export function paintRing(g: CanvasRenderingContext2D, v: View, em: number, units: 'metric' | 'imperial') {
  if (!v.disc) return;
  const { x, y, r } = v.disc;
  g.save();
  g.strokeStyle = token('--line-2'); g.lineWidth = 1;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let a = 0; a < 360; a += 5) {
    const big = a % 30 === 0, s = Math.sin(a * D2R), c = Math.cos(a * D2R), len = big ? em * 0.5 : em * 0.25;
    g.globalAlpha = big ? 0.9 : 0.5;
    g.beginPath(); g.moveTo(x + s * r, y - c * r); g.lineTo(x + s * (r + len), y - c * (r + len)); g.stroke();
    if (big) {
      g.globalAlpha = 1; g.fillStyle = token('--ink-2'); g.font = `500 ${em * 0.78}px ${token('--display')}`;
      const n = a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a).padStart(3, '0');
      g.fillText(n, x + s * (r + em * 1.12), y - c * (r + em * 1.05));
      g.globalAlpha = 0.16; g.beginPath(); g.moveTo(x, y); g.lineTo(x + s * r, y - c * r); g.stroke();
    }
  }
  const perKm = (r * v.zoom) / (Math.PI * 6371), each = units === 'metric' ? 5000 : 3000 * 1.609344;
  g.font = `400 ${em * 0.66}px ${token('--text')}`; g.fillStyle = token('--ink-3');
  for (let d = each, n = 1; d * perKm < r - 4; d += each, n++) {
    g.globalAlpha = 0.28; g.setLineDash([2, 4]); g.beginPath(); g.arc(x, y, d * perKm, 0, 7); g.stroke(); g.setLineDash([]);
    g.globalAlpha = 0.9; g.fillText(units === 'metric' ? `${n * 5},000 km` : `${n * 3},000 mi`, x, y + d * perKm - em * 0.45);
  }
  g.restore();
}

/** A bit of light on its way from a to b; `k` runs from 0 to 1. */
export function paintPulse(g: CanvasRenderingContext2D, v: View, a: LatLon, b: LatLon, k: number, color: string, em: number) {
  const along = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]), dot = sprite(color, 24);
  for (let i = 0; i < 14; i++) {
    const at = k - i * 0.011;
    if (at < 0 || at > 1) continue;
    const [lon, lat] = along(at), r = em * (0.52 - i * 0.03);
    g.globalAlpha = (1 - i / 14) * Math.min(1, 8 * (1 - k));
    for (const [x, y] of v.spots(lat, lon)) g.drawImage(dot, x - r, y - r, r * 2, r * 2);
  }
  g.globalAlpha = 1;
}

/** The line a signal follows. */
export function paintPath(g: CanvasRenderingContext2D, v: View, a: LatLon, b: LatLon, color: string, width: number) {
  g.save(); g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round';
  v.each((path) => { g.beginPath(); path({ type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] }); g.stroke(); }, g);
  g.restore();
}
