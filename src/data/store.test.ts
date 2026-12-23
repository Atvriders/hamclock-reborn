import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k),
};
const { cleanSettings, loadStation, saveStation, DEFAULTS } = await import('./store.ts');
const given = (o: Record<string, string>) => { kept.clear(); for (const k in o) kept.set(k, o[k]); return loadStation(); };

const W1AW = { call: 'W1AW', grid: 'FN31pr', lat: 41.71, lon: -72.73 };

test('a station saved under the old name of this site is still known', () => {
  assert.deepEqual(given({ hamclock_callsign: 'w1aw', hamclock_grid: 'FN31pr', hamclock_lat: '41.71', hamclock_lng: '-72.73' }), W1AW);
});

test('what was saved under the new name counts, and the old one is cleared away', () => {
  const old = { hamclock_callsign: 'VP8LP', hamclock_grid: 'GD18', hamclock_lat: '-51.7', hamclock_lng: '-57.9' };
  assert.equal(given({ ...old, hamhq_callsign: 'W1AW', hamhq_grid: 'FN31pr', hamhq_lat: '41.71', hamhq_lng: '-72.73' })!.call, 'W1AW');
  given(old); saveStation(W1AW);
  assert.deepEqual([...kept.keys()].sort(), ['hamhq_callsign', 'hamhq_grid', 'hamhq_lat', 'hamhq_lng']);
  given(old); saveStation(null);
  assert.equal(kept.size, 0);
});

test('a grid typed by hand moves the station', () => {
  // The first version kept the old coordinates next to the new grid
  const s = given({ hamhq_callsign: 'W1AW', hamhq_grid: 'JO22', hamhq_lat: '41.71', hamhq_lng: '-72.73' })!;
  assert.ok(Math.abs(s.lat - 52.5) < 0.6 && Math.abs(s.lon - 5) < 1.1, `${s.lat} ${s.lon}`);
});

test('no station when there is nothing to go by', () => {
  assert.equal(given({}), null);
  assert.equal(given({ hamhq_callsign: 'W1AW' }), null);
  assert.equal(given({ hamhq_lat: '0', hamhq_lng: '0' }), null);
  assert.equal(given({ hamhq_lat: 'x', hamhq_lng: '500', hamhq_grid: 'ZZ99' }), null);
  assert.equal(given({ hamhq_lat: '51.5', hamhq_lng: '-0.1' })!.grid.slice(0, 4), 'IO91');
});

test('saving and forgetting', () => {
  kept.clear();
  saveStation(W1AW);
  assert.deepEqual(loadStation(), W1AW);
  saveStation(null);
  assert.equal(kept.size, 0);
});

test('strange settings are put right, and every panel keeps a place', () => {
  for (const raw of [null, 7, 'x', [], { units: 'furlongs', text: 40, order: ['map', 'nope', 'moon', 'moon'], hidden: 'all', bands: {}, watch: [1, ' vp8 ', ''] }]) {
    const s = cleanSettings(raw);
    assert.equal(s.units, DEFAULTS.units);
    assert.equal(s.text, 1);
    assert.deepEqual([...s.order].sort(), [...DEFAULTS.order].sort());
    assert.deepEqual(s.hidden, []);
  }
  assert.deepEqual(cleanSettings({ watch: [1, ' vp8 ', ''] }).watch, ['VP8']);
  assert.deepEqual(cleanSettings({ order: [...DEFAULTS.order].reverse() }).order, [...DEFAULTS.order].reverse());
});
