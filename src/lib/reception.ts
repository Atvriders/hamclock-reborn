// Who hears whom around the station, boiled down to one line per band and region.
import type { Grade, Heard, Reception, RegionId } from '../data/types.ts';
import { HOUR } from './sun.ts';

/** What a signal-to-noise ratio (dB in 2.5 kHz, 100 W) is good for. */
export const gradeOf = (snr: number): Grade => (snr >= 5 ? 'voice' : snr >= -12 ? 'cw' : 'digital');

const mostHeard = (a: Heard, b: Heard): number => b.pairs - a.pairs || b.snr - a.snr;

/** The current window: the strongest square speaks for its region, all pairs count. Most heard first. */
export function heardNow(r: Reception | null): Heard[] {
  const out = new Map<string, Heard>();
  for (const { band, region, pairs, snr, dir, lat, lon } of r?.paths ?? []) {
    const key = `${band} ${region}`, had = out.get(key);
    if (!had) {
      out.set(key, { band, region, pairs, snr, grade: gradeOf(snr), dir, to: { lat, lon } });
      continue;
    }
    had.pairs += pairs;
    if (had.dir !== dir) had.dir = 'both';
    if (snr > had.snr) { had.snr = snr; had.grade = gradeOf(snr); had.to = { lat, lon }; }
  }
  return [...out.values()].sort(mostHeard);
}

/**
 * What was heard at the same hour of the day (UTC) in the last 24 hours. Good
 * for any time up to a day ahead: yesterday at that hour is the best witness.
 */
export function heardAt(r: Reception | null, t: number): Heard[] {
  const hourOf = (x: number) => Math.floor(x / HOUR) % 24;
  const same = (r?.past ?? []).filter((p) => hourOf(p.t) === hourOf(t));
  // Old data can hold the hour twice, a day apart: the later one counts
  const newest = Math.max(...same.map((p) => p.t));
  return same.filter((p) => p.t === newest)
    // The history doesn't say which way or to which square
    .map(({ band, region, pairs, snr }): Heard => ({ band, region, pairs, snr, grade: gradeOf(snr), dir: 'both', to: null }))
    .sort(mostHeard);
}

/** How many pairs each region has in the current window, all bands together. */
export function regionActivity(r: Reception | null): Map<RegionId, number> {
  const out = new Map<RegionId, number>();
  for (const { region, pairs } of r?.paths ?? []) out.set(region, (out.get(region) ?? 0) + pairs);
  return out;
}
