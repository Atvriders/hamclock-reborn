// How the round world becomes a flat picture. Two ways:
//   flat  the whole world side by side, your longitude in the middle, repeating
//         under the panels at both edges
//   beam  the world as your antenna sees it: distance from the centre is
//         distance from you, direction is the heading to turn to
import { geoAzimuthalEquidistant, geoPath, geoProjection, type GeoPath, type GeoProjection } from 'd3-geo';
import type { LatLon } from '../data/types.ts';

export interface Box { x: number; y: number; w: number; h: number }
export interface View {
  kind: 'flat' | 'beam';
  width: number; height: number;
  free: Box;
  /** every place this point appears on the picture; [] if it's out of sight */
  spots(lat: number, lon: number): [number, number][];
  /** the one inside the free area, or null */
  spot(lat: number, lon: number): [number, number] | null;
  at(x: number, y: number): LatLon | null;
  /** draw something once per visible copy of the world */
  each(draw: (path: GeoPath, projection: GeoProjection) => void, g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void;
  /** centre and radius of the disc in beam view */
  disc: { x: number; y: number; r: number } | null;
  /** how far up and down the flat world goes: its poles, in pixels */
  ends: [number, number] | null;
  zoom: number;
  /** distinguishes one view from another for caching */
  key: string;
}
export interface Camera { zoom: number; lat: number | null; lon: number | null }

const D2R = Math.PI / 180;
// Gall's stereographic cylinder: shapes stay familiar in the middle latitudes,
// and the poles are kept in proportion
const SQ = Math.SQRT1_2;
const up = (lat: number) => (1 + SQ) * Math.tan((lat * D2R) / 2);
const down = (y: number) => (2 * Math.atan(y / (1 + SQ))) / D2R;
const gall = Object.assign((l: number, p: number): [number, number] => [l * SQ, (1 + SQ) * Math.tan(p / 2)], {
  invert: (x: number, y: number): [number, number] => [x / SQ, 2 * Math.atan(y / (1 + SQ))],
});

export function makeView(kind: 'flat' | 'beam', width: number, height: number, free: Box, here: LatLon, cam: Camera): View {
  const key = [kind, width, height, free.x, free.y, free.w, free.h, here.lat, here.lon, cam.zoom, cam.lat, cam.lon].join();
  return kind === 'beam' ? beam(width, height, free, here, cam, key) : flat(width, height, free, here, cam, key);
}

function flat(width: number, height: number, free: Box, here: LatLon, cam: Camera, key: string): View {
  // One world fills the free width, unless that would hide the busy latitudes
  const full = 2 * Math.PI * SQ, must = up(74) - up(-46);
  const k = Math.min(free.w / full, free.h / must) * cam.zoom, world = full * k;
  const lon0 = cam.lon ?? here.lon;
  const span = free.h / k, top = up(86), all = 2 * top;
  let mid = cam.lat === null ? up(here.lat < -20 ? 2 : 19) : up(cam.lat);
  mid = span >= all ? 0 : Math.max(-top + span / 2, Math.min(top - span / 2, mid));
  const cx = free.x + free.w / 2, cy = free.y + free.h / 2 + mid * k;

  const x0 = (lon: number) => cx + ((((lon - lon0 + 540) % 360) + 360) % 360 - 180) * D2R * SQ * k;
  const y0 = (lat: number) => cy - up(lat) * k;
  const copies = (x: number) => {
    const out: number[] = [];
    for (let n = Math.ceil((-40 - x) / world); x + n * world <= width + 40; n++) out.push(x + n * world);
    return out;
  };
  return {
    kind: 'flat', width, height, free, disc: null, ends: [y0(90), y0(-90)], zoom: cam.zoom, key,
    spots: (lat, lon) => { const y = y0(lat); return y < -40 || y > height + 40 ? [] : copies(x0(lon)).map((x) => [x, y] as [number, number]); },
    spot: (lat, lon) => {
      const y = y0(lat);
      const x = copies(x0(lon)).filter((v) => v >= free.x && v <= free.x + free.w).sort((a, b) => Math.abs(a - cx) - Math.abs(b - cx))[0];
      return x === undefined || y < free.y || y > free.y + free.h ? null : [x, y];
    },
    at: (x, y) => {
      const lat = down((cy - y) / k);
      return Math.abs(lat) > 89.9 ? null : { lat, lon: ((((lon0 + (x - cx) / (D2R * SQ * k)) + 540) % 360) + 360) % 360 - 180 };
    },
    each(draw, g) {
      for (let n = Math.ceil((-world / 2 - cx) / world); cx + n * world - world / 2 < width; n++) {
        const p = geoProjection(gall).rotate([-lon0, 0]).scale(k).translate([cx + n * world, cy]).precision(0.4)
          .clipExtent([[-8, -8], [width + 8, height + 8]]);
        draw(geoPath(p, g as CanvasRenderingContext2D), p);
      }
    },
  };
}

function beam(width: number, height: number, free: Box, here: LatLon, cam: Camera, key: string): View {
  const cx = free.x + free.w / 2, cy = free.y + free.h / 2, base = Math.min(free.w, free.h) / 2 - Math.max(18, free.h * 0.045);
  const r = base * cam.zoom, k = r / Math.PI;
  const sin0 = Math.sin(here.lat * D2R), cos0 = Math.cos(here.lat * D2R);
  const project = (lat: number, lon: number): [number, number] | null => {
    const p = lat * D2R, l = (lon - here.lon) * D2R;
    const c = Math.acos(Math.max(-1, Math.min(1, sin0 * Math.sin(p) + cos0 * Math.cos(p) * Math.cos(l))));
    if (c * k > base + 1) return null;
    const s = c < 1e-6 ? 1 : c / Math.sin(c);
    return [cx + k * s * Math.cos(p) * Math.sin(l), cy - k * s * (cos0 * Math.sin(p) - sin0 * Math.cos(p) * Math.cos(l))];
  };
  return {
    kind: 'beam', width, height, free, disc: { x: cx, y: cy, r: base }, ends: null, zoom: cam.zoom, key,
    spots: (lat, lon) => { const p = project(lat, lon); return p ? [p] : []; },
    spot: project,
    at: (x, y) => {
      const dx = (x - cx) / k, dy = (cy - y) / k, c = Math.hypot(dx, dy);
      if (c * k > base || c > Math.PI) return null;
      if (c < 1e-6) return { lat: here.lat, lon: here.lon };
      const lat = Math.asin(Math.cos(c) * sin0 + (dy * Math.sin(c) * cos0) / c);
      const lon = here.lon + Math.atan2(dx * Math.sin(c), c * cos0 * Math.cos(c) - dy * sin0 * Math.sin(c)) / D2R;
      return { lat: lat / D2R, lon: ((((lon + 540) % 360) + 360) % 360) - 180 };
    },
    each(draw, g) {
      const p = geoAzimuthalEquidistant().rotate([-here.lon, -here.lat]).scale(k).translate([cx, cy]).clipAngle(Math.min(179.9, (base / k) / D2R)).precision(0.4);
      g.save(); g.beginPath(); g.arc(cx, cy, base, 0, 7); g.clip();
      draw(geoPath(p, g as CanvasRenderingContext2D), p);
      g.restore();
    },
  };
}
