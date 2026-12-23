import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LatLon, SatInfo } from '../data/types.ts';
import { dopplerHz, footprintKm, look, passes, position, track } from './sats.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (iso: string): number => Date.parse(iso);
const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);

const sat = (label: string, line1: string, line2: string): SatInfo => ({
  name: label, label, norad: Number(line1.slice(2, 7)), kind: 'fm', line1, line2,
  up: '145.850', down: '436.795', how: 'FM, 67 Hz tone', heard24h: 12,
});
// Elements as published on 22 December 2026
const ISS = sat('ISS', '1 25544U 98067A   26356.22095566  .00004199  00000-0  81655-4 0  9999', '2 25544  51.6325  89.4313 0006828 155.0755 205.0565 15.49947863600908');
const SO50 = sat('SO-50', '1 27607U 02058C   26356.20161051  .00000174  00000-0  38814-4 0  9995', '2 27607  64.5524 267.1201 0064649 227.4360 132.1280 14.83409629292345');
const RS44 = sat('RS-44', '1 44909U 19096E   26356.02820410  .00000036  00000-0  91409-4 0  9996', '2 44909  82.5202 214.8806 0218396  65.2777 297.0885 12.79750962326377');
const QO100 = sat('QO-100', '1 43700U 18090A   26356.29059203  .00000165  00000-0  00000-0 0  9996', '2 43700   0.0136 300.4428 0002501  14.5258 266.2984  1.00269986 29560');
// Two from the test set published with the SGP4 model: a long, high orbit and a satellite about to fall
const MOLNIYA = sat('Molniya', '1 08195U 75081A   06176.33215444  .00000099  00000-0  11873-3 0   813', '2 08195  64.1586 279.0717 6877146 264.7651  20.2257  2.00491383225656');
const FALLING = sat('falling', '1 28872U 05037B   05333.02012661  .25992681  00000-0  24476-3 0  1534', '2 28872  96.4736 157.9986 0303955 244.0492 110.6523 16.46015938 10708');

const kansas = { lat: 39.1, lon: -96.6 }, london = { lat: 51.5, lon: 0 };
const from = at('2026-12-22T18:00:00Z');

test('position and direction agree with Skyfield', () => {
  const reference: [SatInfo, string, LatLon, number[], number[]][] = [
    // seen from the place: az, el, range, range rate; below it: lat, lon, height
    [ISS, '2026-12-23T01:02:03Z', kansas, [188.78, -44.03, 9428.3, -1.0091], [-51.784, -110.775, 436.4]],
    [SO50, '2026-12-24T13:00:00Z', london, [228.98, -79.81, 13131.4, -1.1523], [-61.244, -148.602, 601.5]],
    [RS44, '2026-12-22T18:30:00Z', { lat: -33.9, lon: 151.2 }, [244.82, -54.20, 12036.8, -2.2019], [-4.268, 26.120, 1429.0]],
    [QO100, '2026-12-23T06:00:00Z', london, [148.33, 26.31, 38943.6, -0.0007], [-0.023, 25.761, 35789.6]],
    [ISS, '2026-12-28T00:00:00Z', { lat: 0, lon: 180 }, [181.36, -12.24, 4060.5, 4.3823], [-35.885, 179.025, 425.2]],
    [SO50, '2026-12-23T00:00:00Z', { lat: 90, lon: 0 }, [39.80, -68.35, 12495.2, -1.8770], [-48.931, 140.202, 625.7]],
  ];
  for (const [s, iso, here, seen, below] of reference) {
    const l = look(s, at(iso), here)!, p = position(s, at(iso))!;
    near(l.az, seen[0], 0.02, `${s.label} az`); near(l.el, seen[1], 0.01, `${s.label} el`);
    near(l.rangeKm, seen[2], 0.2, `${s.label} range`); near(l.rangeRateKmS, seen[3], 0.0005, `${s.label} range rate`);
    near(p.lat, below[0], 0.002, `${s.label} lat`); near(p.lon, below[1], 0.002, `${s.label} lon`); near(p.altKm, below[2], 0.1, `${s.label} height`);
  }
});

