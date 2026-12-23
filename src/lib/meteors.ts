// The yearly meteor showers. Each meteor leaves a trail that throws VHF signals
// back for a moment, so a good shower opens 6 m and 2 m out to about 2000 km.
//
// Dates, radiants, speeds and rates: the working list in the International
// Meteor Organization's 2027 calendar, every shower with a zenithal rate (ZHR)
// of 5 or more. How fast activity rises and falls: P. Jenniskens, "Meteor stream
// activity I", 1994, as tabulated in the space standard ECSS-E-ST-10-04C.
import type { LatLon } from '../data/types.ts';
import { wrapLon } from './geo.ts';
import { DAY, siderealDeg, solarLongitude } from './sun.ts';

const D2R = Math.PI / 180;

export interface Shower {
  /** the IAU's three letters */
  id: string;
  name: string;
  peak: number;
  start: number;
  end: number;
  /** meteors an hour at the peak, for one observer under a dark sky with the radiant overhead */
  zhr: number;
  /** where they seem to come from, at the peak */
  raDeg: number;
  decDeg: number;
  speedKmS: number;
}

/** A shower drops to a tenth of its rate 1/slope degrees from the peak. Slopes are [before, after]. */
interface Fall { slope: [number, number]; sharp?: { share: number; slope: [number, number] } }
const even = (slope: number): Fall => ({ slope: [slope, slope] });
/** The usual value for the showers nobody has measured well enough. */
const TYPICAL = even(0.2);

// Start, peak and end are the sun's longitude in degrees, which fixes the date
// in every year: the Earth meets a stream at the same point of its orbit.
type Row = [id: string, name: string, start: number, peak: number, end: number,
  ra: number, dec: number, speed: number, zhr: number, fall: Fall];
const LIST: Row[] = [
  ['ACE', 'alpha Centaurids', 311, 319.4, 332, 211, -58, 58, 6, even(0.18)],
  ['LYR', 'Lyrids', 24, 32.32, 40, 271, 34, 49, 18, even(0.22)],
  ['ETA', 'eta Aquariids', 28, 45.5, 67, 338, -1, 66, 50, even(0.08)],
  ['ARI', 'Daytime Arietids', 53, 76.7, 93, 43, 24, 38, 30, even(0.1)],
  ['GDR', 'July gamma Draconids', 122, 125.13, 128, 280, 51, 27, 5, TYPICAL],
  ['CAP', 'alpha Capricornids', 101, 128, 143, 307, -10, 23, 5, even(0.041)],
  ['SDA', 'Southern delta Aquariids', 109, 128, 150, 340, -16, 41, 25, even(0.091)],
  ['PER', 'Perseids', 114, 140, 151, 48, 58, 59, 100,
    { slope: [0.05, 0.092], sharp: { share: 0.75, slope: [0.35, 0.35] } }],
  ['AUR', 'Aurigids', 154, 158.6, 163, 91, 39, 66, 6, even(0.19)],
  ['SPE', 'September epsilon Perseids', 162, 166.7, 179, 48, 40, 64, 8, TYPICAL],
  ['DSX', 'Daytime Sextantids', 177, 188, 193, 156, -2, 32, 5, TYPICAL],
  ['OCT', 'October Camelopardalids', 191, 192.58, 193, 164, 79, 47, 5, TYPICAL],
  ['DRA', 'Draconids', 192, 195.4, 197, 263, 56, 20, 5, TYPICAL],
  ['ORI', 'Orionids', 188, 208, 225, 95, 16, 66, 20, even(0.12)],
  ['STA', 'Southern Taurids', 177, 223, 238, 52, 15, 27, 7, even(0.026)],
  ['NTA', 'Northern Taurids', 206, 230, 258, 58, 22, 29, 5, even(0.026)],
  ['LEO', 'Leonids', 223, 235.27, 248, 152, 22, 71, 15,
    { slope: [0.025, 0.15], sharp: { share: 0.83, slope: [0.55, 0.55] } }],
  ['PUP', 'Puppid-Velids', 248, 255, 264, 123, -45, 44, 10, even(0.034)],
  ['HYD', 'sigma Hydrids', 250, 257, 269, 125, 2, 58, 7, even(0.1)],
  ['GEM', 'Geminids', 251, 262.2, 269, 112, 33, 35, 150,
    { slope: [0.09, 0.31], sharp: { share: 0.8, slope: [0.59, 0.81] } }],
  ['URS', 'Ursids', 265, 270.7, 275, 217, 76, 33, 10,
    { slope: [0.08, 0.2], sharp: { share: 0.83, slope: [0.9, 0.9] } }],
  ['QUA', 'Quadrantids', 276, 283.15, 292, 230, 49, 41, 80,
    { slope: [0.37, 0.45], sharp: { share: 0.85, slope: [2.5, 2.5] } }],
];
const FALL = new Map(LIST.map((r) => [r[0], r[9]]));

