// What every part of the brief needs to know: who is asking and what they can
// use, the forecast sampled once per place, and the words to say it with.
import type {
  BandId, BandRatings, BriefItem, Contest, Dxpedition, Grade, Heard, LatLon, LocalWeather, ModeGroup, Net,
  OutlookDay, Pass, Reception, RegionId, SkyEvent, SpaceNotice, SpaceWeather, Spot,
} from '../../data/types.ts';
import { band, HF_BANDS } from '../bands.ts';
import { ago, dayName, distance, heading, time, type TimeMode } from '../format.ts';
import { bearingDeg, destination, distanceKm, region, regionOf, REGIONS } from '../geo.ts';
import { bestMhz, openness, type Forecast, type PathForecast } from '../prop.ts';
import { heardAt, heardNow } from '../reception.ts';
import { DAY, HOUR, sunElevation } from '../sun.ts';

export const MIN = 60_000;
const KM_PER_MILE = 1.609344;
const QUARTER = 15 * MIN;

export interface BriefPrefs {
  /** what the operator can use; empty means everything */
  bands: BandId[];
  modes: ModeGroup[];
  /** callsigns, prefixes or places the operator is after */
  watch: string[];
  units: 'metric' | 'imperial';
  timeMode: TimeMode;
}

/** Everything but `now`, `here` and `prefs` may be missing. Pass null for data too old to trust. */
export interface BriefInput {
  now: number;
  here: LatLon;
  forecast: Forecast | null;
  reception: Reception | null;
  spots: Spot[] | null;
  space: SpaceWeather | null;
  notices: SpaceNotice[] | null;
  outlook: OutlookDay[] | null;
  contests: Contest[] | null;
  dxpeditions: Dxpedition[] | null;
  events: SkyEvent[] | null;
  nets: Net[] | null;
  passes: Pass[] | null;
  weather: LocalWeather | null;
  ratings: BandRatings | null;
  prefs: BriefPrefs;
}

/** An item before it has won a place. `when` follows from `start` unless that isn't known. */
export type Candidate = Omit<BriefItem, 'when'> & {
  when?: BriefItem['when'];
  /** gets a place whatever else is going on */
  must?: boolean;
};

// ── The forecast along the path to one place ────────────────────────────────

/** Clear: the forecast calls it open. Maybe: worth a try. */
export type Level = 'open' | 'maybe' | 'closed';
export interface Opening {
  start: number;
  /** null when the forecast ends before the opening does */
  end: number | null;
  /** already open now, so `start` is only the moment we looked */
  running: boolean;
  /** how long as far as the forecast goes, ms */
  long: number;
  /** 0-1: how close the band comes to the best frequency for the path */
  fit: number;
}

/**
 * Samples are fixed to the clock (quarter hours for the first hours, whole hours
 * after that), so the times we print don't creep along with the current minute.
 */
export class Track {
  readonly to: LatLon;
  readonly km: number;
  readonly bearing: number;
  readonly times: number[];
  private readonly path: (t: number) => PathForecast;
  /** by time: ten bands ask about the same moments */
  private readonly kept = new Map<number, PathForecast>();

  constructor(f: Forecast, here: LatLon, to: LatLon, times: number[]) {
    this.to = to; this.times = times;
    this.km = distanceKm(here, to); this.bearing = bearingDeg(here, to);
    this.path = (t) => {
      let p = this.kept.get(t);
      if (!p) this.kept.set(t, p = f.path(here, to, t));
      return p;
    };
  }

  at(i: number): PathForecast { return this.path(this.times[i]); }
  level(id: BandId, i = 0): Level { return openness(id, this.at(i)); }
  /** for a moment between the samples */
  levelAt(id: BandId, t: number): Level { return openness(id, this.path(t)); }

