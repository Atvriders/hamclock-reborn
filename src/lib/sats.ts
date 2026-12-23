// Where the amateur satellites are and when they come over, worked out from
// their orbital elements with the standard SGP4 model.
import {
  ecfToLookAngles, eciToEcf, eciToGeodetic, geodeticToEcf, sgp4, twoline2satrec,
  type EciVec3, type SatRec,
} from 'satellite.js';
import type { LatLon, Pass, SatInfo } from '../data/types.ts';
import { EARTH_KM } from './geo.ts';
import { DAY, HOUR, siderealDeg } from './sun.ts';

type Elements = Pick<SatInfo, 'line1' | 'line2'>;
type Vec = EciVec3<number>;

const D2R = Math.PI / 180;
const MIN = HOUR / 60;
const LIGHT_KM_S = 299792.458;
/** The Earth's gravity (km3/s2) and turn (rad/s). */
const MU = 398600.8;
const SPIN = 7.292115e-5;

interface Orbit {
  rec: SatRec;
  epoch: number;
  /** time for one revolution, ms */
  period: number;
  /** km/s: it never moves faster than this over the ground */
  topSpeed: number;
}

const orbits = new Map<string, Orbit | null>();

/** Parsing is the slow part, so every element set is read once. Null if it can't be used. */
function orbitOf(sat: Elements): Orbit | null {
  const key = `${sat.line1}\n${sat.line2}`;
  let orbit = orbits.get(key);
  if (orbit === undefined) {
    orbit = null;
    try {
      const rec = twoline2satrec(sat.line1, sat.line2);
      const perSecond = rec.no / 60, size = Math.cbrt(MU / perSecond ** 2), e = rec.ecco;
      const made: Orbit = {
        rec,
        epoch: (rec.jdsatepoch - 2440587.5) * DAY,
        period: (2 * Math.PI * 1000) / perSecond,
        topSpeed: 1.02 * (Math.sqrt((MU * (1 + e)) / (size * (1 - e))) + SPIN * size * (1 + e)),
      };
      if (stateOf(made, made.epoch)) orbit = made;
    } catch { /* not an element set */ }
    // Elements are renewed daily and a screen may run for months
    if (orbits.size > 1000) orbits.clear();
    orbits.set(key, orbit);
  }
  return orbit;
}

/** Position and velocity (km, km/s) in the frame of the stars; null when the satellite has come down. */
function stateOf(orbit: Orbit, t: number): { r: Vec; v: Vec } | null {
  // On failure satellite.js returns false for both, or an array with neither, or NaN
  const { position: r, velocity: v } = sgp4(orbit.rec, (t - orbit.epoch) / MIN);
  if (!r || !v || typeof r === 'boolean' || typeof v === 'boolean') return null;
  return Math.hypot(r.x, r.y, r.z) > 6378 + 100 ? { r, v } : null;
}

const observer = (here: LatLon) => ({ latitude: here.lat * D2R, longitude: here.lon * D2R, height: 0 });

export function position(sat: Elements, t: number): { lat: number; lon: number; altKm: number } | null {
  const orbit = orbitOf(sat), s = orbit && stateOf(orbit, t);
  if (!s) return null;
  const g = eciToGeodetic(s.r, siderealDeg(t) * D2R);
  return { lat: g.latitude / D2R, lon: g.longitude / D2R, altKm: g.height };
}

export interface Look {
  /** compass direction, and height above the horizon without refraction */
  az: number;
  el: number;
  rangeKm: number;
  /** negative while it comes closer */
  rangeRateKmS: number;
}

export function look(sat: Elements, t: number, here: LatLon): Look | null {
  const orbit = orbitOf(sat);
  return orbit && lookFrom(orbit, t, here);
}

function lookFrom(orbit: Orbit, t: number, here: LatLon): Look | null {
  const s = stateOf(orbit, t);
  if (!s) return null;
  const turned = siderealDeg(t) * D2R, me = observer(here), at = geodeticToEcf(me);
  const r = eciToEcf(s.r, turned), v = eciToEcf(s.v, turned);
  const seen = ecfToLookAngles(me, r);
  // Seen from the turning Earth the satellite's own speed is not the whole story
  const closing = (r.x - at.x) * (v.x + SPIN * r.y) + (r.y - at.y) * (v.y - SPIN * r.x) + (r.z - at.z) * v.z;
  return {
    az: (seen.azimuth / D2R) % 360, el: seen.elevation / D2R,
    rangeKm: seen.rangeSat, rangeRateKmS: closing / seen.rangeSat,
  };
}

/** The ground track, both ends included. It may jump from 180 to -180. */
export function track(sat: Elements, from: number, to: number, stepMs: number): LatLon[] {
  const out: LatLon[] = [], step = Math.max(1000, stepMs);
  const add = (t: number) => { const p = position(sat, t); if (p) out.push({ lat: p.lat, lon: p.lon }); };
  if (!(from <= to) || !Number.isFinite(to - from)) return out;
  for (let t = from; t < to; t += step) add(t);
  add(to);
  return out;
}