/** The sun comes back to the same place among the stars after this long. */
const YEAR = 365.25636 * DAY;
const J2000 = Date.UTC(2000, 0, 1, 12);

/**
 * The sun's longitude as the shower lists count it, from the equinox of the year
 * 2000. The equinox itself moves a degree in 72 years; left out, every peak would
 * now come nine hours early.
 */
const sunAt = (t: number): number => solarLongitude(t) - (0.0139689 * (t - J2000)) / (365.25 * DAY);

/** The time nearest to `near` when the sun reaches a longitude. */
function timeOf(longitude: number, near: number): number {
  let t = near;
  for (let i = 0; i < 6; i++) t += (wrapLon(longitude - sunAt(t)) / 360) * YEAR;
  return Math.round(t);
}

/** The showers active at any time between `from` and `to`, in order of their peaks. */
export function showers(from: number, to: number): Shower[] {
  const out: Shower[] = [];
  if (!(from <= to) || !Number.isFinite(to - from)) return out;
  for (const [id, name, startLon, peakLon, endLon, raDeg, decDeg, speedKmS, zhr] of LIST) {
    for (let near = from; ; near += YEAR) {
      const peak = timeOf(peakLon, near), start = timeOf(startLon, peak), end = timeOf(endLon, peak);
      if (start > to) break;
      if (end >= from) out.push({ id, name, peak, start, end, zhr, raDeg, decDeg, speedKmS });
    }
  }
  return out.sort((a, b) => a.peak - b.peak);
}

/** Turns a direction from equator to ecliptic, or back again with a negative angle. Radians. */
function tilt(lon: number, lat: number, by: number): { lon: number; lat: number } {
  const x = Math.cos(lat) * Math.cos(lon), y = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
  return {
    lon: Math.atan2(y * Math.cos(by) + z * Math.sin(by), x),
    lat: Math.asin(Math.max(-1, Math.min(1, z * Math.cos(by) - y * Math.sin(by)))),
  };
}
const ECLIPTIC = 23.44 * D2R;

/**
 * Where the radiant stands in the sky. It drifts about a degree a day along the
 * ecliptic, keeping its place relative to the sun, which matters for showers
 * that last for weeks.
 */
export function radiant(shower: Shower, t: number, here: LatLon): { az: number; el: number } {
  const peak = tilt(shower.raDeg * D2R, shower.decDeg * D2R, ECLIPTIC);
  const { lon: ra, lat: dec } = tilt(peak.lon + (sunAt(t) - sunAt(shower.peak)) * D2R, peak.lat, -ECLIPTIC);
  const hour = (siderealDeg(t) + here.lon) * D2R - ra, lat = here.lat * D2R;
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour);
  const north = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.cos(hour) * Math.sin(lat);
  const east = -Math.cos(dec) * Math.sin(hour);
  return { az: (Math.atan2(east, north) / D2R + 360) % 360, el: Math.asin(Math.max(-1, Math.min(1, up))) / D2R };
}

/** Meteors an hour to expect here, allowing for the date and the height of the radiant. */
export function expectedRate(shower: Shower, t: number, here: LatLon): number {
  if (!(t >= shower.start && t <= shower.end)) return 0;
  const { el } = radiant(shower, t, here);
  if (!(el > 0)) return 0;
  const away = Math.abs(wrapLon(sunAt(t) - sunAt(shower.peak))), side = t < shower.peak ? 0 : 1;
  const { slope, sharp } = FALL.get(shower.id) ?? TYPICAL;
  const wide = 10 ** (-slope[side] * away);
  const activity = sharp ? sharp.share * 10 ** (-sharp.slope[side] * away) + (1 - sharp.share) * wide : wide;
  return shower.zhr * activity * Math.sin(el * D2R);
}