test('the range rate is how fast the range changes', () => {
  for (const s of [ISS, SO50, RS44, QO100]) for (let t = from; t < from + 3 * HOUR; t += 17 * MIN) {
    const a = look(s, t - 500, kansas)!, b = look(s, t + 500, kansas)!;
    near(look(s, t, kansas)!.rangeRateKmS, b.rangeKm - a.rangeKm, 5e-4, s.label); // SGP4's own speeds are no better than that
  }
});

// Rise, highest point and set over Kansas from Skyfield, with compass directions and height
type Expected = [aos: string, tca: string, los: string, az: [number, number, number], el: number];
const EXPECTED: [SatInfo, Expected[]][] = [
  [ISS, [
    ['23T07:43:23.9', '23T07:48:36.2', '23T07:53:49.5', [207.6, 134.0, 60.6], 29.81],
    ['23T09:20:03.2', '23T09:25:19.3', '23T09:30:36.0', [254.7, 330.3, 46.0], 30.55],
    ['23T10:58:24.2', '23T11:02:54.4', '23T11:07:24.4', [293.5, 349.7, 46.0], 11.17],
    ['23T12:36:22.3', '23T12:40:53.0', '23T12:45:22.7', [314.2, 10.6, 67.0], 11.26],
    ['23T14:13:10.6', '23T14:18:27.3', '23T14:23:41.5', [313.8, 30.0, 106.2], 31.46],
    ['23T15:49:58.9', '23T15:55:08.7', '23T16:00:16.1', [298.8, 226.4, 153.7], 27.93],
  ]],
  [SO50, [
    ['22T17:51:42.2', '22T17:56:56.7', '22T18:02:12.7', [155.4, 106.0, 57.1], 10.23],
    ['22T19:29:08.4', '22T19:36:09.4', '22T19:43:14.1', [212.0, 302.0, 31.5], 83.40],
    ['22T21:11:00.3', '22T21:16:48.3', '22T21:22:37.0', [264.2, 320.2, 16.4], 13.13],
    ['22T22:56:53.9', '22T22:59:04.6', '22T23:01:15.0', [325.3, 343.8, 2.3], 1.11],
    ['23T00:41:26.0', '23T00:42:19.9', '23T00:43:13.6', [3.2, 10.8, 18.4], 0.18],
    ['23T02:19:39.4', '23T02:24:52.3', '23T02:29:58.0', [346.1, 35.5, 85.2], 9.34],
    ['23T03:58:55.4', '23T04:05:48.2', '23T04:12:24.2', [331.3, 55.5, 139.7], 58.10],
    ['23T05:39:34.7', '23T05:45:09.3', '23T05:50:35.9', [307.7, 252.3, 196.0], 13.76],
  ]],
  [RS44, [
    ['22T23:44:13.9', '22T23:51:27.5', '22T23:58:55.0', [13.6, 60.3, 106.0], 9.42],
    ['23T01:36:12.8', '23T01:46:23.1', '23T01:57:20.5', [355.2, 80.1, 163.9], 62.67],
    ['23T03:30:18.8', '23T03:39:13.8', '23T03:48:44.3', [338.1, 276.4, 214.9], 23.55],
    ['23T12:27:08.2', '23T12:32:15.9', '23T12:37:19.5', [105.3, 72.8, 40.4], 4.74],
    ['23T14:14:03.9', '23T14:23:56.3', '23T14:33:32.7', [169.8, 91.3, 13.1], 53.20],
    ['23T16:08:34.9', '23T16:17:41.4', '23T16:26:42.1', [222.9, 289.4, 356.8], 25.33],
  ]],
];