  /** The quarter hour between two samples at which `test` changes its answer. */
  private edge(id: BandId, i: number, test: (l: Level) => boolean): number {
    const after = test(this.level(id, i));
    let lo = Math.floor(this.times[i - 1] / QUARTER), hi = Math.floor(this.times[i] / QUARTER);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (test(openness(id, this.path(mid * QUARTER))) === after) hi = mid; else lo = mid;
    }
    return hi * QUARTER;
  }

  /** Until when a band is as good as it is now, open or at least a maybe; null if the forecast sees no end. */
  closes(id: BandId): number | null {
    const open = this.level(id) === 'open', over = (l: Level) => (open ? l !== 'open' : l === 'closed');
    for (let i = 1; i < this.times.length; i++) {
      // One bad quarter hour between good ones is noise
      if (over(this.level(id, i)) && (i + 1 >= this.times.length || over(this.level(id, i + 1)))) return this.edge(id, i, over);
    }
    return null;
  }

  /** Every stretch the forecast calls open, the one running now included. */
  stretches(id: BandId): Opening[] {
    const clear = (l: Level) => l === 'open', out: Opening[] = [], n = this.times.length;
    for (let i = 0; i < n; i++) {
      if (!clear(this.level(id, i))) continue;
      const start = i ? this.edge(id, i, clear) : this.times[0], running = i === 0;
      let fit = 0;
      for (;; i++) {
        fit = Math.max(fit, Math.exp(-((offBest(id, this.at(i)) / 0.4) ** 2)));
        if (i + 1 >= n || !clear(this.level(id, i + 1))) break;
      }
      const end = i + 1 < n ? this.edge(id, i + 1, clear) : null;
      out.push({ start, end, running, fit, long: (end ?? this.times[n - 1]) - start });
    }
    return out;
  }
}

function sampleTimes(now: number, end: number): number[] {
  const out = [now], near = Math.min(end, now + 3.5 * HOUR);
  let t = (Math.floor(now / QUARTER) + 1) * QUARTER;
  for (; t <= near; t += QUARTER) out.push(t);
  for (t = Math.ceil(t / HOUR) * HOUR; t <= end; t += HOUR) out.push(t);
  return out;
}

// ── Words ───────────────────────────────────────────────────────────────────
// A row has room for a short title, two lines below it, and the time at its right
// end, which is why titles never mention the time.

export const TITLE_MAX = 30, SHORT_MAX = 20, DETAIL_MAX = 105;

/** Regions in the middle of a sentence. */
const PLACES: Record<RegionId, string> = {
  car: 'the Caribbean', nae: 'eastern North America', nac: 'central North America', naw: 'western North America',
  sa: 'South America', euw: 'Western Europe', eue: 'Eastern Europe', me: 'the Middle East',
  afn: 'North Africa', afs: 'southern Africa', ins: 'South Asia', sea: 'Southeast Asia', jas: 'Japan',
  cas: 'Siberia', aus: 'Australia', nzp: 'New Zealand', pac: 'Hawaii',
};
/** The other half of a region, for a signal that comes from there. */
const PARTS: [RegionId, (p: LatLon) => boolean, string][] = [
  ['afn', (p) => p.lat < 20, 'West Africa'],
  ['afs', (p) => p.lat > -12, 'East Africa'],
  ['jas', (p) => p.lon < 128, 'East Asia'],
  ['cas', (p) => p.lat < 50, 'Central Asia'],
  ['nzp', (p) => p.lat > -30, 'the South Pacific'],
  ['pac', (p) => p.lon > 0 || p.lat < 10, 'the Pacific'],
];
const TOGETHER: [RegionId, RegionId, string][] = [
  ['euw', 'eue', 'Europe'], ['afn', 'afs', 'Africa'],
  ['nae', 'nac', 'North America'], ['nac', 'naw', 'North America'], ['nae', 'naw', 'North America'],
];

/** `from`: where in the region the signal comes from, if somebody measured it. */
export const placeName = (id: RegionId, from: LatLon | null = null): string =>
  (from && PARTS.find(([r, test]) => r === id && test(from))?.[2]) || PLACES[id];
/** One name for two neighbours, if there is one. */
export const together = (a: RegionId, b: RegionId): string | null =>
  TOGETHER.find(([p, q]) => (p === a && q === b) || (p === b && q === a))?.[2] ?? null;
export const placeNames = (ids: RegionId[]): string =>
  (ids.length === 2 && together(ids[0], ids[1])) || list(ids.map((id) => placeName(id)));

