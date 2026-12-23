// Same rule as regionOf() in src/lib/geo.ts: first matching box, else nearest anchor.
import { readFileSync } from 'node:fs';

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
export const REGIONS = read('./regions.json').regions;
export const BANDS = read('./bands.json').bands;

const D2R = Math.PI / 180;
export function distanceKm(lat1, lon1, lat2, lon2) {
  const p = lat1 * D2R, q = lat2 * D2R;
  const s = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(((lon2 - lon1) * D2R) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
}
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** @param within  how many km from a region's middle still counts for a place outside all boxes */
export function regionOf(lat, lon, within = Infinity) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const x = wrapLon(lon);
  for (const r of REGIONS) for (const [a, b, c, d] of r.boxes) if (lat >= a && lat <= b && x >= c && x <= d) return r.id;
  let best = null, near = within;
  for (const r of REGIONS) { const km = distanceKm(lat, lon, r.anchor[0], r.anchor[1]); if (km < near) { near = km; best = r.id; } }
  return best;
}

export const bandOf = (khz) => BANDS.find((b) => khz >= b.lo && khz <= b.hi)?.id ?? null;