test('a day of passes to the second, the one under way included', () => {
  for (const [s, expected] of EXPECTED) {
    const got = passes([s], kansas, from, from + DAY, 0);
    assert.equal(got.length, expected.length, `${s.label}: number of passes`);
    expected.forEach(([aos, tca, los, [a, b, c], el], i) => {
      const p = got[i], t = (x: string) => at(`2026-12-${x}Z`);
      near(p.aos, t(aos), 1000, `${s.label} ${i} rise`); near(p.tca, t(tca), 1000, `${s.label} ${i} top`); near(p.los, t(los), 1000, `${s.label} ${i} set`);
      near(p.aosAz, a, 0.2, `${s.label} ${i} rise direction`); near(p.losAz, c, 0.2, `${s.label} ${i} set direction`);
      near(p.tcaAz, b, el > 60 ? 2 : 0.5, `${s.label} ${i} direction at the top`); near(p.maxEl, el, 0.05, `${s.label} ${i} height`);
    });
  }
  const underWay = passes([SO50], kansas, from, from + DAY, 0)[0];
  assert.ok(underWay.aos < from && underWay.los > from);
});

test('the list is in order of rising and carries what a panel needs', () => {
  const all = passes([ISS, SO50, RS44], kansas, from, from + DAY, 0);
  assert.equal(all.length, 20);
  for (let i = 1; i < all.length; i++) assert.ok(all[i].aos >= all[i - 1].aos);
  const { aos, tca, los, maxEl, aosAz, tcaAz, losAz, ...about } = all[0];
  assert.deepEqual(about, { norad: 27607, label: 'SO-50', kind: 'fm', up: '145.850', down: '436.795', how: 'FM, 67 Hz tone', heard24h: 12 });
  for (const v of [aos, tca, los, maxEl, aosAz, tcaAz, losAz]) assert.ok(Number.isFinite(v));
});

test('a lowest height leaves out the flat passes and nothing else', () => {
  const all = passes([ISS, SO50, RS44], kansas, from, from + DAY, 0);
  assert.deepEqual(passes([ISS, SO50, RS44], kansas, from, from + DAY, 25), all.filter((p) => p.maxEl >= 25));
});

test('a pass is the same whenever it is asked for', () => {
  const [p] = passes([ISS], kansas, from, from + DAY, 0);
  for (const t of [p.aos - HOUR, p.aos + 5_000, (p.aos + p.los) / 2, p.los - 5_000]) {
    const [q] = passes([ISS], kansas, t, t + 2 * MIN + HOUR, 0);
    for (const k of ['aos', 'tca', 'los'] as const) near(q[k], p[k], 300, `${k} asked from ${t - p.aos} ms after the rise`);
  }
  // Just over or not begun yet: not in the list. Still running at the end: given whole.
  assert.ok(passes([ISS], kansas, p.los + 1000, p.los + HOUR, 0).every((q) => q.aos > p.los));
  assert.deepEqual(passes([ISS], kansas, p.aos - HOUR, p.aos - 1000, 0), []);
  near(passes([ISS], kansas, p.aos - MIN, p.aos + MIN, 0)[0].los, p.los, 300, 'set after the end of the interval');
});

test('one that stands still is up all day or not at all', () => {
  const [p, ...more] = passes([QO100], london, from, from + DAY, 0);
  assert.equal(more.length, 0);
  assert.equal(p.aos, from);
  assert.equal(p.los, from + DAY);
  assert.ok(p.tca >= from && p.tca <= from + DAY);
  near(p.maxEl, 26.3, 0.1, 'height over London');
  assert.deepEqual(passes([QO100], kansas, from, from + DAY, 0), []);
});

test('a high orbit stays up for hours, and its rise is found however long ago', () => {
  const day = at('2006-06-25T12:00:00Z');
  const got = passes([MOLNIYA], kansas, day, day + DAY, 0);
  assert.equal(got.length, 3);
  near((got[0].aos - day) / HOUR, -4.24, 0.01, 'already up for more than four hours');
  near((got[0].los - day) / HOUR, 6.90, 0.01, 'set');
  near(got[0].maxEl, 81.9, 0.1, 'height');
});

