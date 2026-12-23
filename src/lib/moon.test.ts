import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emeLossDb, moonAt, moonEvents, moonPhases, moonWindows } from './moon.ts';
import { DAY, HORIZON, HOUR } from './sun.ts';

const MIN = HOUR / 60;
const at = (iso: string): number => Date.parse(iso);
const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);
const kansas = { lat: 39.1, lon: -96.6 }, tromso = { lat: 69.65, lon: 18.96 };

test('position, distance and light agree with the JPL ephemeris', () => {
  // From Skyfield with DE421, seen from the place, no refraction; directions checked with PyEphem
  const reference: [string, number, number, number, number, number, number, number, number][] = [
    // time, lat, lon, az, el, declination, km, lit, degrees from the sun
    ['2026-12-24T01:28Z', 39.1, -96.6, 76.45, 27.36, 27.31, 356738, 0.999, 176.49],
    ['2026-12-22T18:00Z', 39.1, -96.6, 14.13, -23.42, 27.01, 359219, 0.972, 161.02],
    ['2027-03-08T10:00Z', 51.5, -0.1, 142.45, 28.63, -2.58, 394273, 0.000, 1.62],
    ['2027-06-15T22:00Z', -33.9, 151.2, 201.50, -31.40, -22.38, 393156, 0.906, 143.78],
    ['2028-02-29T00:00Z', 78.2, 15.6, 338.93, 0.16, 12.07, 400571, 0.113, 38.78],
    ['2031-10-05T12:00Z', 0, -180, 65.67, 32.71, 20.10, 395636, 0.771, 121.88],
    ['2027-01-03T03:00Z', 90, 0, 100.49, -23.80, -22.97, 400248, 0.191, 51.56],
    ['2027-01-20T03:00Z', -90, 0, 281.24, -28.55, 27.66, 360287, 0.915, 145.89],
    ['2035-07-01T06:30Z', -54.8, -68.3, 85.21, -10.86, 10.82, 368473, 0.238, 57.42],
  ];
  for (const [iso, lat, lon, az, el, dec, km, lit, sep] of reference) {
    const m = moonAt(at(iso), { lat, lon });
    near(m.az, az, 0.05, `${iso} az`); near(m.el, el, 0.05, `${iso} el`); near(m.dec, dec, 0.04, `${iso} dec`);
    near(m.distKm, km, 100, `${iso} km`); near(m.lit, lit, 0.002, `${iso} lit`); near(m.sunSep, sep, 0.05, `${iso} sun`);
  }
});

test('it covers the sun at Luxor in the total eclipse of 2 August 2027', () => {
  const m = moonAt(at('2027-08-02T10:07Z'), { lat: 25.7, lon: 32.6 });
  assert.ok(m.sunSep < 0.05, `${m.sunSep} degrees from the sun`);
  assert.equal(m.name, 'new');
});

test('phases fall within three minutes of the almanac', () => {
  const almanac: [string, string][] = [
    ['first quarter', '2026-12-17T05:43Z'], ['full', '2026-12-24T01:28Z'], ['last quarter', '2026-12-30T18:59Z'],
    ['new', '2027-01-07T20:24Z'], ['first quarter', '2027-01-15T20:35Z'], ['full', '2027-01-22T12:17Z'],
    ['last quarter', '2027-01-29T10:55Z'], ['new', '2027-02-06T15:56Z'], ['first quarter', '2027-02-14T07:58Z'],
  ];
  const got = moonPhases(at('2026-12-15T00:00Z'), at('2027-02-15T00:00Z'));
  assert.deepEqual(got.map((p) => p.kind), almanac.map(([kind]) => kind));
  got.forEach((p, i) => near(p.t, at(almanac[i][1]), 3 * MIN, almanac[i][0]));
  // Far from today too
  near(moonPhases(at('2033-01-29T00:00Z'), at('2033-02-02T00:00Z'))[0].t, at('2033-01-30T22:00Z'), 3 * MIN, 'new moon of 2033');
});

