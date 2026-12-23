// Which bands should carry a path, and when.
//
// The ionosphere comes from KC2G's 24-hour assimilated forecast (ForecastGrid).
// The path calculation follows ITU-R P.533: F2 basic MUF at the control points,
// and the lowest usable frequency from the daylight along the ray.
//
// The open/maybe/closed limits are not folklore. They were fitted on 2026-12-22
// to 11,000 pairs of places compared with 120,000 WSPR reports: below 0.85 of
// the LUF 3-4 % of paths worked, up to the MUF 60-85 % did, between 1.0 and
// 1.35 times the MUF about 45 %, and beyond that about 20 %. The band nearest
// 0.75 of the MUF was the right pick 78 % of the time. Where there are reports
// of what was really heard, they weigh in (see witness.ts). The forecast says
// nothing about signal strength: measured reports do that (see reception.ts).
import type { BandId, ForecastGrid, LatLon, Openness } from '../data/types.ts';
import { band, HF_BANDS } from './bands.ts';
import { bearingDeg, destination, distanceKm, EARTH_KM } from './geo.ts';
import { unpack } from './grid.ts';
import { elevationFrom, HOUR, subsolar } from './sun.ts';

const D2R = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** What reception reports say about one band on a path. */
export interface Seen {
  /** how far they move the odds of getting through, in logits */
  push: number;
  /** how good the signals were, about dB: for choosing between open bands */
  good: number;
}

export interface PathForecast {
  km: number;
  bearing: number;
  /** MHz */
  muf: number;
  luf: number;
  /** null: nobody was on the air to say anything about this band */
  seen?(id: BandId): Seen | null;
}

export interface Forecast {
  /** first and last instant the grid covers */
  from: number;
  to: number;
  mufAt(lat: number, lon: number, t: number): number;
  path(a: LatLon, b: LatLon, t: number, long?: boolean): PathForecast;
}

/** ITU-R P.1239-style E-layer critical frequency from the sun's elevation. */
function foE(elevation: number, ssn: number): number {
  const chi = 90 - elevation;
  const x = chi < 80 ? Math.cos(chi * D2R) : Math.cos((90 - 11.04 * Math.log(1 + Math.exp((89.98 - chi) / 12))) * D2R);
  return Math.max(0.4, 0.9 * Math.pow((180 + 1.44 * ssn) * Math.max(1e-5, x), 0.25));
}

/** Electron gyrofrequency at 300 km from the dipole field, MHz. */
function gyro(lat: number, lon: number): number {
  const s = Math.sin(lat * D2R) * 0.98687 + Math.cos(lat * D2R) * 0.16152 * Math.cos((lon + 72.7) * D2R);
  return 0.7579 * Math.sqrt(1 + 3 * s * s);
}

interface Control { m: number; b: number; dmax: number; f2: number; gyf: number; height: number }

function control(muf3: number, m: number, e: number, gyf: number): Control {
  const f2 = muf3 / m, x = Math.max(2, f2 / e);
  const b = m - 0.124 + (m * m - 4) * (0.0215 + 0.005 * Math.sin(7.854 / x - 1.9635));
  const dmax = 4780 + (12610 + 2140 / x ** 2 - 49720 / x ** 4 + 688900 / x ** 6) * (1 / b - 0.303);
  return { m, b, dmax: clamp(dmax, 2000, 4000), f2, gyf, height: clamp(1490 / m - 176, 150, 500) };
}

const shape = (d: number, dmax: number) => {
  const z = 1 - (2 * d) / dmax;
  return 0.74 + z * (-0.591 + z * (-0.424 + z * (-0.090 + z * (0.088 + z * (0.181 + z * 0.096)))));
};
const f2Muf = (c: Control, d: number) =>
  (1 + (shape(d, c.dmax) / shape(3000, c.dmax)) * (c.b - 1)) * c.f2 + (c.gyf / 2) * (1 - d / c.dmax);

/** Take-off angle for a hop of `d` km reflected at `h` km, radians. */
const takeoff = (d: number, h: number) => {
  const t = d / EARTH_KM / 2;
  return Math.atan(1 / Math.tan(t) - EARTH_KM / (EARTH_KM + h) / Math.sin(t));
};
/** Longest possible hop, km */
const reach = (c: Control) => Math.min(c.dmax, 2 * EARTH_KM * Math.acos(EARTH_KM / (EARTH_KM + c.height)));
const hops = (km: number, longest: number, height: number) => {
  let n = Math.floor(km / longest) + 1;
  while (takeoff(km / n, height) < 3 * D2R && n < 24) n++;
  return n;
};
// P.533's distance factor for paths beyond 7000 km
const farFactor = (d: number) =>
  ((((((-2.40074637494790e-24 * d + 25.8520201885984e-21) * d - 92.4986988833091e-18) * d
    + 102.342990689362e-15) * d + 22.0776941764705e-12) * d + 87.4376851991085e-9) * d + 29.1996868566837e-6) * d;

