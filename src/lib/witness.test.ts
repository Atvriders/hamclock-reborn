import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BandId, Reception, ReceptionPath, RegionId } from '../data/types.ts';
import { region } from './geo.ts';
import { bandStates, openness, type Forecast } from './prop.ts';
import { DAY, HOUR } from './sun.ts';
import { withReports } from './witness.ts';

const NOW = Date.UTC(2026, 11, 23, 16, 30), HERE = { lat: 39, lon: -97 }, EUROPE = region('euw').anchor;
/** The same ionosphere everywhere and always: open from 4 to 16 MHz, on the edge up to 21.6 */
const plain: Forecast = { from: NOW, to: NOW + DAY, mufAt: () => 16, path: () => ({ km: 7500, bearing: 40, muf: 16, luf: 4 }) };

type Row = [BandId, RegionId, pairs: number, snr: number];
const paths = (rows: Row[]): ReceptionPath[] =>
  rows.map(([band, r, pairs, snr]) => ({ band, region: r, pairs, snr, ...region(r).anchor, km: 7500, reports: pairs, dir: 'both' }));
/** `hours`: hour of the UTC day -> what was heard then, yesterday */
const reports = (now: Row[], hours: Record<number, Row[]> = {}): Reception => ({
  ...HERE, radiusKm: 500, minutes: 30, paths: paths(now),
  past: Object.entries(hours).flatMap(([h, rows]) => rows.map(([band, r, pairs, snr]) => {
    const t = Date.UTC(2026, 11, 23, +h); // the last time it was that hour, as a whole hour
    return { t: t + HOUR > NOW ? t - DAY : t, band, region: r, pairs, snr };
  })),
});
const states = (r: Reception, t = NOW) => bandStates(withReports(plain, r, NOW, HERE).path(HERE, EUROPE, t));
const word = (id: BandId, r: Reception, t = NOW) => openness(id, withReports(plain, r, NOW, HERE).path(HERE, EUROPE, t));
/** Everybody's own neighbourhood: shows that a band was in use */
const BUSY: Row[] = [['40m', 'nac', 40, 10], ['20m', 'nac', 40, 10], ['15m', 'nac', 40, 10], ['12m', 'nac', 40, 10], ['30m', 'euw', 30, 5]];

test('without reports every band keeps the word of the forecast', () => {
  const before = bandStates(plain.path(HERE, EUROPE, NOW));
  assert.deepEqual([before['15m'], before['12m'], before['40m']], ['maybe', 'closed', 'open']);
  assert.deepEqual(states(reports([])), before);
});

test('a band heard now is open, whatever the forecast says, and for a while only', () => {
  const r = reports([['12m', 'euw', 8, 6], ...BUSY]);
  assert.deepEqual([0, 1, 8].map((h) => word('12m', r, NOW + h * HOUR)), ['open', 'open', 'closed']);
});

test('a band that got through at this hour yesterday should do so again', () => {
  const r = reports([], { 14: [['15m', 'euw', 9, 3], ...BUSY], 15: [['15m', 'euw', 9, 3], ...BUSY] });
  const at = (h: number, min = 0) => word('15m', r, Date.UTC(2026, 11, 24, h, min));
  assert.deepEqual([at(14, 30), at(15), at(15, 30)], ['open', 'open', 'open']);
  assert.equal(at(20), 'maybe', 'an hour nobody told us about');
});

test('silence closes a band only if there was somebody to break it', () => {
  assert.equal(word('20m', reports(BUSY)), 'closed', 'busy band, busy region, and not a word');
  assert.equal(word('20m', reports(BUSY.filter(([, r]) => r !== 'euw'))), 'open', 'nobody over there');
  assert.equal(word('20m', reports(BUSY.filter(([b]) => b !== '20m'))), 'open', 'nobody on that band');
  assert.equal(word('20m', reports([], { 15: BUSY, 16: BUSY })), 'maybe', 'silent yesterday, unknown today: some hope is left');
});

test('between two hours one slides into the other', () => {
  const r = reports([], { 13: [['12m', 'euw', 20, 9], ...BUSY], 14: BUSY });
  const push = (min: number) => withReports(plain, r, NOW, HERE).path(HERE, EUROPE, Date.UTC(2026, 11, 24, 13, 30 + min)).seen!('12m')!.push;
  const all = [0, 15, 30, 45, 60].map(push);
  assert.ok(all.every((v, i) => !i || v < all[i - 1]), String(all));
  assert.ok(Math.abs(all[2] - (all[0] + all[4]) / 2) < 1e-9);
});

test('the best band is the one with the best signals', () => {
  const heard: Row[] = [['40m', 'euw', 12, -20], ['20m', 'euw', 12, 14], ['15m', 'euw', 12, -2]];
  assert.equal(Object.entries(states(reports(heard))).find(([, s]) => s === 'best')![0], '20m');
  const other: Row[] = [['40m', 'euw', 12, -20], ['20m', 'euw', 12, -9], ['15m', 'euw', 12, 9]];
  assert.equal(Object.entries(states(reports(other))).find(([, s]) => s === 'best')![0], '15m');
});

test('reports say nothing about the long way round, about other places, or about paths elsewhere', () => {
  const f = withReports(plain, reports([['12m', 'euw', 30, 20], ...BUSY]), NOW, HERE);
  assert.equal(f.path(HERE, EUROPE, NOW, true).seen, undefined);
  assert.equal(f.path(region('jas').anchor, EUROPE, NOW).seen, undefined);
  assert.equal(openness('12m', f.path(HERE, region('jas').anchor, NOW)), 'closed');
});

test('an hour that is there twice counts once, the newer one', () => {
  const r = reports([], { 14: [['12m', 'euw', 20, 9], ...BUSY] });
  r.past.push(...r.past.map((p) => ({ ...p, t: p.t - DAY, pairs: 1 })));
  assert.equal(word('12m', r, Date.UTC(2026, 11, 24, 14, 30)), 'open');
});
