import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Spot } from '../data/types.ts';
import { farContact } from './vhf.ts';

const NOW = Date.UTC(2026, 5, 21, 15), MIN = 60_000, london = { lat: 51.5, lon: -0.1 };
let n = 0;
const spot = (over: Partial<Spot>): Spot => ({
  id: `s${++n}`, kind: 'dx', t: NOW - 5 * MIN, call: 'IT9XYZ', khz: 50_313, band: '6m', mode: 'FT8', modeGuessed: false, entity: 'Italy', dxcc: 248, rank: null, region: 'euw',
  lat: 37.5, lon: 14, exact: true, by: 'G4ABC', byLat: 51.2, byLon: -0.5, spotters: 1, ref: null, refName: null, comment: '', ...over,
} as Spot);

test('the farthest contact with one end near here, whichever end that is', () => {
  const near = spot({ call: 'EA3XYZ', lat: 41.4, lon: 2.2 }), far = spot({ call: 'G4DEF', lat: 51.9, lon: 0.2, by: '4X1AB', byLat: 32, byLon: 34.9 });
  const c = farContact('6m', [near, far], london, NOW)!;
  assert.deepEqual([c.spot.call, c.count, Math.round(c.far.lat)], ['G4DEF', 2, 32]);
  assert.ok(c.km > 3400 && c.km < 3700, String(c.km));
});

test('not an opening: old, next door, elsewhere, off the moon, off a meteor, or an unwanted mode', () => {
  const no = [{ t: NOW - 21 * MIN }, { lat: 50.1, lon: -5 }, { byLat: 40, byLon: 20 }, { comment: 'via EME tnx' }, { mode: 'MSK144' }, { band: '2m' as const }, { byLat: null }];
  assert.equal(farContact('6m', no.map(spot), london, NOW), null);
  assert.equal(farContact('6m', [spot({})], london, NOW, (s) => s.mode !== 'FT8'), null);
  assert.equal(farContact('6m', null, london, NOW), null);
});

test('one spot alone from beyond two hops is taken for a slip, two are an opening', () => {
  const far = { call: 'G0OVK', lat: 52.8, lon: -1.5, by: 'KR4AAA', byLat: 34.5, byLon: -81.9 }, spain = spot({ call: 'EA3XYZ', lat: 41.4, lon: 2.2 });
  assert.equal(farContact('6m', [spot(far)], london, NOW), null);
  assert.equal(farContact('6m', [spot(far), spain], london, NOW)!.spot.call, 'EA3XYZ');
  assert.equal(farContact('6m', [spot({ ...far, spotters: 2 })], london, NOW)!.count, 1);
  assert.equal(farContact('6m', [spot(far), spot({ ...far, call: 'G3AAA', by: 'W4AAA' })], london, NOW)!.count, 2);
});

test('a place known only by its country needs more distance, and 2 m has an end', () => {
  const lyon = { call: 'F5AAA', lat: 45.7, lon: 4.8, comment: '' };
  assert.ok(farContact('6m', [spot(lyon)], london, NOW));
  assert.equal(farContact('6m', [spot({ ...lyon, exact: false })], london, NOW), null);
  assert.equal(farContact('2m', [spot({ band: '2m', spotters: 5, call: 'W1AAA', lat: 41, lon: -73 })], london, NOW), null);
});
