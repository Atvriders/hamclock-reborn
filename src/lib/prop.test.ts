import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packGrid } from '../../server/src/feeds/forecast.js';
import type { BandId, ForecastGrid, LatLon, PackedGrid } from '../data/types.ts';
import { HF_BANDS } from './bands.ts';
import { bearingDeg, distanceKm, EARTH_KM, wrapLon } from './geo.ts';
import { bandStates, makeForecast, openness, windows } from './prop.ts';
import { DAY, HOUR, sunElevation } from './sun.ts';

const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);
const at = (lat: number, lon: number): LatLon => ({ lat, lon });

const pack = (hours: number[], lo: number, hi: number, f: (lat: number, lon: number, t: number) => number): PackedGrid =>
  packGrid(hours, hours.map((t) => Array.from({ length: 19 * 36 }, (_, n) => f(-90 + 10 * Math.floor(n / 36), -180 + 10 * (n % 36), t))),
    { lat0: -90, lon0: -180, step: 10, rows: 19, cols: 36, lo, hi });

// Equinox: at 18:00Z it is noon at 88 W and midnight at 92 E
const start = Date.UTC(2027, 2, 20), t18 = start + 18 * HOUR, NOON = -88, MIDNIGHT = 92;
/** The same ionosphere everywhere: 20 MHz for 3000 km, reflected at 320 km */
const uniform = (ssn = 100): ForecastGrid => ({ muf: pack([start], 20, 40, () => 20), m: pack([start], 3, 6, () => 3), ssn });
const flat = makeForecast(uniform());
/** Two places `km` apart, one north and one south of the equator */
const across = (km: number, lon: number): [LatLon, LatLon] => { const d = (km / 2 / EARTH_KM) * (180 / Math.PI); return [at(d, lon), at(-d, lon)]; };

/** One day in which the MUF follows the sun, from 8 MHz at night to 30 with the sun overhead */
const daily = makeForecast({
  muf: pack(Array.from({ length: 25 }, (_, h) => start + h * HOUR), 2, 60, (lat, lon, t) => 8 + 22 * Math.sqrt(Math.max(0, Math.sin((sunElevation(t, lat, lon) * Math.PI) / 180)))),
  m: pack([start], 3, 6, () => 3), ssn: 50,
});
const kansas = at(39.1, -96.6), boston = at(42.4, -71.1);

test('one hop has the MUF of ITU-R P.533-14', () => {
  // Worked out separately from equations 3 to 6 of the Recommendation
  for (const [km, mhz] of [[500, 8.51], [1000, 11.67], [2000, 17.12], [3000, 19.82]]) {
    const p = flat.path(...across(km, MIDNIGHT), t18);
    near(p.km, km, 0.01, 'distance'); near(p.muf, mhz, mhz * 0.01, `${km} km`);
  }
});

test('beyond one hop the MUF of the longest hop stands', () => {
  // P.533-14, 3.5.1.2; the longest hop reaches 20.5 MHz here
  for (const km of [3300, 3400, 4200, 5000, 6900]) near(flat.path(...across(km, MIDNIGHT), t18).muf, 20.5, 0.5, `${km} km`);
});

test('at night the lowest usable frequency depends on the distance alone', () => {
  // P.533-14, equation 36
  for (const km of [300, 1000, 3000, 8000]) near(flat.path(...across(km, MIDNIGHT), t18).luf, Math.sqrt(km / 3000), 1e-6, `${km} km`);
});

test('by day it rises with the sun and with the sunspots', () => {
  // P.533-14, equation 33, for a single hop of 3000 km at noon
  for (const [ssn, mhz] of [[0, 5.42], [100, 7.76]]) near(makeForecast(uniform(ssn)).path(...across(3000, NOON), t18).luf, mhz, mhz * 0.03, `${ssn} sunspots`);
  const [a, b] = across(2000, NOON), luf = (h: number) => flat.path(a, b, t18 + h * HOUR).luf; // h = hours from noon
  for (let h = -5; h < 0; h++) assert.ok(luf(h) < luf(h + 1) && luf(-h) < luf(-h - 1), `${-h} hours from noon`);
  near(luf(-8), Math.sqrt(2000 / 3000), 1e-3, 'before dawn');
});

test('80 m belongs to the night and 15 m to the day', () => {
  const [a, b] = across(2000, NOON), state = (id: BandId, h: number) => openness(id, daily.path(a, b, start + h * HOUR));
  assert.deepEqual([state('80m', 6), state('80m', 18)], ['open', 'closed']);
  assert.deepEqual([state('15m', 6), state('15m', 18)], ['closed', 'open']);
});

test('distance and heading are those of the great circle, and both ends see the same path', () => {
  for (const b of [boston, at(51.5, -0.1), at(35.7, 139.8), at(-33.9, 151.2), at(-17.5, 179.9)]) for (const h of [3, 14]) {
    const there = daily.path(kansas, b, start + h * HOUR), back = daily.path(b, kansas, start + h * HOUR);
    assert.equal(there.km, distanceKm(kansas, b)); assert.equal(there.bearing, bearingDeg(kansas, b));
    near(there.muf, back.muf, 1e-6, 'MUF'); near(there.luf, back.luf, 1e-6, 'LUF');
  }
});

