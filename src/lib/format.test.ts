import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, ahead, dayName, distance, fullHours, heading, mhz, span, speed, temperature, time, until, when, xrayClass } from './format.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (iso: string): number => Date.parse(iso);

// Local time follows the zone of the process, so one run can visit several.
const home = process.env.TZ;
const inZone = (zone: string, f: () => void) => { process.env.TZ = zone; f(); };
after(() => { if (home === undefined) delete process.env.TZ; else process.env.TZ = home; });

test('a moment to come is as short as is still clear', () => {
  const now = at('2026-12-22T17:10Z');
  assert.equal(ahead(at('2026-12-22T23:00Z'), 'utc', now), '23:00Z');
  assert.equal(ahead(at('2026-12-23T03:00Z'), 'utc', now), '03:00Z', 'past midnight, and still the next 03:00Z there is');
  assert.equal(ahead(at('2026-12-23T17:00Z'), 'utc', now), 'Wed 17:00Z', 'the hour alone would read as ten minutes ago');
  assert.equal(ahead(at('2026-12-26T14:00Z'), 'utc', now), 'Sat 14:00Z');
  assert.equal(ahead(at('2027-01-02T14:00Z'), 'utc', now), 'Sat 2 Jan');
  assert.equal(ahead(NaN, 'utc', now), '–');
  inZone('America/Chicago', () => assert.equal(ahead(at('2026-12-24T03:00Z'), 'local', now), 'Wed 21:00', 'the weekday of the operator, not of UTC'));
});

test('UTC is the same in every zone', () => {
  for (const zone of ['UTC', 'America/Chicago', 'Australia/Lord_Howe', 'Pacific/Kiritimati']) inZone(zone, () => {
    const now = at('2026-12-22T14:05:09Z');
    assert.equal(time(now, 'utc'), '14:05Z');
    assert.equal(time(now, 'utc', true), '14:05:09Z');
    assert.equal(time(at('2026-12-22T00:00:00Z'), 'utc'), '00:00Z');
    assert.equal(time(at('2026-12-22T23:59:59.999Z'), 'utc', true), '23:59:59Z');
    assert.equal(dayName(at('2026-12-22T00:00Z'), 'utc', now), 'today');
    assert.equal(dayName(at('2026-12-22T23:59Z'), 'utc', now), 'today');
    assert.equal(dayName(at('2026-12-23T00:00Z'), 'utc', now), 'tomorrow');
    assert.equal(dayName(at('2026-12-21T23:59Z'), 'utc', now), 'yesterday');
    assert.equal(dayName(at('2026-12-24T00:00Z'), 'utc', now), 'Thu 24 Dec');
    assert.equal(when(now, 'utc', now), '14:05Z');
    assert.equal(when(at('2026-12-23T14:05Z'), 'utc', now), 'tomorrow 14:05Z');
    assert.equal(when(at('2026-12-26T14:05Z'), 'utc', now), 'Sat 26 Dec 14:05Z');
    assert.equal(when(at('2026-12-21T01:00Z'), 'utc', now), 'yesterday 01:00Z');
  });
});

test('days run on across the end of a month and a year', () => {
  assert.equal(dayName(at('2027-01-01T00:10Z'), 'utc', at('2026-12-31T23:50Z')), 'tomorrow');
  assert.equal(dayName(at('2028-02-29T12:00Z'), 'utc', at('2028-02-28T12:00Z')), 'tomorrow');
  assert.equal(dayName(at('2027-03-01T12:00Z'), 'utc', at('2027-02-28T12:00Z')), 'tomorrow');
  assert.equal(dayName(at('2026-12-31T23:50Z'), 'utc', at('2027-01-01T00:10Z')), 'yesterday');
  assert.equal(dayName(at('2027-12-22T12:00Z'), 'utc', at('2026-12-22T12:00Z')), 'Wed 22 Dec');
});