test('the name goes with the phase', () => {
  const names = new Map<string, number[]>();
  const start = moonPhases(at('2027-01-01T00:00Z'), at('2027-02-01T00:00Z')).find((p) => p.kind === 'new')!.t;
  let order = '';
  for (let t = start; t < start + 29.5 * DAY; t += HOUR) {
    const m = moonAt(t, kansas);
    names.set(m.name, [...(names.get(m.name) ?? []), m.lit]);
    if (!order.endsWith(m.name)) order += `, ${m.name}`;
  }
  assert.equal(order, ', new, waxing crescent, first quarter, waxing gibbous, full, waning gibbous, last quarter, waning crescent, new');
  const between = (name: string, lo: number, hi: number) =>
    assert.ok(names.get(name)!.every((lit) => lit >= lo && lit <= hi), `${name} is lit ${Math.min(...names.get(name)!)} to ${Math.max(...names.get(name)!)}`);
  between('new', 0, 0.01); between('waxing crescent', 0, 0.46); between('first quarter', 0.44, 0.56);
  between('waxing gibbous', 0.54, 1); between('full', 0.99, 1); between('waning crescent', 0, 0.46);
  assert.ok(names.get('full')!.length >= 20 && names.get('full')!.length <= 32, 'full for about a day');
  near(Math.abs(moonAt(start, kansas).phase - 0.5), 0.5, 1e-3, 'phase at new moon, 0 or just under 1');
  near(moonAt(start + 14.77 * DAY, kansas).phase, 0.5, 0.05, 'half a cycle later');
});

test('rise, set and highest point in Kansas', () => {
  const events = moonEvents(at('2026-12-22T00:00Z'), at('2026-12-25T00:00Z'), kansas);
  const almanac: [string, string][] = [
    ['highest', '2026-12-22T04:26Z'], ['set', '2026-12-22T12:21:19Z'], ['rise', '2026-12-22T21:33:04Z'],
    ['highest', '2026-12-23T05:32Z'], ['set', '2026-12-23T13:33:14Z'], ['rise', '2026-12-23T22:39:51Z'],
    ['highest', '2026-12-24T06:40Z'], ['set', '2026-12-24T14:34:59Z'], ['rise', '2026-12-24T23:56:23Z'],
  ];
  assert.deepEqual(events.map((e) => e.kind), almanac.map(([kind]) => kind));
  // The almanac's highest point is on the meridian; the true one can be some minutes off
  events.forEach((e, i) => near(e.t, at(almanac[i][1]), e.kind === 'highest' ? 5 * MIN : 20_000, `${almanac[i]}`));
  near(events[3].el, 78.23, 0.05, 'height at the highest point');
  for (const e of events) near(e.el, moonAt(e.t, kansas).el, 1e-9, 'el');
  for (const e of events) if (e.kind !== 'highest') near(e.el, HORIZON, 0.001, e.kind);
});

test('beyond the polar circle it can stay down or up for days', () => {
  const month = moonEvents(at('2027-01-01T00:00Z'), at('2027-01-31T00:00Z'), tromso);
  const during = (a: string, b: string) => month.filter((e) => e.t > at(a) && e.t < at(b)).map((e) => e.kind);
  assert.deepEqual(during('2027-01-02T08:00Z', '2027-01-09T11:00Z'), [], 'stays down');
  assert.deepEqual([...new Set(during('2027-01-16T08:00Z', '2027-01-23T09:00Z'))], ['highest'], 'stays up');
  // 2 January: up for less than two hours, and not even clear of the horizon without refraction
  const short = month.filter((e) => e.t > at('2027-01-02T00:00Z') && e.t < at('2027-01-03T00:00Z'));
  assert.deepEqual(short.map((e) => e.kind), ['rise', 'highest', 'set']);
  near(short[0].t, at('2027-01-02T05:18:04Z'), 2 * MIN, 'rise'); near(short[2].t, at('2027-01-02T07:10:04Z'), 2 * MIN, 'set');
  near(short[1].el, -0.32, 0.06, 'highest');
});