test('the long path goes the other way round, through its own ionosphere', () => {
  // 8 MHz between 160 and 20 west, 30 MHz in the rest of the world
  const split = makeForecast({ muf: pack([start], 8, 30, (_, lon) => (Math.abs(lon + 90) <= 70 ? 8 : 30)), m: pack([start], 3, 6, () => 3), ssn: 100 });
  const a = at(0, -160), b = at(0, -20), short = split.path(a, b, t18), long = split.path(a, b, t18, true);
  near(short.km + long.km, 2 * Math.PI * EARTH_KM, 1, 'once round the Earth');
  near(Math.abs(wrapLon(short.bearing - long.bearing)), 180, 1e-9, 'headings');
  assert.ok(short.muf < 10 && long.muf > 28, `${short.muf} and ${long.muf} MHz`);
});

test('open, maybe and closed', () => {
  // 20 m is 14.074 MHz: MUF, LUF, km
  const state = (muf: number, luf: number, km = 2000, id: BandId = '20m') => openness(id, { muf, luf, km, bearing: 0 });
  assert.deepEqual([state(20, 5), state(14.08, 14.07)], ['open', 'open'], 'between the two limits');
  assert.deepEqual([state(14, 5), state(10.5, 5), state(10.4, 5)], ['maybe', 'maybe', 'closed'], 'up to 1.35 times the MUF');
  assert.deepEqual([state(30, 14.1), state(30, 16.5), state(30, 16.6)], ['maybe', 'maybe', 'closed'], 'down to 0.85 of the LUF');
  assert.deepEqual([state(50, 5, 5000), state(50, 5, 3000)], ['maybe', 'open'], 'far below the MUF a long path takes many hops');
  assert.deepEqual([state(90, 1, 2000, '6m'), state(200, 1, 2000, '2m')], ['closed', 'closed'], 'not carried by the F2 layer');
});

test('one band is the best: the open one nearest three quarters of the MUF', () => {
  const states = (muf: number, luf: number, km = 2500) => bandStates({ muf, luf, km, bearing: 0 });
  assert.deepEqual(states(19, 2), {
    '160m': 'maybe', '80m': 'open', '60m': 'open', '40m': 'open', '30m': 'open', '20m': 'best', '17m': 'open', '15m': 'maybe', '12m': 'maybe', '10m': 'closed',
  });
  assert.equal(states(21.3, 17)['17m'], 'best', 'but above the LUF');
  assert.equal(states(7.5, 5.2)['40m'], 'best', '60 m is no tip while another band is open');
  assert.equal(states(6, 5.2)['60m'], 'best', 'and one when nothing else is');
  for (let muf = 2; muf < 60; muf *= 1.07) for (const luf of [0.5, 2, 5, 12, 25]) {
    const s = states(muf, luf), open = HF_BANDS.filter((b) => openness(b.id, { muf, luf, km: 2500, bearing: 0 }) === 'open');
    assert.deepEqual(Object.keys(s), HF_BANDS.map((b) => b.id));
    assert.equal(Object.values(s).filter((x) => x === 'best').length, open.length ? 1 : 0, `MUF ${muf}, LUF ${luf}`);
  }
});

test('windows join what belongs together', () => {
  const [a, b] = across(2000, NOON);
  for (const { id } of HF_BANDS) {
    const list = windows(daily, a, b, id, daily.from, daily.to);
    for (let t = daily.from; t < daily.to; t += HOUR / 4) {
      const level = openness(id, daily.path(a, b, t));
      assert.deepEqual(list.filter((w) => t >= w.start && t < w.end).map((w) => w.level), level === 'closed' ? [] : [level], `${id} ${new Date(t).toISOString()}`);
    }
    list.slice(1).forEach((w, i) => assert.ok(w.start > list[i].end || (w.start === list[i].end && w.level !== list[i].level), `${id}: windows ${i} and ${i + 1}`));
    assert.ok(list.every((w) => w.band === id && w.end > w.start));
  }
  assert.deepEqual(windows(daily, a, b, '15m', daily.from, daily.to).map((w) => w.level), ['maybe', 'open', 'maybe'], '15 m opens and closes once a day');
  assert.deepEqual(windows(daily, a, b, '6m', daily.from, daily.to), []);
  assert.deepEqual(windows(daily, a, b, '20m', daily.to, daily.from), [], 'from later than to');
});

test('windows end with the interval', () => {
  const [a, b] = across(2000, MIDNIGHT);
  assert.deepEqual(windows(flat, a, b, '20m', t18, t18 + 2 * HOUR), [{ band: '20m', start: t18, end: t18 + 2 * HOUR, level: 'open' }]);
});

test('poles, the date line, the same place and the far side give sound numbers', () => {
  const places = [kansas, boston, at(-39.1, 83.4), at(90, 0), at(-90, 0), at(0, 180), at(0, -180), at(12, 179.99), at(89.9, -45)];
  for (const a of places) for (const b of places) for (const long of [false, true]) for (const t of [start, start + 9.3 * HOUR, start - DAY, start + 5 * DAY]) {
    const p = daily.path(a, b, t, long), what = JSON.stringify([a, b, long, p]);
    assert.ok(Object.values(p).every(Number.isFinite), what);
    assert.ok(p.km >= 50 && p.km <= 40030 && p.bearing >= 0 && p.bearing < 360 && p.muf > 0 && p.luf > 0, what);
  }
  assert.equal(daily.mufAt(39, -96, start - DAY), daily.mufAt(39, -96, start), 'before the forecast its first hour counts');
});