/** Distance along the ground from below the satellite to the edge of its view. */
export const footprintKm = (altKm: number): number =>
  (altKm > 0 ? EARTH_KM * Math.acos(EARTH_KM / (EARTH_KM + altKm)) : 0);

/** How much higher (+) or lower (-) than sent a signal arrives. Tune the other way on the uplink. */
export const dopplerHz = (khz: number, rangeRateKmS: number): number => (-khz * 1000 * rangeRateKmS) / LIGHT_KM_S;

/** Halves [a, b] down to a tenth of a second; `later` says the answer comes after t. */
function halve(a: number, b: number, later: (t: number) => boolean): number {
  while (b - a > 100) { const t = (a + b) / 2; if (later(t)) a = t; else b = t; }
  return Math.round((a + b) / 2);
}

interface Arc { aos: number; tca: number; los: number }

/** Every stretch between `from` and `to` that a satellite spends above the horizon. */
function arcs(orbit: Orbit, here: LatLon, from: number, to: number): Arc[] {
  const lat = here.lat * D2R, lon = here.lon * D2R;
  const at = geodeticToEcf(observer(here));
  const flat = at.x * Math.cos(lat) * Math.cos(lon) + at.y * Math.cos(lat) * Math.sin(lon) + at.z * Math.sin(lat);
  // Kilometres above the plane of the horizon: cheap to work out, and it can't
  // change faster than the satellite flies, which tells how far ahead is safe
  // to skip. NaN when the elements stop making sense.
  const height = (t: number): number => {
    const s = stateOf(orbit, t);
    if (!s) return NaN;
    const a = siderealDeg(t) * D2R + lon;
    return (s.r.x * Math.cos(a) + s.r.y * Math.sin(a)) * Math.cos(lat) + s.r.z * Math.sin(lat) - flat;
  };
  const stride = (h: number): number => Math.max(MIN, (Math.abs(h) / orbit.topSpeed) * 1000);
  const elevation = (t: number): number => lookFrom(orbit, t, here)?.el ?? -90;
  // No low satellite stays up this long; one that does is in a high orbit or stands still
  const patience = Math.max(30 * MIN, orbit.period);

  const out: Arc[] = [];
  let t = from, h = height(t), aos: number | null = null;
  if (h >= 0) {
    // Already up: go back to where it rose
    let b = from, hb = h;
    while (hb >= 0 && b > from - patience) {
      const c = b - stride(hb), hc = height(c);
      if (hc < 0) aos = halve(c, b, (x) => height(x) < 0);
      b = c; hb = hc;
    }
    aos ??= from;
  }
  for (;;) {
    while (aos === null) {
      const next = t + stride(h), hn = height(next);
      if (Number.isNaN(hn) || t > to) return out;
      if (hn >= 0) aos = halve(t, next, (x) => height(x) < 0);
      t = next; h = hn;
    }
    if (aos > to) return out;
    const samples = [aos];
    t = Math.max(t, aos);
    while (h >= 0 && t < to + patience) {
      if (t > aos) samples.push(t);
      t += stride(h); h = height(t);
    }
    if (Number.isNaN(h)) return out;
    const los: number = h < 0 ? halve(samples[samples.length - 1], t, (x) => height(x) >= 0) : to;
    // The highest sample, then the top between its neighbours
    let best = 0, top = -90;
    samples.forEach((x, i) => { const el = x <= los ? elevation(x) : -90; if (el > top) { top = el; best = i; } });
    const tca = halve(samples[best - 1] ?? aos, Math.min(los, samples[best + 1] ?? los), (x) => elevation(x + 50) > elevation(x - 50));
    out.push({ aos, tca, los });
    if (h >= 0) return out;
    aos = null;
  }
}

/**
 * Passes over a station, in order of rising. Times are for the plain horizon;
 * `minEl` leaves out the passes that never climb that high. A pass counts if any
 * of it lies between `from` and `to`, and it is always given whole. A satellite
 * that stands still in the sky gives one pass that lasts exactly from `from` to `to`.
 */
export function passes(sats: SatInfo[], here: LatLon, from: number, to: number, minEl = 0): Pass[] {
  if (!(from <= to) || !Number.isFinite(to - from)) return [];
  const out: Pass[] = [];
  for (const sat of sats) {
    const orbit = orbitOf(sat);
    for (const { aos, tca, los } of orbit ? arcs(orbit, here, from, to) : []) {
      const rise = lookFrom(orbit!, aos, here), top = lookFrom(orbit!, tca, here), set = lookFrom(orbit!, los, here);
      if (!rise || !top || !set || top.el < minEl) continue;
      const { norad, label, kind, up, down, how, heard24h } = sat;
      out.push({
        norad, label, kind, up, down, how, heard24h,
        aos, tca, los, maxEl: top.el, aosAz: rise.az, tcaAz: top.az, losAz: set.az,
      });
    }
  }
  return out.sort((a, b) => a.aos - b.aos || a.norad - b.norad);
}