test('events alternate and match what the moon does', () => {
  for (const here of [kansas, tromso, { lat: 0, lon: 180 }, { lat: -77.8, lon: 166.7 }, { lat: 89.9, lon: 10 }, { lat: 90, lon: 0 }, { lat: -90, lon: 0 }]) {
    const from = at('2027-05-01T00:00Z'), to = from + 40 * DAY;
    const events = moonEvents(from, to, here);
    let up = moonAt(from, here).el >= HORIZON, i = 0;
    for (let t = from; t <= to; t += 10 * MIN) {
      for (; i < events.length && events[i].t <= t; i++) {
        if (events[i].kind === 'highest') assert.ok(up, 'highest while up');
        else { assert.equal(events[i].kind, up ? 'set' : 'rise', `${here.lat}`); up = !up; }
      }
      const el = moonAt(t, here).el;
      if (Math.abs(el - HORIZON) > 0.001) assert.equal(el > HORIZON, up, `${here.lat} at ${new Date(t).toISOString()}`);
    }
    assert.equal(i, events.length);
  }
});

test('path loss: none at the closest, 2.3 dB at the farthest', () => {
  assert.equal(emeLossDb(356_400), 0);
  assert.equal(emeLossDb(356_000), 0);
  near(emeLossDb(406_700), 2.29, 0.01, 'apogee');
  near(emeLossDb(384_400), 1.31, 0.01, 'average');
  assert.equal(emeLossDb(NaN), 0);
});

test('moon-bounce windows: both stations have the moon high enough, exactly then', () => {
  const pairs = [
    [kansas, { lat: 51.5, lon: 0 }, 10], [kansas, { lat: -33.9, lon: 151.2 }, 0], [kansas, { lat: 35.7, lon: 139.7 }, 15],
    [tromso, { lat: 64, lon: -21 }, 5], [kansas, kansas, 0], [{ lat: 90, lon: 0 }, kansas, 0], [{ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }, 45],
  ] as const;
  const from = at('2026-12-20T00:00Z'), to = from + 10 * DAY;
  for (const [a, b, minEl] of pairs) {
    const windows = moonWindows(from, to, a, b, minEl);
    const both = (t: number) => Math.min(moonAt(t, a).el, moonAt(t, b).el);
    let last = -Infinity;
    for (const w of windows) {
      assert.ok(w.start > last && w.end > w.start, 'in order, apart'); last = w.end;
      if (w.start > from) near(both(w.start), minEl, 0.01, 'start');
      if (w.end < to) near(both(w.end), minEl, 0.01, 'end');
    }
    for (let t = from; t <= to; t += 7 * MIN) {
      const el = both(t);
      if (Math.abs(el - minEl) > 0.01) assert.equal(windows.some((w) => t >= w.start && t <= w.end), el > minEl, new Date(t).toISOString());
    }
  }
  // Opposite sides of the world never share it
  assert.deepEqual(moonWindows(from, to, { lat: 0, lon: 0 }, { lat: 0, lon: 180 }, 5), []);
});

test('a window much shorter than the search step is found', () => {
  // Raise the bar to just below the best both can have at once
  const from = at('2026-12-23T00:00Z'), to = from + DAY, b = { lat: 51.5, lon: 0 };
  let best = -90;
  for (let t = from; t < to; t += 10_000) best = Math.max(best, Math.min(moonAt(t, kansas).el, moonAt(t, b).el));
  const [w, ...more] = moonWindows(from, to, kansas, b, best - 0.05);
  assert.equal(more.length, 0);
  assert.ok(w.end - w.start > 5_000 && w.end - w.start < 5 * MIN, `${(w.end - w.start) / 1000} s`);
});

test('odd input gives empty answers, never NaN', () => {
  const now = at('2026-12-22T00:00Z');
  assert.deepEqual(moonEvents(now, now - DAY, kansas), []);
  assert.deepEqual(moonPhases(now, now - DAY), []);
  assert.deepEqual(moonWindows(now, now - DAY, kansas, tromso, 0), []);
  assert.deepEqual(moonEvents(NaN, now, kansas), []);
  assert.deepEqual(moonPhases(now, Infinity), []);
  for (const lat of [90, 89.9999, 0, -90]) for (const lon of [180, -180, 0, 540]) {
    for (const v of Object.values(moonAt(now, { lat, lon }))) assert.ok(typeof v === 'string' || Number.isFinite(v));
  }
});
