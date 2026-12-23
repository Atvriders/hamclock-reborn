import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Reception, ReceptionPath } from '../data/types.ts';
import { gradeOf, heardAt, heardNow, regionActivity } from './reception.ts';
import { DAY } from './sun.ts';

const now = Date.UTC(2026, 11, 22, 18, 40);
const hour = (n: number): number => Date.UTC(2026, 11, 22, n); // n below 0 is yesterday

const path = (p: Partial<ReceptionPath>): ReceptionPath =>
  ({ band: '20m', region: 'euw', lat: 52.5, lon: 5, km: 7300, reports: 10, pairs: 1, snr: 0, dir: 'out', ...p });
const reception = (r: Partial<Reception>): Reception =>
  ({ lat: 39.1, lon: -96.6, radiusKm: 500, minutes: 30, paths: [], past: [], ...r });

test('grades by signal: voice from 5 dB, CW from -12 dB', () => {
  assert.deepEqual([30, 5, 4.9, 0, -12, -12.1, -28].map(gradeOf), ['voice', 'voice', 'cw', 'cw', 'cw', 'digital', 'digital']);
});

test('one line per band and region: pairs added up, strongest square in front', () => {
  const r = reception({ paths: [
    path({ pairs: 3, snr: -15, lat: 47.5, lon: 15 }),
    path({ pairs: 2, snr: 6, lat: 52.5, lon: 5 }),
    path({ pairs: 4, snr: -3, lat: 42.5, lon: -5 }),
    path({ band: '40m', pairs: 20, snr: -20, dir: 'in' }),
    path({ region: 'jas', pairs: 9, snr: -1, lat: 37.5, lon: 135, dir: 'both' }),
  ] });
  const before = JSON.stringify(r);
  assert.deepEqual(heardNow(r), [
    { band: '40m', region: 'euw', pairs: 20, snr: -20, grade: 'digital', dir: 'in', to: { lat: 52.5, lon: 5 } },
    { band: '20m', region: 'euw', pairs: 9, snr: 6, grade: 'voice', dir: 'out', to: { lat: 52.5, lon: 5 } },
    { band: '20m', region: 'jas', pairs: 9, snr: -1, grade: 'cw', dir: 'both', to: { lat: 37.5, lon: 135 } },
  ], 'most heard first, the stronger one when equal');
  assert.equal(JSON.stringify(r), before, 'the server\'s answer must stay as it was');
});

test('heard one way in one square and the other way in the next makes both ways', () => {
  const dir = (...d: ReceptionPath['dir'][]) => heardNow(reception({ paths: d.map((x) => path({ dir: x })) }))[0].dir;
  assert.deepEqual([dir('in', 'in'), dir('out', 'in'), dir('in', 'out', 'out'), dir('both', 'in')], ['in', 'both', 'both', 'both']);
});

test('the same hour of the day comes from the last 24 hours', () => {
  // 24 whole hours, the newest from 17:00 to 18:00; the pairs tell the hours apart
  const r = reception({ past: Array.from({ length: 24 }, (_, k) => ({ t: hour(17 - k), band: '20m' as const, region: 'euw' as const, pairs: 100 + k, snr: 7 })) });
  const pairs = (t: number) => heardAt(r, t).map((h) => h.pairs);
  assert.deepEqual(pairs(hour(17)), [100], 'the hour that has just ended');
  assert.deepEqual(pairs(now), [123], 'this hour is still running, so yesterday\'s counts');
  assert.deepEqual(pairs(hour(21) + 59 * 60_000), [120], 'tonight');
  assert.deepEqual(pairs(now + DAY), [123], 'a day ahead');
  assert.deepEqual(pairs(hour(26)), [115], 'tomorrow at 02:00');
  assert.deepEqual(heardAt(r, hour(21)), [{ band: '20m', region: 'euw', pairs: 120, snr: 7, grade: 'voice', dir: 'both', to: null }]);
});

test('an hour that is held twice counts once, the later one', () => {
  const past = [[-6, 3], [18, 8]].map(([h, pairs]) => ({ t: hour(h), band: '20m' as const, region: 'jas' as const, pairs, snr: 0 }));
  for (const order of [past, [...past].reverse()]) assert.deepEqual(heardAt(reception({ past: order }), now).map((h) => h.pairs), [8]);
});

test('how busy each region is, all bands together', () => {
  const r = reception({ paths: [path({ pairs: 3 }), path({ band: '40m', pairs: 4 }), path({ region: 'jas', pairs: 2 })] });
  assert.deepEqual([...regionActivity(r)], [['euw', 7], ['jas', 2]]);
});

test('nothing received yet, or nothing heard', () => {
  for (const r of [null, reception({})]) {
    assert.deepEqual(heardNow(r), []);
    assert.deepEqual(heardAt(r, now), []);
    assert.equal(regionActivity(r).size, 0);
  }
  assert.deepEqual(heardAt(reception({ past: [{ t: hour(5), band: '20m', region: 'euw', pairs: 1, snr: 0 }] }), hour(6)), [], 'no reports at that hour');
});
