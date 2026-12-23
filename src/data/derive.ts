// Things several panels work out from the same data, worked out once.
import { useMemo } from 'react';
import type { BandId, BriefItem, ForecastGrid, Heard, LatLon, Openness, Pass, Reception, RegionId, SatInfo, Spot } from './types.ts';
import { useData } from './api.ts';
import { useNow, useViewTime } from './clock.ts';
import { useApp, useSettings, useStation, type Target } from './store.ts';
import { bearingDeg, distanceKm, region, REGIONS } from '../lib/geo.ts';
import { BANDS, HF_BANDS } from '../lib/bands.ts';
import { bandStates, makeForecast, type Forecast } from '../lib/prop.ts';
import { heardAt, heardNow } from '../lib/reception.ts';
import { passes } from '../lib/sats.ts';
import { withReports } from '../lib/witness.ts';
import { makeBrief } from '../lib/brief.ts';
import { watched } from '../lib/brief/dx.ts';
import { DAY, HOUR } from '../lib/sun.ts';

/** Remembers the last few results by identity of the inputs, across components. */
function shared<A extends unknown[], R>(f: (...a: A) => R, size = 4): (...a: A) => R {
  const kept: { a: A; r: R }[] = [];
  return (...a) => {
    const hit = kept.findIndex((k) => k.a.length === a.length && k.a.every((v, i) => Object.is(v, a[i])));
    if (hit >= 0) { const [k] = kept.splice(hit, 1); kept.unshift(k); return k.r; }
    const r = f(...a);
    kept.unshift({ a, r }); kept.length = Math.min(kept.length, size);
    return r;
  };
}

const forecastOf = shared((g: ForecastGrid): Forecast | null => { try { return makeForecast(g); } catch { return null; } }, 2);
/** The ionosphere by itself, for the map: reports know regions, not every point of the sea. */
export function usePlainForecast(): Forecast | null {
  const g = useData((s) => s.forecast?.data ?? null);
  return g ? forecastOf(g) : null;
}
const reportsOf = shared((f: Forecast, r: Reception, at: number, lat: number, lon: number): Forecast => withReports(f, r, at, { lat, lon }), 2);
/** The forecast from here, put right by what was heard yesterday and just now. */
export function useForecast(): Forecast | null {
  const f = usePlainForecast(), r = useData((s) => s.reception), here = useStation();
  return f && r?.data ? reportsOf(f, r.data, r.at ?? 0, here.lat, here.lon) : f;
}

const dxOf = shared((spots: Spot[], home: number | null, watch: string[]): Spot[] =>
  spots.filter((s) => s.kind === 'dx' && (home === null || s.dxcc !== home || watched(watch, s.call, s.entity) !== null)), 2);
/** Stations that are DX for this operator: everybody abroad, and whoever is on the watch list. */
export function useDx(): Spot[] | null {
  const spots = useData((s) => s.spots?.spots.data ?? null), home = useData((s) => s.home), { watch } = useSettings();
  return spots && dxOf(spots, home, watch);
}

export type Level = 0 | 1 | 2 | 3 | 4;
/** One band to one region, everything known about it. */
export interface Cell {
  band: BandId;
  region: RegionId;
  forecast: Openness | null;
  heard: Heard | null;
  /** the same hour yesterday */
  before: Heard | null;
  /** 0 closed or unknown, 1 maybe, 2 should be open, 3 heard, 4 heard strong enough for voice */
  level: Level;
}
export interface RegionRow {
  region: RegionId; name: string; short: string;
  km: number; bearing: number;
  cells: Cell[];
  /** how much is going on: for sorting */
  score: number;
}

export const TABLE_BANDS: BandId[] = [...HF_BANDS.map((b) => b.id), '6m'];

function level(f: Openness | null, heard: Heard | null, live: boolean): Level {
  if (live && heard && (heard.pairs >= 2 || f !== 'closed')) return heard.grade === 'voice' ? 4 : 3;
  if (f === 'best' || f === 'open') return 2;
  if (f === 'maybe' || (live && heard)) return 1;
  return 0;
}

const tableOf = shared((f: Forecast | null, r: Reception | null, lat: number, lon: number, t: number, live: boolean): RegionRow[] => {
  const here = { lat, lon };
  const key = (h: Heard) => `${h.band}/${h.region}`;
  const now = new Map((r && live ? heardNow(r) : []).map((h) => [key(h), h]));
  const past = new Map((r ? heardAt(r, t) : []).map((h) => [key(h), h]));
  return REGIONS.map((g) => {
    const p = f && t <= f.to + HOUR ? f.path(here, g.anchor, t) : null, states = p ? bandStates(p) : null;
    const cells = TABLE_BANDS.map((band): Cell => {
      const k = `${band}/${g.id}`, fc = (states?.[band] ?? null) as Openness | null, heard = now.get(k) ?? null;
      return { band, region: g.id, forecast: fc, heard, before: past.get(k) ?? null, level: level(fc, heard, live) };
    });
    const best = Math.max(...cells.map((c) => c.level));
    return {
      region: g.id, name: g.name, short: g.short, km: distanceKm(here, g.anchor), bearing: bearingDeg(here, g.anchor), cells,
      score: best * 100 + cells.reduce((s, c) => s + c.level + Math.min(3, c.heard?.pairs ?? 0) * 0.5, 0),
    };
  });
}, 6);

