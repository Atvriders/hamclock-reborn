// The NCDXF/IARU beacons: 18 stations around the world take turns on five
// bands, ten seconds each, so three minutes of listening show where a band goes.
// This is the timetable. Now and then a beacon is off the air for months.
//
// Order and locators from ncdxf.org/beacon, December 2026.
import type { BandId, LatLon } from '../data/types.ts';
import { gridToLatLon } from './geo.ts';

export interface Beacon extends LatLon { call: string; place: string }

export const BEACONS: Beacon[] = [
  ['4U1UN', 'United Nations, New York', 'FN30as'],
  ['VE8AT', 'Inuvik, Canada', 'CP38gh'],
  ['W6WX', 'Mt. Umunhum, California', 'CM97bd'],
  ['KH6RS', 'Maui, Hawaii', 'BL10ts'],
  ['ZL6B', 'Masterton, New Zealand', 'RE78tw'],
  ['VK6RBP', 'Roleystone, Australia', 'OF87av'],
  ['JA2IGY', 'Mt. Asama, Japan', 'PM84jk'],
  ['RR9O', 'Novosibirsk, Russia', 'NO14kx'],
  ['VR2B', 'Hong Kong', 'OL72bg'],
  ['4S7B', 'Colombo, Sri Lanka', 'MJ96wv'],
  ['ZS6DN', 'Pretoria, South Africa', 'KG33xi'],
  ['5Z4B', 'Kimathi, Kenya', 'KI88kv'],
  ['4X6TU', 'Tel Aviv, Israel', 'KM72jb'],
  ['OH2B', 'Lohja, Finland', 'KP20eh'],
  ['CS3B', 'São Jorge, Madeira', 'IM12jt'],
  ['LU4AA', 'Buenos Aires, Argentina', 'GF05tj'],
  ['OA4B', 'Lima, Peru', 'FH17mw'],
  ['YV5B', 'Caracas, Venezuela', 'FK60nd'],
].map(([call, place, grid]) => ({ call, place, ...gridToLatLon(grid)! }));

export const BEACON_BANDS: { band: BandId; khz: number }[] = [
  { band: '20m', khz: 14100 }, { band: '17m', khz: 18110 }, { band: '15m', khz: 21150 },
  { band: '12m', khz: 24930 }, { band: '10m', khz: 28200 },
];

const SLOT = 10_000;
const CYCLE = SLOT * BEACONS.length;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Who is on the air on a band, and for how many more seconds (10 down to 1). */
export function onAir(t: number, bandIndex: number): { index: number; beacon: Beacon; left: number } {
  const into = mod(t, CYCLE);
  // Everybody starts on 20 m and moves up a band every slot
  const index = mod(Math.floor(into / SLOT) - bandIndex, BEACONS.length);
  return { index, beacon: BEACONS[index], left: Math.ceil((SLOT - (into % SLOT)) / 1000) };
}

/** The next time, `t` included, that a beacon starts on a band. */
export function nextTurn(t: number, beaconIndex: number, bandIndex: number): number {
  const start = mod(beaconIndex + bandIndex, BEACONS.length) * SLOT;
  return t + mod(start - t, CYCLE);
}