/** "a", "a and b", "a, b and c" */
export const list = (words: string[], and = 'and'): string =>
  (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${and} ${words[words.length - 1]}`);

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Text from elsewhere on one line and without shouting. */
export const clean = (text: string | null | undefined): string =>
  (text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/!+/g, '').replace(/\s+/g, ' ').trim();

/** Cut between words, so that nobody sees it was longer. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.lastIndexOf(' ', max);
  return (space > 0 ? text.slice(0, space) : text.slice(0, max)).replace(/[\s,;:.&/–-]+$/, '');
}

type Words = string | false | null | undefined;
/** The first wording that fits a title; the last one is cut if it must be. */
export const title = (...options: Words[]): string => {
  const said = options.filter((o): o is string => !!o);
  return said.find((o) => o.length <= TITLE_MAX) ?? cut(said[said.length - 1], TITLE_MAX);
};

/**
 * Joins sentences, the most useful one first, and leaves out what doesn't fit. A
 * sentence can come in several lengths, longest first.
 */
export function say(...parts: (Words | Words[])[]): string {
  let out = '';
  for (const part of parts) {
    const fits = [part].flat().find((s) => s && out.length + (out ? 1 : 0) + s.length <= DETAIL_MAX);
    if (fits) out += (out && ' ') + fits;
  }
  return out;
}

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** 0 at `a` and below, 1 at `b` and above, straight in between. */
export const ramp = (v: number, a: number, b: number): number => clamp((v - a) / (b - a), 0, 1);

/** Which of the operator's three ways of working a mode belongs to; null when nobody said. */
export function modeGroup(mode: string | null, khz = 0): ModeGroup | null {
  const m = (mode ?? '').trim().toUpperCase();
  if (!m) {
    // Whoever sits exactly on the FT8 channel is using it, stated or not
    const near = HF_BANDS.find((b) => b.ft8 !== null && khz >= b.ft8 && khz <= b.ft8 + 3);
    return near ? 'digital' : null;
  }
  if (m.startsWith('CW')) return 'cw';
  return /^(SSB|USB|LSB|AM|FM|NFM|WFM|DV|PHONE|VOICE|C4FM|DMR|FUSION|D-?STAR|FREEDV)\b/.test(m) ? 'voice' : 'digital';
}

/** Latitude measured from the magnetic pole: aurora and storms follow this one. */
export function magneticLat(p: LatLon): number {
  const r = Math.PI / 180;
  const s = Math.sin(p.lat * r) * 0.98687 + Math.cos(p.lat * r) * 0.16152 * Math.cos((p.lon + 72.7) * r);
  return Math.asin(clamp(s, -1, 1)) / r;
}

/** How far a band is from the best frequency for a path. 60 m is a few low-power channels: a last resort, not a tip. */
export const offBest = (id: BandId, p: PathForecast): number =>
  Math.abs(Math.log(band(id).khz / 1000 / bestMhz(p))) + (id === '60m' ? 0.35 : 0);

// ── The context ─────────────────────────────────────────────────────────────

/** A region on one band during one whole hour, or now. */
export const spoke = (b: BandId, r: RegionId): string => `${b}/${r}`;

export function makeContext(input: BriefInput) {
  const { now, here, prefs, reception } = input;
  const mode = prefs.timeMode;

  const does = (g: ModeGroup): boolean => !prefs.modes.length || prefs.modes.includes(g);
  /** 30 m has no voice and 60 m no CW worth naming */
  const fits = (id: BandId, g: ModeGroup): boolean => {
    const b = band(id);
    return (g === 'voice' ? b.ssb : g === 'cw' ? b.cw : b.ft8) !== null;
  };
  const GROUPS: ModeGroup[] = ['voice', 'cw', 'digital'];
  const has = (id: BandId): boolean => !prefs.bands.length || prefs.bands.includes(id);
  const can = (id: BandId | null | undefined): id is BandId => !!id && has(id) && GROUPS.some((g) => does(g) && fits(id, g));

  // A grid that ended, or that starts well after now, says nothing about now
  const f = input.forecast && now <= input.forecast.to - HOUR / 2 && now >= input.forecast.from - HOUR ? input.forecast : null;
  const times = f ? sampleTimes(now, Math.min(f.to, now + DAY)) : [];
  const tracks = new Map<string, Track>();
  const track = (to: LatLon): Track | null => {
    if (!f) return null;
    const key = `${to.lat.toFixed(1)} ${to.lon.toFixed(1)}`;
    let t = tracks.get(key);
    if (!t) tracks.set(key, t = new Track(f, here, to, times));
    return t;
  };

  const live = reception ? heardNow(reception) : [];
  const heard = new Map<string, Heard>(live.map((h) => [spoke(h.band, h.region), h]));
  const past = reception?.past ?? [];

  // The same hour yesterday, looked up often and always for whole hours
  const hours = new Map<number, Map<string, Heard>>();
  const yesterday = (t: number, b: BandId, r: RegionId): Heard | null => {
    if (!reception) return null;
    const hour = Math.floor(t / HOUR) * HOUR;
    let table = hours.get(hour);
    if (!table) hours.set(hour, table = new Map(heardAt(reception, hour).map((h) => [spoke(h.band, h.region), h])));
    return table.get(spoke(b, r)) ?? null;
  };
  /** In how many of the last 24 hours a band reached a region: many = everyday, few = catch it */
  const regular = new Map<string, number>();
  for (const p of past) if (p.pairs >= 2) regular.set(spoke(p.band, p.region), (regular.get(spoke(p.band, p.region)) ?? 0) + 1);

  /** Four places a typical one-hop contact away, for "how is the band around here?" */
  let around: Track[] | null = null;
  const ring = (): Track[] => (around ??= f ? [45, 135, 225, 315].map((brg) => track(destination(here, brg, 700))!) : []);

  const home = regionOf(here.lat, here.lon);
  const imperial = prefs.units === 'imperial';

  return {
    input, now, here, prefs, does, fits, has, can,
    hasForecast: f !== null, track, ring,
    hasReception: live.length > 0, live, heard, past, yesterday, regular,
    home, dark: sunElevation(now, here.lat, here.lon) < -3,
    /** the regions worth pointing a beam at; the rest is next door */
    far: REGIONS.filter((r) => r.id !== home && distanceKm(here, r.anchor) > NEARBY_KM).map((r) => r.id),

    /** can the operator work a signal this strong on this band? */
    workable: (g: Grade, id: BandId): boolean =>
      GROUPS.some((m) => does(m) && fits(id, m) && (m === 'digital' || (m === 'cw' ? g !== 'digital' : g === 'voice'))),

    /** "14:05Z", and "14:05Z tomorrow" once the hour alone could be mistaken */
    at: (t: number): string => {
      const day = dayName(t, mode, now);
      return Math.abs(t - now) < 12 * HOUR || day === 'today' ? time(t, mode) : `${time(t, mode)} ${/ /.test(day) ? 'on ' : ''}${day}`;
    },
    age: (t: number): string => { const a = ago(Math.max(0, now - t)); return a === 'now' ? 'just now' : `${a} ago`; },
    km: (km: number): string => distance(km, prefs.units),
    /** for limits that were round numbers to begin with */
    about: (km: number, mi: number): string => (imperial ? distance(mi * KM_PER_MILE, 'imperial') : distance(km, 'metric')),
    /** for places known only roughly: "about 700 km" */
    roughly: (km: number): string => {
      const unit = imperial ? 50 * KM_PER_MILE : 100;
      return `about ${distance(Math.max(1, Math.round(km / unit)) * unit, prefs.units)}`;
    },
    point: (bearing: number): string => `point ${heading(bearing)}`,
    label: (id: BandId): string => band(id).label,
    /** "40, 30 and 20 m" */
    labels: (ids: BandId[], and?: string): string => list(ids.map((id) => band(id).label), and).replace(/ m(?=,| and| or)/g, ''),
    bearing: (to: LatLon): number => Math.round(bearingDeg(here, to)) % 360,
    away: (to: LatLon): number => distanceKm(here, to),
    anchor: (id: RegionId): LatLon => region(id).anchor,
  };
}
export type Context = ReturnType<typeof makeContext>;

/** Closer than this a contact is an everyday one: nets, parks, friends. */
export const NEARBY_KM = 1500;
