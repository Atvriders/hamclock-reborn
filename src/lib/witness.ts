// The forecast, put right by what stations around the operator really heard.
//
// Openings repeat. What got through yesterday at this hour, or half an hour ago,
// says more about the next hours than any model of the ionosphere. So each band
// to each region has two witnesses, and openness() weighs them with the forecast.
//
// Fitted on 2026-12-23: KC2G's forecast of 00:30Z against all WSPR reports of the
// 15 hours after it and of the day before, for 40 places and 17 regions, with one
// half of the places checking what the other half had taught. Looking 1 to 8 hours
// ahead, "open" came true 79-83 % of the time (63 % by the forecast alone),
// "closed" was wrong 5-6 % of the time (18-22 %), and the best band was the
// right pick 87-91 % of the time (75 %).
import type { BandId, LatLon, Reception, RegionId } from '../data/types.ts';
import { distanceKm, regionOf } from './geo.ts';
import type { Forecast, Seen } from './prop.ts';
import { HOUR } from './sun.ts';

// Silence only means something where stations were on the air to break it: this many
// pairs on the band to anywhere, and this many to the region on any band
const BAND_BUSY = 20, REGION_BUSY = 10;
/** The latest reports count for less and less; after three hours they are history. */
const FADES = 2 * HOUR, FORGOTTEN = 0.2;
/** Stands for "nobody was heard" on the scale of `good`, dB */
const NOBODY = -25;

interface Table { cells: Map<string, { pairs: number; snr: number }>; bands: Map<string, number>; regions: Map<string, number> }

function table(rows: { band: BandId; region: RegionId; pairs: number; snr: number }[]): Table {
  const t: Table = { cells: new Map(), bands: new Map(), regions: new Map() };
  for (const { band, region, pairs, snr } of rows) {
    const key = `${band}/${region}`, had = t.cells.get(key);
    t.cells.set(key, had ? { pairs: had.pairs + pairs, snr: Math.max(had.snr, snr) } : { pairs, snr });
    t.bands.set(band, (t.bands.get(band) ?? 0) + pairs);
    t.regions.set(region, (t.regions.get(region) ?? 0) + pairs);
  }
  return t;
}

/** `many`: pairs on a log scale, 0 to 5. `good`: signal and number in one, about dB. */
interface Word { many: number; good: number }
/** What was heard on a band to a region; null when nobody was there to hear or be heard. */
function word(t: Table | undefined, band: BandId, region: RegionId): Word | null {
  if (!t) return null;
  const cell = t.cells.get(`${band}/${region}`), pairs = cell?.pairs ?? 0;
  if (pairs < 2 && ((t.bands.get(band) ?? 0) < BAND_BUSY || (t.regions.get(region) ?? 0) < REGION_BUSY)) return null;
  const many = Math.log2(1 + Math.min(31, pairs));
  return { many, good: (pairs >= 2 ? cell!.snr : NOBODY) + 3 * many };
}

/** @param at  when the current window of `r` ended */
export function withReports(f: Forecast, r: Reception, at: number, here: LatLon): Forecast {
  const latest = table(r.paths);
  // By hour of the day. Should an hour be there twice, a day apart, the later one counts.
  const starts = new Map<number, number>();
  for (const { t } of r.past) { const h = (t / HOUR) % 24; starts.set(h, Math.max(t, starts.get(h) ?? 0)); }
  const hours = new Map([...starts].map(([h, t]) => [h, table(r.past.filter((p) => p.t === t))]));

  /** Yesterday at this time of day, sliding from the middle of one hour to the middle of the next. */
  function yesterday(id: BandId, region: RegionId, t: number): Word | null {
    const x = t / HOUR - 0.5, k = Math.floor(x), u = x - k;
    const a = word(hours.get(k % 24), id, region), b = word(hours.get((k + 1) % 24), id, region);
    return a && b ? { many: a.many * (1 - u) + b.many * u, good: a.good * (1 - u) + b.good * u } : a ?? b;
  }

  function seen(id: BandId, region: RegionId, t: number): Seen | null {
    const age = Math.max(0, t - at), fade = Math.exp(-age / FADES);
    const past = yesterday(id, region, t), now = fade > FORGOTTEN ? word(latest, id, region) : null;
    if (!past && !now) return null;
    const share = 0.6 * Math.exp(-age / (3 * HOUR));
    return {
      push: (past ? 0.97 * past.many - 0.46 : 0) + (now ? (1.8 * now.many - 2.13) * fade : 0),
      good: (past?.good ?? NOBODY) * (1 - share) + (now?.good ?? NOBODY) * share,
    };
  }

  return {
    ...f,
    path(a, b, t, long) {
      const p = f.path(a, b, t, long);
      // The reports are about the short way from here
      if (long || distanceKm(a, here) > 300) return p;
      const region = regionOf(b.lat, b.lon);
      return { ...p, seen: (id) => seen(id, region, t) };
    },
  };
}