/** Every region and band at the moment on the screen. */
export function useTable(): { rows: RegionRow[]; live: boolean; t: number } {
  const f = useForecast(), r = useData((s) => s.reception?.data ?? null), here = useStation();
  const { t, live } = useViewTime(5 * 60_000);
  return { rows: tableOf(f, r, here.lat, here.lon, t, live), live, t };
}

/** Where people here work most when nobody has chosen: the busiest far region of the last day. */
const usualTarget = shared((r: Reception | null, lat: number, lon: number): Target => {
  const here = { lat, lon }, far = (id: RegionId) => distanceKm(here, region(id).anchor) > 3500;
  const tally = new Map<RegionId, number>();
  for (const p of r?.past ?? []) if (far(p.region)) tally.set(p.region, (tally.get(p.region) ?? 0) + p.pairs);
  const busiest = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
  const id = busiest ?? (['euw', 'nae', 'jas', 'nac'] as RegionId[]).find(far) ?? 'euw';
  const g = region(id);
  return { name: g.name, region: id, ...g.anchor };
}, 2);
export function useTarget(): Target & { chosen: boolean } {
  const chosen = useApp((s) => s.target), here = useStation(), r = useData((s) => s.reception?.data ?? null);
  return chosen ? { ...chosen, chosen: true } : { ...usualTarget(r, here.lat, here.lon), chosen: false };
}

const passesOf = shared((sats: SatInfo[], lat: number, lon: number, from: number): Pass[] => passes(sats, { lat, lon }, from, from + DAY, 10), 2);
/** Satellite passes for the next 24 hours, recomputed every ten minutes. */
export function usePasses(): Pass[] {
  const sats = useData((s) => s.sats?.data ?? null), here = useStation(), now = useNow(10 * 60_000);
  return sats ? passesOf(sats, here.lat, here.lon, now) : [];
}

export function useBrief(): BriefItem[] {
  const now = useNow(60_000), here = useStation(), settings = useSettings();
  const forecast = useForecast(), pass = usePasses();
  const reception = useData((s) => s.reception?.data ?? null), bundle = useData((s) => s.now);
  const spots = useData((s) => s.spots?.spots.data ?? null), weather = useData((s) => s.weather?.data ?? null);
  return useMemo(() => makeBrief({
    now, here, forecast, reception, spots, passes: pass, weather,
    space: bundle?.space.data ?? null, notices: bundle?.notices.data ?? null, outlook: bundle?.outlook.data ?? null,
    contests: bundle?.contests.data ?? null, dxpeditions: bundle?.dxpeditions.data ?? null, events: bundle?.events.data ?? null,
    nets: bundle?.nets.data ?? null, ratings: bundle?.ratings.data ?? null,
    prefs: { bands: settings.bands, modes: settings.modes, watch: settings.watch, units: settings.units, timeMode: settings.timeMode },
  }), [now, here, forecast, reception, spots, pass, weather, bundle, settings]);
}

/** The day ahead to one place: the best band for each stretch of time. */
export interface Stretch { band: BandId | null; sure: boolean; start: number; end: number }
export const bestStretches = shared((f: Forecast, hereLat: number, hereLon: number, lat: number, lon: number, from: number, bands: string): Stretch[] => {
  const out: Stretch[] = [], here: LatLon = { lat: hereLat, lon: hereLon }, to = { lat, lon }, usable = bands ? bands.split(',') : null;
  for (let t = from; t < from + DAY; t += HOUR / 4) {
    const s = bandStates(f.path(here, to, t));
    const ok = (b: string) => !usable || usable.includes(b);
    let band = (Object.keys(s).find((b) => s[b] === 'best' && ok(b)) ?? null) as BandId | null, sure = true;
    if (!band) band = (Object.keys(s).find((b) => s[b] === 'open' && ok(b)) ?? null) as BandId | null;
    if (!band) { band = (Object.keys(s).reverse().find((b) => s[b] === 'maybe' && ok(b)) ?? null) as BandId | null; sure = false; }
    const last = out[out.length - 1];
    if (last && last.band === band && last.sure === sure) last.end = t + HOUR / 4;
    else out.push({ band, sure, start: t, end: t + HOUR / 4 });
  }
  // A flicker of less than an hour is noise in the forecast, not a plan
  return out.reduce<Stretch[]>((keep, s) => {
    const last = keep[keep.length - 1];
    if (last && (s.end - s.start < HOUR || last.band === s.band)) last.end = s.end; else keep.push({ ...s });
    return keep;
  }, []);
}, 3);

export const bandLabel = (id: BandId): string => BANDS.find((b) => b.id === id)?.label ?? id;
