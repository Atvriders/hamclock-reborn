// Contacts on 6 m and 2 m that went beyond the horizon, found among the spots.
import type { LatLon, Spot } from '../data/types.ts';
import { distanceKm } from './geo.ts';

export type VhfBand = '6m' | '2m';
/** Farther than this, km, and something is carrying the signal. */
export const BEYOND: Record<VhfBand, number> = { '6m': 600, '2m': 450 };
/** One end has to be this close to say anything about here. */
const NEAR: Record<VhfBand, number> = { '6m': 800, '2m': 500 };
/** Farther than this it isn't an opening: on 2 m only the moon gets there. */
const MOST: Record<VhfBand, number> = { '6m': Infinity, '2m': 3500 };
/** Two hops by sporadic E. Beyond that a single spot is more likely a slip than an opening. */
const TWO_HOPS = 4600;
const RECENT = 20 * 60_000;

export interface FarContact { spot: Spot; far: LatLon; km: number; /** how many like it */ count: number }

/** The farthest contact of the last 20 minutes with one end near here. */
export function farContact(band: VhfBand, spots: readonly Spot[] | null, here: LatLon, now: number, wanted: (s: Spot) => boolean = () => true): FarContact | null {
  const found: Omit<FarContact, 'count'>[] = [];
  for (const s of spots ?? []) {
    if (s.band !== band || now - s.t > RECENT || s.lat === null || s.lon === null || s.byLat === null || s.byLon === null) continue;
    // Meteor pings and moon-bounce are something else than an open band
    if (/^(MSK|Q65|JT)/i.test(s.mode ?? '') || /\b(EME|MS|SAT)\b/i.test(s.comment) || !wanted(s)) continue;
    const dx = { lat: s.lat, lon: s.lon }, by = { lat: s.byLat, lon: s.byLon }, km = distanceKm(dx, by);
    const [near, far] = distanceKm(here, by) <= distanceKm(here, dx) ? [by, dx] : [dx, by];
    // A place known only by its country can be a long way off
    if (distanceKm(here, near) > NEAR[band] || km < BEYOND[band] * (s.exact ? 1 : 1.8) || km > MOST[band]) continue;
    found.push({ spot: s, far, km });
  }
  const long = found.filter((c) => c.km > TWO_HOPS), sure = long.length === 1 && long[0].spot.spotters < 2 ? found.filter((c) => c !== long[0]) : found;
  sure.sort((a, b) => b.km - a.km || (a.spot.id < b.spot.id ? -1 : 1));
  return sure.length ? { ...sure[0], count: sure.length } : null;
}
