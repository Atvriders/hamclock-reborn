// Where the sun is and when it rises. Good to about 0.01 degree, which is far
// finer than the ionosphere cares about.
import type { LatLon } from '../data/types.ts';
import { wrapLon } from './geo.ts';

const D2R = Math.PI / 180;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

interface SunVector { dec: number; ra: number; eclipticLon: number; days: number }

function sunVector(ms: number): SunVector {
  const days = ms / DAY + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * days) * D2R;
  const lon = 280.459 + 0.98564736 * days + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g);
  const e = (23.439 - 0.00000036 * days) * D2R;
  return {
    dec: Math.asin(Math.sin(e) * Math.sin(lon * D2R)),
    ra: Math.atan2(Math.cos(e) * Math.sin(lon * D2R), Math.cos(lon * D2R)),
    eclipticLon: ((lon % 360) + 360) % 360,
    days,
  };
}

/** Greenwich sidereal angle in degrees. */
export const siderealDeg = (ms: number): number => {
  const days = ms / DAY + 2440587.5 - 2451545.0;
  return (((280.46061837 + 360.98564736629 * days) % 360) + 360) % 360;
};

/** The point on Earth with the sun straight overhead. */
export function subsolar(ms: number): LatLon {
  const s = sunVector(ms);
  return { lat: s.dec / D2R, lon: wrapLon(s.ra / D2R - siderealDeg(ms)) };
}

/** Solar longitude: the calendar meteor showers follow. */
export const solarLongitude = (ms: number): number => sunVector(ms).eclipticLon;

/** Elevation of the sun in degrees given its overhead point (no refraction). */
export function elevationFrom(over: LatLon, lat: number, lon: number): number {
  const p = lat * D2R, d = over.lat * D2R;
  return Math.asin(Math.max(-1, Math.min(1,
    Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos((lon - over.lon) * D2R)))) / D2R;
}
export const sunElevation = (ms: number, lat: number, lon: number): number => elevationFrom(subsolar(ms), lat, lon);

/** Upper limb on the horizon with normal refraction. */
export const HORIZON = -0.833;

export interface SunEvent {
  kind: 'sunrise' | 'sunset' | 'dawn' | 'dusk' | 'noon';
  t: number;
}

/** Crossings of `deg` between two times, by sampling then bisection. */
function crossings(from: number, to: number, lat: number, lon: number, deg: number): { t: number; up: boolean }[] {
  const out: { t: number; up: boolean }[] = [];
  const step = 10 * 60_000;
  const f = (t: number) => sunElevation(t, lat, lon) - deg;
  let a = from, fa = f(a);
  while (a < to) {
    const b = Math.min(to, a + step), fb = f(b);
    if ((fa < 0) !== (fb < 0)) {
      let lo = a, hi = b;
      for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if ((f(mid) < 0) === (fa < 0)) lo = mid; else hi = mid; }
      out.push({ t: Math.round((lo + hi) / 2), up: fb > fa });
    }
    a = b; fa = fb;
  }
  return out;
}

/** Sunrise, sunset and civil twilight between two times, in order. */
export function sunEvents(from: number, to: number, lat: number, lon: number): SunEvent[] {
  return [
    ...crossings(from, to, lat, lon, HORIZON).map((c): SunEvent => ({ kind: c.up ? 'sunrise' : 'sunset', t: c.t })),
    ...crossings(from, to, lat, lon, -6).map((c): SunEvent => ({ kind: c.up ? 'dawn' : 'dusk', t: c.t })),
  ].sort((a, b) => a.t - b.t);
}

/**
 * The greyline: the sun is within a few degrees of the horizon, so the D layer
 * is thin while the F layer is still charged. Low bands go long here.
 */
export const GREY_LO = -7;
export const GREY_HI = 3;
export const isGreyline = (ms: number, lat: number, lon: number): boolean => {
  const e = sunElevation(ms, lat, lon);
  return e >= GREY_LO && e <= GREY_HI;
};
/** Stretches in which the sun is down at both places: the time of the low bands between them. */
export function sharedNight(a: LatLon, b: LatLon, from: number, to: number, step = 5 * 60_000): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let run: { start: number; end: number } | null = null;
  for (let t = from; t < to; t += step) {
    const over = subsolar(t), dark = elevationFrom(over, a.lat, a.lon) < HORIZON && elevationFrom(over, b.lat, b.lon) < HORIZON;
    if (!dark) run = null;
    else if (run) run.end = Math.min(to, t + step);
    else out.push(run = { start: t, end: Math.min(to, t + step) });
  }
  return out;
}

export function greylineWindows(from: number, to: number, lat: number, lon: number): { kind: 'sunrise' | 'sunset'; start: number; end: number }[] {
  if (!(to > from)) return [];
  const edges = [
    ...crossings(from, to, lat, lon, GREY_LO).map((c) => ({ ...c, lo: true })),
    ...crossings(from, to, lat, lon, GREY_HI).map((c) => ({ ...c, lo: false })),
  ].sort((a, b) => a.t - b.t);
  const out: { kind: 'sunrise' | 'sunset'; start: number; end: number }[] = [];
  let start: number | null = isGreyline(from, lat, lon) ? from : null;
  let rising = sunElevation(from + 60_000, lat, lon) > sunElevation(from, lat, lon);
  for (const e of edges) {
    const enters = e.lo === e.up;
    if (enters) { start = e.t; rising = e.up; } else if (start !== null) { out.push({ kind: rising ? 'sunrise' : 'sunset', start, end: e.t }); start = null; }
  }
  if (start !== null) out.push({ kind: rising ? 'sunrise' : 'sunset', start, end: to });
  return out;
}
