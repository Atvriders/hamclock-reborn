// The moon: where it stands, how far away it is, how much of it is lit, and when
// two stations can both see it, which is what a moon-bounce contact needs.
//
// The position is the lunar theory in Meeus, "Astronomical Algorithms", chapter
// 47, cut down to the terms that matter here. Checked against the JPL ephemeris
// for 2020-2040: never more than 0.04 degrees or 100 km out.
import { ecfToLookAngles } from 'satellite.js';
import type { LatLon } from '../data/types.ts';
import { wrapLon } from './geo.ts';
import { DAY, HORIZON, siderealDeg, solarLongitude, subsolar } from './sun.ts';

const D2R = Math.PI / 180;
const AU_KM = 149_597_871;
/** Terrestrial Time, which the theory runs on, is this far ahead of UTC. */
const TT_MS = 69_200;

// Multiples of D, M, M' and F, then the sine term of the longitude in 1e-6
// degrees and the cosine term of the distance in metres.
const LON_DIST = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
];
// The same four, then the sine term of the latitude.
const LAT = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200],
];

interface Vec { x: number; y: number; z: number }

/** Ecliptic longitude, distance, and the place in kilometres from the Earth's centre, turning with it. */
function moon(ms: number): { lon: number; km: number; at: Vec } {
  const T = ((ms + TT_MS) / DAY + 2440587.5 - 2451545) / 36525;
  const mean = 218.3164477 + 481267.88123421 * T;
  const d = (297.8501921 + 445267.1114034 * T) * D2R;
  const m = (357.5291092 + 35999.0502909 * T) * D2R;
  const a = (134.9633964 + 477198.8675055 * T + 0.0087414 * T * T) * D2R;
  const f = (93.272095 + 483202.0175233 * T - 0.0036539 * T * T) * D2R;
  let lon = 0, km = 385000.56, lat = 0;
  for (const [i, j, k, l, sin, cos] of LON_DIST) {
    const arg = i * d + j * m + k * a + l * f;
    lon += sin * Math.sin(arg);
    km += (cos / 1000) * Math.cos(arg);
  }
  for (const [i, j, k, l, sin] of LAT) lat += sin * Math.sin(i * d + j * m + k * a + l * f);

  const degrees = mean + lon / 1e6, x = degrees * D2R, y = (lat / 1e6) * D2R;
  const tilt = (23.4393 - 0.013 * T) * D2R, turned = siderealDeg(ms) * D2R;
  const ex = Math.cos(y) * Math.cos(x);
  const ey = Math.cos(y) * Math.sin(x) * Math.cos(tilt) - Math.sin(y) * Math.sin(tilt);
  const ez = Math.cos(y) * Math.sin(x) * Math.sin(tilt) + Math.sin(y) * Math.cos(tilt);
  return {
    lon: degrees, km,
    at: {
      x: km * (ex * Math.cos(turned) + ey * Math.sin(turned)),
      y: km * (ey * Math.cos(turned) - ex * Math.sin(turned)),
      z: km * ez,
    },
  };
}

/** Seen from the station itself: at the horizon that is up to a degree lower than from the Earth's centre. */
const look = (here: LatLon, at: Vec) =>
  ecfToLookAngles({ latitude: here.lat * D2R, longitude: here.lon * D2R, height: 0 }, at);

const elevation = (ms: number, here: LatLon): number => look(here, moon(ms).at).elevation / D2R;

const NAMES = [
  'new', 'waxing crescent', 'first quarter', 'waxing gibbous',
  'full', 'waning gibbous', 'last quarter', 'waning crescent',
];

/** 'new', 'full' and the quarters keep their name for half a day either side. */
function phaseName(phase: number): string {
  const quarter = phase * 4, nearest = Math.round(quarter);
  return Math.abs(quarter - nearest) < 0.07 ? NAMES[(nearest % 4) * 2] : NAMES[Math.floor(quarter) * 2 + 1];
}

export interface Moon {
  /** compass direction and height above the horizon, without refraction */
  az: number;
  el: number;
  /** declination: how far north of the equator it stands, the same for everybody */
  dec: number;
  /** from the centre of the Earth, as almanacs give it */
  distKm: number;
  /** lit part of the disc, 0-1 */
  lit: number;
  /** 0 = new, 0.25 = first quarter, 0.5 = full */
  phase: number;
  name: string;
  /** degrees between moon and sun: below about 10 the sun's noise is in the beam */
  sunSep: number;
}

export function moonAt(t: number, here: LatLon): Moon {
  const { lon, km, at } = moon(t);
  const over = subsolar(t), la = over.lat * D2R, lo = over.lon * D2R;
  const sun = { x: AU_KM * Math.cos(la) * Math.cos(lo), y: AU_KM * Math.cos(la) * Math.sin(lo), z: AU_KM * Math.sin(la) };
  const seen = look(here, at), glare = look(here, sun);
  const cosSep = Math.sin(seen.elevation) * Math.sin(glare.elevation)
    + Math.cos(seen.elevation) * Math.cos(glare.elevation) * Math.cos(seen.azimuth - glare.azimuth);

  // The lit part follows from the angle Earth-moon-sun
  const x = sun.x - at.x, y = sun.y - at.y, z = sun.z - at.z;
  const cosAngle = -(at.x * x + at.y * y + at.z * z) / (km * Math.hypot(x, y, z));

  const phase = ((((lon - solarLongitude(t)) / 360) % 1) + 1) % 1;
  return {
    az: (seen.azimuth / D2R) % 360,
    el: seen.elevation / D2R,
    dec: Math.asin(at.z / km) / D2R,
    distKm: km,
    lit: (1 + cosAngle) / 2,
    phase,
    name: phaseName(phase),
    sunSep: Math.acos(Math.max(-1, Math.min(1, cosSep))) / D2R,
  };
}