export function makeForecast(g: ForecastGrid): Forecast {
  const muf = unpack(g.muf), mf = unpack(g.m);
  const from = muf.from, to = muf.to;
  const mufAt = muf.at;

  function path(a: LatLon, b: LatLon, t: number, long = false): PathForecast {
    let km = Math.max(50, distanceKm(a, b)), brg = bearingDeg(a, b);
    if (long) { km = 40030 - km; brg = (brg + 180) % 360; }
    const over = subsolar(t);
    const at = (d: number): Control => {
      const p = destination(a, brg, d);
      return control(mufAt(p.lat, p.lon, t), mf.at(p.lat, p.lon, t),
        foE(elevationFrom(over, p.lat, p.lon), g.ssn), gyro(p.lat, p.lon));
    };
    const mid = at(km / 2);
    const n = hops(km, mid.dmax, mid.height), d0 = km / n;
    const n3 = hops(km, 4000, 300), dm = km / n3;

    let top: number;
    if (n === 1) top = f2Muf(mid, km);
    else {
      const near = km <= reach(mid) ? f2Muf(mid, km) : Math.min(...[d0 / 2, km - d0 / 2].map((d) => { const c = at(d); return f2Muf(c, reach(c)); }));
      if (km <= 7000) top = near;
      else {
        const ff = farFactor(dm);
        const end = (d: number) => { const c = at(d), fz = c.f2 + c.gyf / 2; return fz + (1.1 * c.f2 * c.m - fz) * ff; };
        const far = Math.min(end(dm / 2), end(km - dm / 2)), w = clamp((km - 7000) / 2000, 0, 1);
        top = near * (1 - w) + far * w;
      }
    }

    // Lowest usable frequency: daylight where the ray crosses 90 km, both ways per hop
    let light = 0;
    for (let i = 0; i < n3; i++) for (const q of [0.15, 0.85]) {
      const p = destination(a, brg, (i + q) * dm);
      light += Math.sqrt(Math.max(0, Math.sin(elevationFrom(over, p.lat, p.lon) * D2R)));
    }
    const i90 = Math.asin((EARTH_KM * Math.cos(takeoff(dm, 90))) / (EARTH_KM + 90));
    const half = dm / EARTH_KM / 2;
    const slant = n3 * 2 * EARTH_KM * Math.abs(Math.sin(half) / Math.cos(takeoff(dm, 300) + half));
    const low = 5.3 * Math.sqrt(((1 + 0.009 * g.ssn) * light) / (Math.cos(i90) * Math.log(9.5e6 / slant))) - mid.gyf;
    return { km, bearing: brg, muf: top, luf: Math.max(Math.sqrt(km / 3000), low) };
  }

  return { from, to, mufAt, path };
}

/** The frequency most likely to work, MHz. */
export const bestMhz = (p: PathForecast): number => Math.max(p.luf * 1.05, p.muf * 0.75);

/** Open/maybe/closed for one band, before looking at the other bands. */
export function openness(id: BandId, p: PathForecast): Exclude<Openness, 'best'> {
  const b = band(id);
  if (!b.f2) return 'closed';
  const f = b.khz / 1000, r = f / p.muf, seen = p.seen?.(id);
  if (seen) {
    const over = Math.max(0, Math.log(r)), low = Math.max(0, Math.log(0.6 / r)), under = clamp(Math.log(p.luf / f), 0, 1.2);
    const odds = seen.push - 0.72 - 2.18 * over - 1.94 * low - 2.33 * under;
    return odds >= 0 ? 'open' : odds >= -1.4 ? 'maybe' : 'closed'; // even odds, one in five
  }
  if (f < 0.85 * p.luf || r > 1.35) return 'closed';
  if (f < p.luf || r > 1) return 'maybe';
  return r < 0.3 && p.km > 3000 ? 'maybe' : 'open';
}

/** All HF bands on one path. The best is the open band nearest the best frequency, unless reports know better. */
export function bandStates(p: PathForecast): Record<string, Openness> {
  const out: Record<string, Openness> = {};
  let pick: BandId | null = null, near = Infinity;
  for (const b of HF_BANDS) {
    const s = openness(b.id, p);
    out[b.id] = s;
    // 60 m is a few channels at low power in most countries: a last resort, not a tip
    const off = Math.abs(Math.log(b.khz / 1000 / bestMhz(p))) + (b.id === '60m' ? 0.35 : 0) - 0.04 * (p.seen?.(b.id)?.good ?? -25);
    if (s === 'open' && off < near) { near = off; pick = b.id; }
  }
  if (pick) out[pick] = 'best';
  return out;
}

export interface Window { band: BandId; start: number; end: number; level: 'open' | 'maybe' }

/** Stretches of the forecast during which a band is usable to a place. */
export function windows(f: Forecast, a: LatLon, b: LatLon, id: BandId, from: number, to: number, stepMs = HOUR / 4): Window[] {
  const out: Window[] = [];
  let cur: Window | null = null;
  for (let t = from; t < to; t += stepMs) {
    const s = openness(id, f.path(a, b, t));
    if (s === 'closed') { cur = null; continue; }
    if (cur && cur.level === s) cur.end = Math.min(to, t + stepMs);
    else { cur = { band: id, start: t, end: Math.min(to, t + stepMs), level: s as 'open' | 'maybe' }; out.push(cur); }
  }
  return out;
}
