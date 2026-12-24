import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Contact } from '../data/types.ts';
import { bandName, bandsIn, byBand, find, join, places, stretches, tally } from './log.ts';
import { date } from './format.ts';

const NOW = Date.UTC(2026, 11, 23, 23, 30);
const contact = (id: number, more: Partial<Contact> = {}): Contact => ({
  id: String(id), call: 'DL1ABC', t: NOW - id * 60_000, band: '20m', khz: 14270, mode: 'SSB', group: 'voice', sent: '59', rcvd: '57',
  name: 'José', qth: 'Berlin', entity: 'Germany', lat: 52.52, lon: 13.41, exact: true, confirmed: false, ...more,
});

test('the time to ask for ends tomorrow, leaves no day out and names none twice', () => {
  assert.deepEqual(stretches(NOW, 90), [{ from: '2026-09-24', to: '2026-12-24' }]);
  const ten = stretches(NOW, 3650), day = 86_400_000;
  assert.equal(ten[0].to, '2026-12-24');
  assert.equal(ten.at(-1)!.from, new Date(NOW - 3650 * day).toISOString().slice(0, 10));
  for (const [i, s] of ten.entries()) {
    assert.ok(s.from <= s.to, JSON.stringify(s));
    assert.ok(Date.parse(s.to) - Date.parse(s.from) <= 365 * day);
    if (i) assert.equal(Date.parse(ten[i - 1].from) - Date.parse(s.to), day);
  }
});

test('pages come together newest first, each contact once, a corrected one in its new form', () => {
  const had = join([], [contact(3), contact(1)]);
  assert.deepEqual(had.map((c) => c.id), ['1', '3']);
  const more = join(had, [contact(2), contact(3, { name: 'Ana' })]);
  assert.deepEqual(more.map((c) => `${c.id} ${c.name}`), ['1 José', '2 José', '3 Ana']);
  assert.equal(join(more, [contact(2)]), more, 'nothing new is the same list, so nothing is drawn again');
  assert.deepEqual(join([], [contact(9, { t: NOW }), contact(10, { t: NOW })]).map((c) => c.id), ['10', '9']);
});

test('counts what a log is measured by', () => {
  const list = [contact(1), contact(2, { band: '40m', confirmed: true }), contact(3, { call: 'JA1ABC', entity: 'Japan', band: null }), contact(4, { call: 'QQ1Q', entity: null })];
  assert.deepEqual(tally(list), { contacts: 4, stations: 3, countries: 2, bands: 2, confirmed: 1 });
});

test('finds by parts of a call, a name without its accent, a country, a band', () => {
  const list = [contact(1), contact(2, { call: 'JA1XYZ', name: 'Ken', entity: 'Japan', band: '40m', mode: 'FT8' }), contact(3, { name: null, qth: null, mode: null })];
  const ids = (typed: string) => find(list, typed).map((c) => c.id).join();
  assert.equal(ids('jose'), '1'); assert.equal(ids(' JAPAN  ft8 '), '2'); assert.equal(ids('dl1'), '1,3'); assert.equal(ids('germany 40m'), ''); assert.equal(find(list, ' '), list);
});

test('the map gets one mark for each place and kind of mode, the newest on top', () => {
  const list = [contact(1), contact(2), contact(3, { group: 'cw' }), contact(4, { lat: null, lon: null }), contact(5, { lat: 35.7, lon: 139.7 })];
  assert.deepEqual(places(list).map((p) => p.c.id), ['5', '3', '1']);
  assert.deepEqual(places(list, 2).map((p) => p.c.id), ['3', '1'], 'when there are too many, the oldest are left out');
});

test('the bands to choose from are those in the log, longest wave first', () => {
  const list = ['70cm', '20m', '1.25m', '160m', '20m', null, '6mm', '2m', '2m'].map((band, i) => contact(i, { band }));
  assert.deepEqual(bandsIn(list), ['160m', '20m', '2m', '1.25m', '70cm', '6mm']);
  assert.deepEqual(bandsIn(list, 2), ['20m', '2m'], 'with too many, the ones used most');
});

test('counts contacts by band and kind of mode', () => {
  const list = [contact(1, { band: '40m', group: 'cw' }), contact(2), contact(3, { group: 'digital' }), contact(4), contact(5, { band: null }), contact(6, { group: null })];
  assert.deepEqual(byBand(list), [{ band: '40m', all: 1, groups: [['cw', 1]] }, { band: '20m', all: 4, groups: [['voice', 2], ['digital', 1], [null, 1]] }]);
});

test('bands and days as people write them', () => {
  assert.deepEqual([bandName('20m'), bandName('70cm'), bandName('1.25m'), bandName(null)], ['20 m', '70 cm', '1.25 m', '']);
  assert.equal(date(Date.UTC(2026, 0, 5), 'utc', NOW), '5 Jan');
  assert.equal(date(Date.UTC(2025, 11, 31, 23, 59), 'utc', NOW), '31 Dec 2025');
});