const usable = (from: number, to: number): boolean => from <= to && Number.isFinite(to - from);

/** Halves [a, b] down to a tenth of a second; `later` says the answer comes after t. */
function halve(a: number, b: number, later: (t: number) => boolean): number {
  while (b - a > 100) { const t = (a + b) / 2; if (later(t)) a = t; else b = t; }
  return Math.round((a + b) / 2);
}

/**
 * Where f crosses zero and where it peaks. The turning points are found first:
 * between two of them f only rises or only falls, so no crossing is missed,
 * however short the time above zero. Reaches one step beyond both ends.
 */
function shape(f: (t: number) => number, from: number, to: number): { crossings: { t: number; up: boolean }[]; peaks: number[] } {
  const step = DAY / 48;
  const crossings: { t: number; up: boolean }[] = [], peaks: number[] = [];
  let a = from - step, fa = f(a), b = from, fb = f(b);
  let turn = a, above = fa >= 0;
  const reach = (t: number, ft: number) => {
    const up = ft >= 0;
    if (up !== above) crossings.push({ t: halve(turn, t, (x) => (f(x) >= 0) !== up), up });
    turn = t; above = up;
  };
  while (b < to + step) {
    const c = b + step, fc = f(c), rising = fb >= fa;
    if (rising !== (fc >= fb)) {
      const t = halve(a, c, (x) => (f(x + 1000) >= f(x - 1000)) === rising);
      reach(t, f(t));
      if (rising) peaks.push(t);
    }
    a = b; fa = fb; b = c; fb = fc;
  }
  reach(b, fb);
  return { crossings, peaks };
}

export interface MoonEvent { kind: 'rise' | 'set' | 'highest'; t: number; el: number }

/**
 * Moonrise and moonset as almanacs count them (upper edge, normal refraction),
 * and the highest point while it is up. Near the poles there may be none for days.
 */
export function moonEvents(from: number, to: number, here: LatLon): MoonEvent[] {
  if (!usable(from, to)) return [];
  const { crossings, peaks } = shape((t) => elevation(t, here) - HORIZON, from, to);
  return [
    ...crossings.map((c): MoonEvent => ({ kind: c.up ? 'rise' : 'set', t: c.t, el: elevation(c.t, here) })),
    ...peaks.map((t): MoonEvent => ({ kind: 'highest', t, el: elevation(t, here) })).filter((e) => e.el >= HORIZON),
  ].filter((e) => e.t >= from && e.t <= to).sort((p, q) => p.t - q.t);
}

const QUARTERS = ['new', 'first quarter', 'full', 'last quarter'] as const;
export interface MoonPhase { kind: (typeof QUARTERS)[number]; t: number }

export function moonPhases(from: number, to: number): MoonPhase[] {
  if (!usable(from, to)) return [];
  const perDegree = (29.530588 * DAY) / 360;
  const ahead = (t: number) => moon(t).lon - solarLongitude(t);
  const out: MoonPhase[] = [];
  let n = Math.ceil((((ahead(from) % 360) + 360) % 360) / 90), t = from;
  for (;; n++) {
    // The moon's pace varies by a sixth, so each correction leaves a sixth of the error
    for (let i = 0; i < 12; i++) t += wrapLon(n * 90 - ahead(t)) * perDegree;
    if (t > to) return out;
    if (t >= from) out.push({ kind: QUARTERS[n % 4], t: Math.round(t) });
  }
}

/** The closest the moon ever comes, near enough. */
const CLOSEST_KM = 356_400;

/** Extra path loss there and back compared with the closest perigee, 0 to 2.3 dB. */
export const emeLossDb = (distKm: number): number =>
  (distKm > CLOSEST_KM ? 40 * Math.log10(distKm / CLOSEST_KM) : 0);

/** When both stations have the moon at least `minEl` degrees up. */
export function moonWindows(from: number, to: number, a: LatLon, b: LatLon, minEl: number): { start: number; end: number }[] {
  if (!usable(from, to)) return [];
  const f = (t: number) => {
    const { at } = moon(t);
    return Math.min(look(a, at).elevation, look(b, at).elevation) / D2R - minEl;
  };
  const out: { start: number; end: number }[] = [];
  const { crossings } = shape(f, from, to);
  let start = f(from) >= 0 ? from : null;
  for (const c of crossings) {
    if (c.t <= from) continue;
    if (c.t >= to) break;
    if (c.up) start = c.t;
    else if (start !== null) { out.push({ start, end: c.t }); start = null; }
  }
  if (start !== null && start < to) out.push({ start, end: to });
  return out;
}