test('local time is the time of the zone the computer is in', () => {
  const t = at('2026-12-22T14:05:09Z');
  inZone('America/Chicago', () => {
    assert.equal(time(t, 'local'), '08:05');
    assert.equal(time(t, 'local', true), '08:05:09');
    assert.equal(time(at('2026-12-22T06:00Z'), 'local'), '00:00', 'midnight is 00:00, never 24:00');
    // 9 in the evening in Kansas is already the next day in UTC
    const evening = at('2026-12-23T03:00Z');
    assert.equal(when(evening, 'local', t), '21:00');
    assert.equal(when(evening, 'utc', t), 'tomorrow 03:00Z');
  });
  inZone('Asia/Kathmandu', () => assert.equal(time(t, 'local'), '19:50'));
  inZone('Pacific/Kiritimati', () => assert.equal(when(t, 'local', at('2026-12-22T09:59Z')), 'tomorrow 04:05'));
});

test('days of 23 and 25 hours count as one day', () => inZone('America/Chicago', () => {
  // Clocks go forward at 02:00 on 14 March 2027
  assert.equal(time(at('2027-03-14T07:59Z'), 'local'), '01:59');
  assert.equal(time(at('2027-03-14T08:00Z'), 'local'), '03:00');
  const late = at('2027-03-14T05:30Z'); // Saturday 23:30
  assert.equal(when(at('2027-03-15T04:30Z'), 'local', late), 'tomorrow 23:30');
  assert.equal(when(at('2027-03-15T05:10Z'), 'local', late), 'Mon 15 Mar 00:10', 'only 23 h 40 min away, yet two dates on');
  // and back at 02:00 on 7 November
  const eve = at('2027-11-07T04:30Z'); // Saturday 23:30
  assert.equal(when(at('2027-11-08T05:50Z'), 'local', eve), 'tomorrow 23:50', '25 h 20 min away, still the next date');
  assert.equal(time(at('2027-11-07T06:30Z'), 'local'), '01:30');
  assert.equal(time(at('2027-11-07T07:30Z'), 'local'), '01:30');
}));

test('a zone that shifts by half an hour', () => inZone('Australia/Lord_Howe', () => {
  assert.equal(time(at('2027-04-03T14:59Z'), 'local'), '01:59');
  assert.equal(time(at('2027-04-03T15:00Z'), 'local'), '01:30');
  assert.equal(dayName(at('2027-04-04T13:20Z'), 'local', at('2027-04-02T13:30Z')), 'tomorrow');
}));

test('lengths of time', () => {
  assert.equal(span(25 * MIN), '25 min');
  assert.equal(span(3 * HOUR + 10 * MIN), '3 h 10 min');
  assert.equal(span(3 * HOUR), '3 h');
  assert.equal(span(59.6 * MIN), '1 h', 'never "60 min"');
  assert.equal(span(23 * HOUR + 59.7 * MIN), '24 h');
  assert.equal(span(27 * HOUR + 20 * MIN), '27 h');
  assert.equal(span(2 * DAY), '2 days');
  assert.equal(span(47.6 * HOUR), '2 days');
  assert.equal(span(6.4 * DAY), '6 days');
  assert.equal(span(0), 'under 1 min');
  assert.equal(span(-25 * MIN), '25 min');
});

test('how old and how far off', () => {
  assert.equal(ago(44_999), 'now');
  assert.equal(ago(45_000), '1 min');
  assert.equal(ago(3 * MIN), '3 min');
  assert.equal(ago(2 * HOUR + 10 * MIN), '2 h 10 min');
  assert.equal(ago(5 * DAY), '5 days');
  assert.equal(ago(-5_000), 'now', 'clocks that disagree a little');
  assert.equal(until(0), 'now');
  assert.equal(until(-HOUR), 'now');
  assert.equal(until(25 * MIN), 'in 25 min');
  assert.equal(until(3 * HOUR + 10 * MIN), 'in 3 h 10 min');
  assert.equal(until(2 * DAY), 'in 2 days');
});

test('frequencies keep three decimals and more only when needed', () => {
  const cases: [number, string][] = [
    [14195, '14.195'], [14074.5, '14.0745'], [7185, '7.185'], [144200, '144.200'], [28400, '28.400'],
    [1840, '1.840'], [3573.015, '3.573015'], [50313, '50.313'], [10000, '10.000'], [475.7, '0.4757'],
    [14100.0000001, '14.100'], [21074.1, '21.0741'], [1296100, '1296.100'],
  ];
  for (const [khz, text] of cases) assert.equal(mhz(khz), text);
});

