import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k),
};
const { cleanSettings, loadStation, saveStation, useApp, DEFAULTS } = await import('./store.ts');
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

test('themes: known ones are kept, the two of earlier versions among them, anything else falls back', () => {
  for (const id of ['night', 'day', 'sun', 'stone', 'neon', 'red', 'outdoor']) assert.equal(cleanSettings({ theme: id }).theme, id);
  for (const odd of ['disco', '', null, 3, { id: 'neon' }]) assert.equal(cleanSettings({ theme: odd }).theme, DEFAULTS.theme);
});

test('the log: how far back, in front or not, and hidden like a panel without a place of its own', () => {
  const s = cleanSettings({ logFront: true, logDays: 365, hidden: ['log', 'moon', 'map'] });
  assert.deepEqual([s.logFront, s.logDays, [...s.hidden].sort()], [true, 365, ['log', 'moon']]);
  assert.ok(!(s.order as string[]).includes('log'));
  const odd = cleanSettings({ logFront: 'yes', logDays: 12, order: ['log', 'moon'] });
  assert.deepEqual([odd.logFront, odd.logDays, (odd.order as string[]).includes('log')], [false, DEFAULTS.logDays, false]);
});

test('the banner: none until asked for, and nothing strange in it', () => {
  assert.equal(cleanSettings({}).banner.scene, 'off');
  const mine = { scene: 'stone', words: 'W1AW', line: 'Newington, Connecticut', size: 3, own: 'left', focus: 0.2 };
  assert.deepEqual(cleanSettings({ banner: mine }).banner, mine);
  assert.deepEqual(cleanSettings({ banner: { scene: 'casino', words: 7, line: 'x'.repeat(500), size: 9, own: 'top', focus: 4 } }).banner, { ...DEFAULTS.banner, line: 'x'.repeat(80) });
  assert.equal(cleanSettings({ banner: { words: 'W1\u0000AW\n' } }).banner.words, 'W1 AW ');
  for (const odd of [null, 'stone', 5, []]) assert.deepEqual(cleanSettings({ banner: odd }).banner, DEFAULTS.banner);
});

test('the key to the logbook and the picture are kept apart from the settings, and go when told to', () => {
  kept.clear();
  const app = useApp.getState();
  app.setQrzKey('TEST-0000-0000-0001'); assert.equal(app.setPicture('data:image/webp;base64,AAAA'), true); app.set({ units: 'metric' });
  assert.deepEqual([kept.get('hamhq_qrz_key'), kept.get('hamhq_banner_picture'), useApp.getState().qrzKey], ['TEST-0000-0000-0001', 'data:image/webp;base64,AAAA', 'TEST-0000-0000-0001']);
  assert.ok(!/TEST-0000|data:image/.test(kept.get('hamhq_settings')!));
  app.setQrzKey(''); app.setPicture(null);
  assert.deepEqual([...kept.keys()], ['hamhq_settings']);
});

test('a picture the browser has no room for still shows, and the answer says it was not kept', () => {
  const store = globalThis.localStorage, put = store.setItem;
  store.setItem = () => { throw new Error('QuotaExceededError'); };
  try { assert.equal(useApp.getState().setPicture('data:image/webp;base64,BBBB'), false); assert.equal(useApp.getState().picture, 'data:image/webp;base64,BBBB'); }
  finally { store.setItem = put; useApp.getState().setPicture(null); }
});
