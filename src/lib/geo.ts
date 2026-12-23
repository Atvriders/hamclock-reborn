// Great-circle geometry and Maidenhead grids. Degrees and kilometres throughout.
import type { LatLon, RegionId } from '../data/types.ts';
import regionData from '../../server/src/shared/regions.json' with { type: 'json' };

export const EARTH_KM = 6371;
const D2R = Math.PI / 180;

export const wrapLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;

export function distanceKm(a: LatLon, b: LatLon): number {
  const p = a.lat * D2R, q = b.lat * D2R;
  const s = Math.sin((q - p) / 2) ** 2
    + Math.cos(p) * Math.cos(q) * Math.sin(((b.lon - a.lon) * D2R) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial heading from a to b, 0-360, i.e. where to point the beam. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const p = a.lat * D2R, q = b.lat * D2R, l = (b.lon - a.lon) * D2R;
  const y = Math.sin(l) * Math.cos(q);
  const x = Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

export function destination(a: LatLon, bearing: number, km: number): LatLon {
  const p = a.lat * D2R, t = bearing * D2R, d = km / EARTH_KM;
  const lat = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(t));
  const lon = a.lon * D2R + Math.atan2(
    Math.sin(t) * Math.sin(d),
    Math.cos(p) * Math.cos(d) - Math.sin(p) * Math.sin(d) * Math.cos(t),
  );
  return { lat: lat / D2R, lon: wrapLon(lon / D2R) };
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (deg: number): string => POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

/** 4- or 6-character locator to the centre of the square; null if it isn't one. */
export function gridToLatLon(grid: string): LatLon | null {
  const m = /^([A-R])([A-R])(\d)(\d)(?:([A-X])([A-X]))?$/.exec(grid.trim().toUpperCase());
  if (!m) return null;
  let lon = (m[1].charCodeAt(0) - 65) * 20 - 180 + Number(m[3]) * 2;
  let lat = (m[2].charCodeAt(0) - 65) * 10 - 90 + Number(m[4]);
  if (m[5]) {
    lon += (m[5].charCodeAt(0) - 65) / 12 + 1 / 24;
    lat += (m[6].charCodeAt(0) - 65) / 24 + 1 / 48;
  } else { lon += 1; lat += 0.5; }
  return { lat, lon };
}

export function latLonToGrid(lat: number, lon: number, length: 4 | 6 = 4): string {
  const x = Math.min(359.999999, wrapLon(lon) + 180);
  const y = Math.min(179.999999, Math.max(0, lat + 90));
  const ch = (n: number, base = 65) => String.fromCharCode(base + n);
  const four = ch(Math.floor(x / 20)) + ch(Math.floor(y / 10)) + Math.floor((x % 20) / 2) + Math.floor(y % 10);
  if (length === 4) return four;
  return four + ch(Math.floor((x % 2) * 12), 97) + ch(Math.floor((y % 1) * 24), 97);
}

export interface Region {
  id: RegionId; name: string; short: string; anchor: LatLon; boxes: number[][];
}
export const REGIONS: Region[] = regionData.regions.map((r) => ({
  id: r.id as RegionId, name: r.name, short: r.short,
  anchor: { lat: r.anchor[0], lon: r.anchor[1] }, boxes: r.boxes,
}));
const BY_ID = new Map(REGIONS.map((r) => [r.id, r]));
export const region = (id: RegionId): Region => BY_ID.get(id)!;

/** Same rule as server/src/shared/regions.js: first matching box, else nearest anchor. */
export function regionOf(lat: number, lon: number): RegionId {
  const x = wrapLon(lon);
  for (const r of REGIONS) {
    for (const [a, b, c, d] of r.boxes) if (lat >= a && lat <= b && x >= c && x <= d) return r.id;
  }
  let best = REGIONS[0], far = Infinity;
  for (const r of REGIONS) {
    const km = distanceKm({ lat, lon }, r.anchor);
    if (km < far) { far = km; best = r; }
  }
  return best.id;
}