test('measures in both systems', () => {
  assert.equal(distance(7225, 'metric'), '7,225 km');
  assert.equal(distance(7225, 'imperial'), '4,489 mi');
  assert.equal(distance(0.2, 'metric'), '0 km');
  assert.equal(distance(19999.6, 'metric'), '20,000 km');
  assert.equal(speed(35, 'metric'), '35 km/h');
  assert.equal(speed(35, 'imperial'), '22 mph');
  assert.equal(temperature(-3, 'metric'), '-3 °C');
  assert.equal(temperature(-2.8, 'imperial'), '27 °F');
  assert.equal(temperature(-0.3, 'metric'), '0 °C', 'no "-0"');
  assert.equal(temperature(-17.9, 'imperial'), '0 °F');
});

test('headings always have three figures', () => {
  assert.equal(heading(41), '041°');
  assert.equal(heading(0), '000°');
  assert.equal(heading(359.6), '000°');
  assert.equal(heading(-10), '350°');
  assert.equal(heading(725), '005°');
});

test('flare classes are cut off, not rounded, as NOAA does', () => {
  // The first three are flares from NOAA's own list with the class it gave them
  const cases: [number, string][] = [
    [3.4865104225900723e-7, 'B3.4'], [2.9691216241189977e-7, 'B2.9'], [7.866310625104234e-7, 'B7.8'],
    [9.9999e-7, 'B9.9'], [2.3e-6, 'C2.3'], [1e-4, 'X1.0'], [1e-6, 'C1.0'], [1.4e-3, 'X14.0'], [5e-9, 'A0.5'], [1e-8, 'A1.0'], [0, 'A0.0'],
  ];
  for (const [flux, cls] of cases) assert.equal(xrayClass(flux), cls);
  // Every class read back from single precision, which is what NOAA sends
  for (const [letter, base] of [['A', 1e-8], ['B', 1e-7], ['C', 1e-6], ['M', 1e-5], ['X', 1e-4]] as const) {
    for (let n = 10; n < 100; n++) assert.equal(xrayClass(Math.fround((n / 10) * base)), `${letter}${(n / 10).toFixed(1)}`);
  }
});

test('nonsense in, a dash out', () => {
  for (const bad of [NaN, Infinity, -Infinity, undefined, null] as unknown as number[]) {
    for (const text of [mhz(bad), distance(bad, 'metric'), speed(bad, 'imperial'), temperature(bad, 'metric'), heading(bad), xrayClass(bad), span(bad)]) {
      assert.equal(text, '–');
    }
  }
  assert.equal(time(NaN, 'local'), '–');
  assert.equal(when(NaN, 'utc', 0), '–');
  assert.equal(dayName(9e15, 'utc', 0), '–');
  assert.equal(ago(NaN), '–');
  assert.equal(until(NaN), '–');
  assert.equal(until(Infinity), '–');
  assert.equal(xrayClass(-1), '–');
});

test('full hours are those of the clock being read', () => {
  const from = Date.UTC(2026, 11, 23, 5, 10), to = from + 3 * 3600_000;
  assert.deepEqual(fullHours(from, to, 'utc').map((x) => x.hour), [6, 7, 8]);
  inZone('Asia/Kolkata', () => {
    const local = fullHours(from, to, 'local');
    assert.deepEqual(local.map((x) => x.hour), [11, 12, 13]);
    assert.equal(local[0].t, Date.UTC(2026, 11, 23, 5, 30));
  });
  // The night the clocks go forward has no 2 o'clock
  inZone('America/Chicago', () => assert.deepEqual(fullHours(Date.UTC(2027, 2, 14, 7), Date.UTC(2027, 2, 14, 9), 'local').map((x) => x.hour), [1, 3, 4]));
  assert.deepEqual(fullHours(to, from, 'utc'), []);
});
