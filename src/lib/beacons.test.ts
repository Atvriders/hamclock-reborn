import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEACONS, BEACON_BANDS, nextTurn, onAir } from './beacons.ts';
import { distanceKm, latLonToGrid } from './geo.ts';

// The timetable as ncdxf.org prints it: minute and second of the first
// transmission in the hour on 14.100, 18.110, 21.150, 24.930 and 28.200 MHz
const TIMETABLE = `
4U1UN  00:00 00:10 00:20 00:30 00:40
VE8AT  00:10 00:20 00:30 00:40 00:50
W6WX   00:20 00:30 00:40 00:50 01:00
KH6RS  00:30 00:40 00:50 01:00 01:10
ZL6B   00:40 00:50 01:00 01:10 01:20
VK6RBP 00:50 01:00 01:10 01:20 01:30
JA2IGY 01:00 01:10 01:20 01:30 01:40
RR9O   01:10 01:20 01:30 01:40 01:50
VR2B   01:20 01:30 01:40 01:50 02:00
4S7B   01:30 01:40 01:50 02:00 02:10
ZS6DN  01:40 01:50 02:00 02:10 02:20
5Z4B   01:50 02:00 02:10 02:20 02:30
4X6TU  02:00 02:10 02:20 02:30 02:40
OH2B   02:10 02:20 02:30 02:40 02:50
CS3B   02:20 02:30 02:40 02:50 00:00
LU4AA  02:30 02:40 02:50 00:00 00:10
OA4B   02:40 02:50 00:00 00:10 00:20
YV5B   02:50 00:00 00:10 00:20 00:30`.trim().split('\n').map((l) => l.split(/ +/));

const hour = Date.UTC(2026, 11, 22, 14);

test('the published timetable, beacon by beacon', () => {
  assert.deepEqual(BEACONS.map((b) => b.call), TIMETABLE.map(([call]) => call));
  assert.deepEqual(BEACON_BANDS.map((b) => b.khz), [14100, 18110, 21150, 24930, 28200]);
  TIMETABLE.forEach(([call, ...times], i) => times.forEach((at, band) => {
    const [m, s] = at.split(':').map(Number), start = hour + (m * 60 + s) * 1000;
    assert.equal(nextTurn(hour, i, band), start, `${call} on band ${band}`);
    for (const t of [start, start + 9_999, start + 57 * 60_000]) {
      const now = onAir(t, band);
      assert.equal(now.beacon.call, call);
      assert.equal(now.index, i);
    }
    assert.notEqual(onAir(start - 1, band).index, i);
    assert.notEqual(onAir(start + 10_000, band).index, i);
  }));
});

test('the seconds left count down from 10 to 1', () => {
  assert.equal(onAir(hour, 0).left, 10);
  assert.equal(onAir(hour + 1, 0).left, 10);
  assert.equal(onAir(hour + 1_000, 0).left, 9);
  assert.equal(onAir(hour + 9_000, 0).left, 1);
  assert.equal(onAir(hour + 9_999, 0).left, 1);
  assert.equal(onAir(hour + 10_000, 0).left, 10);
});

test('the next turn is the first start from now on, at most three minutes away', () => {
  for (let t = hour; t < hour + 400_000; t += 7_321) {
    for (let i = 0; i < BEACONS.length; i++) for (let band = 0; band < 5; band++) {
      const next = nextTurn(t, i, band);
      assert.ok(next >= t && next < t + 180_000);
      const then = onAir(next, band);
      assert.equal(then.index, i);
      assert.equal(then.left, 10);
    }
  }
  assert.equal(nextTurn(hour, 0, 0), hour, 'starting this very moment counts');
  assert.equal(nextTurn(hour + 1, 0, 0), hour + 180_000);
});

test('they stand where the locators say', () => {
  const grids = ['FN30as', 'CP38gh', 'CM97bd', 'BL10ts', 'RE78tw', 'OF87av', 'PM84jk', 'NO14kx', 'OL72bg',
    'MJ96wv', 'KG33xi', 'KI88kv', 'KM72jb', 'KP20eh', 'IM12jt', 'GF05tj', 'FH17mw', 'FK60nd'];
  assert.deepEqual(BEACONS.map((b) => latLonToGrid(b.lat, b.lon, 6)), grids);
  // The one with a street address: 4 km is the size of a locator square
  assert.ok(distanceKm(BEACONS[0], { lat: 40.7489, lon: -73.968 }) < 4);
});