test('a fallen satellite or broken elements give nothing, without a fuss', () => {
  const start = at('2005-11-29T00:29:00Z');
  assert.ok(position(FALLING, start)!.altKm > 200);
  assert.equal(position(FALLING, start + DAY), null);
  assert.equal(look(FALLING, start + DAY, kansas), null);
  assert.deepEqual(passes([FALLING], kansas, start + DAY, start + 2 * DAY, 0), []);
  assert.deepEqual(track(FALLING, start + DAY, start + 2 * DAY, MIN), []);
  const broken = [['', ''], ['not', 'elements'], [ISS.line1, ''], [ISS.line1, ISS.line2.slice(0, 30)], [ISS.line2, ISS.line1], [undefined, null]];
  for (const [line1, line2] of broken) {
    const s = { ...ISS, line1, line2 } as SatInfo;
    assert.equal(position(s, from), null);
    assert.equal(look(s, from, kansas), null);
    assert.deepEqual(passes([s, ISS], kansas, from, from + DAY, 0), passes([ISS], kansas, from, from + DAY, 0), 'its neighbours are not affected');
  }
});

test('the track runs from end to end and stays on the map', () => {
  const line = track(ISS, from, from + 95 * MIN, MIN);
  assert.equal(line.length, 96);
  const first = position(ISS, from)!, last = position(ISS, from + 95 * MIN)!;
  assert.deepEqual(line[0], { lat: first.lat, lon: first.lon });
  assert.deepEqual(line[95], { lat: last.lat, lon: last.lon });
  for (const p of line) assert.ok(Math.abs(p.lat) < 52 && Math.abs(p.lon) <= 180);
  assert.equal(track(ISS, from, from + 90_000, MIN).length, 3, 'a last short step');
  assert.equal(track(ISS, from, from, MIN).length, 1);
  assert.deepEqual(track(ISS, from, from - MIN, MIN), []);
  assert.ok(track(ISS, from, from + MIN, 0).length <= 61, 'a step of nothing is a second');
});

test('footprint and Doppler shift', () => {
  near(footprintKm(420), 2252, 1, 'ISS');
  near(footprintKm(35786), 9041, 1, 'stationary');
  assert.equal(footprintKm(0), 0);
  assert.equal(footprintKm(-10), 0);
  // The edge of the footprint is where it is on the horizon
  const p = position(ISS, from)!, edge = { lat: p.lat - footprintKm(p.altKm) / 111.2, lon: p.lon };
  near(look(ISS, from, edge)!.el, 0, 0.3, 'height at the edge');
  near(dopplerHz(436_795, -6.5), 9470, 1, 'coming closer sounds higher');
  near(dopplerHz(145_800, 6.5), -3161, 1, 'going away sounds lower');
});

test('odd places and times', () => {
  for (const here of [{ lat: 90, lon: 0 }, { lat: -90, lon: 77 }, { lat: 0, lon: 180 }, { lat: 0, lon: -180 }, { lat: 45, lon: 540 }]) {
    for (const p of passes([ISS, SO50, RS44, QO100], here, from, from + DAY, 0)) {
      assert.ok(p.aos <= p.tca && p.tca <= p.los, 'rise, top, set');
      for (const v of [p.maxEl, p.aosAz, p.tcaAz, p.losAz]) assert.ok(Number.isFinite(v));
      for (const az of [p.aosAz, p.tcaAz, p.losAz]) assert.ok(az >= 0 && az < 360);
    }
  }
  const count = (lon: number) => passes([ISS, SO50, RS44], { lat: 20, lon }, from, from + DAY, 0).map((p) => p.aos);
  assert.deepEqual(count(180), count(-180), 'the date line is one place');
  assert.deepEqual(passes([], kansas, from, from + DAY, 0), []);
  assert.deepEqual(passes([ISS], kansas, from + DAY, from, 0), []);
  assert.deepEqual(passes([ISS], kansas, NaN, from, 0), []);
  assert.deepEqual(passes([ISS], kansas, from, Infinity, 0), []);
  assert.equal(position(ISS, NaN), null);
});
