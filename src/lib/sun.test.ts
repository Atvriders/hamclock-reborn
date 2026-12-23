import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapLon } from './geo.ts';
import { DAY, GREY_HI, GREY_LO, greylineWindows, sharedNight, HOUR, isGreyline, siderealDeg, solarLongitude, subsolar, sunElevation, sunEvents } from './sun.ts';

const MIN = HOUR / 60;
const at = (iso: string): number => Date.parse(iso);
const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);

test('sunrise, sunset and twilight are within ten seconds of the almanac', () => {
  // From Skyfield with DE421: upper limb with normal refraction (-0.833 degrees), civil twilight at -6
  const almanac: [string, number, number, string, [string, string][]][] = [
    ['Kansas', 39.1, -96.6, '2026-12-22T06:00Z', [['dawn', '2026-12-22T13:12:25Z'], ['sunrise', '2026-12-22T13:42:31Z'], ['sunset', '2026-12-22T23:07:39Z'], ['dusk', '2026-12-22T23:37:46Z']]],
    ['Greenwich', 51.48, 0, '2027-06-21T00:00Z', [['dawn', '2027-06-21T02:54:59Z'], ['sunrise', '2027-06-21T03:42:41Z'], ['sunset', '2027-06-21T20:20:50Z'], ['dusk', '2027-06-21T21:08:32Z']]],
    ['Sydney', -33.87, 151.21, '2026-12-21T14:00Z', [['dawn', '2026-12-21T18:11:57Z'], ['sunrise', '2026-12-21T18:41:07Z'], ['sunset', '2026-12-22T09:05:53Z'], ['dusk', '2026-12-22T09:35:03Z']]],
    ['Quito', -0.18, -78.47, '2027-03-20T05:00Z', [['dawn', '2027-03-20T10:57:25Z'], ['sunrise', '2027-03-20T11:18:05Z'], ['sunset', '2027-03-20T23:24:35Z'], ['dusk', '2027-03-20T23:45:15Z']]],
    ['Kiritimati', 1.87, -157.4, '2027-09-23T10:00Z', [['dawn', '2027-09-23T15:57:59Z'], ['sunrise', '2027-09-23T16:18:39Z'], ['sunset', '2027-09-24T04:25:04Z'], ['dusk', '2027-09-24T04:45:44Z']]],
    // White nights: it sets after midnight and doesn't get dark
    ['Reykjavik', 64.15, -21.95, '2027-06-21T01:00Z', [['sunrise', '2027-06-21T02:55:07Z'], ['sunset', '2027-06-22T00:04:01Z']]],
    ['Tromso in the polar night', 69.65, 18.96, '2026-12-22T00:00Z', [['dawn', '2026-12-22T08:31:44Z'], ['dusk', '2026-12-22T12:53:39Z']]],
    ['Tromso in the midnight sun', 69.65, 18.96, '2027-06-21T00:00Z', []],
  ];
  for (const [place, lat, lon, from, want] of almanac) {
    const got = sunEvents(at(from), at(from) + DAY, lat, lon);
    assert.deepEqual(got.map((e) => e.kind), want.map(([kind]) => kind), place);
    got.forEach((e, i) => near(e.t / 1000, at(want[i][1]) / 1000, 10, `${place}, ${e.kind}, seconds`));
  }
});

test('the sun stands overhead where the ephemeris puts it', () => {
  const reference: [string, number, number][] = [
    ['2026-12-22T18:00Z', -23.434, -90.329], ['2027-02-11T12:00Z', -14.004, 3.549], ['2027-05-14T00:00Z', 18.522, 179.090],
    ['2027-07-26T06:30Z', 19.468, 84.138], ['2027-11-03T12:00Z', -15.076, -4.111],
  ];
  for (const [iso, lat, lon] of reference) {
    const p = subsolar(at(iso));
    near(p.lat, lat, 0.01, `${iso} latitude`); near(wrapLon(p.lon - lon), 0, 0.01, `${iso} longitude`);
    near(sunElevation(at(iso), p.lat, p.lon), 90, 1e-4, 'height there');
    near(sunElevation(at(iso), -p.lat, p.lon + 180), -90, 1e-4, 'height on the far side');
    // At a pole the sun's height is its declination, whatever the longitude
    near(sunElevation(at(iso), 90, 123), p.lat, 1e-6, 'height at the North Pole');
  }
});

test('the seasons begin when the almanac says', () => {
  // 0.02 degrees are half an hour of the sun's way round the year
  for (const [iso, deg] of [['2026-12-21T20:50Z', 270], ['2027-03-20T20:25Z', 0], ['2027-06-21T14:11Z', 90], ['2027-09-23T06:02Z', 180], ['2027-12-22T02:42Z', 270]] as const) {
    near(wrapLon(solarLongitude(at(iso)) - deg), 0, 0.02, iso);
  }
});

test('sidereal time: examples 12.a and 12.b in Meeus, Astronomical Algorithms', () => {
  near(siderealDeg(at('1987-04-10T00:00:00Z')), 197.693195, 1e-5, 'midnight');
  near(siderealDeg(at('1987-04-10T19:21:00Z')), 128.737873, 1e-5, 'evening');
});

test('greyline windows cover the greyline, no more and no less', () => {
  const places: [string, number, number][] = [
    ['Kansas', 39.1, -96.6], ['the date line', 10, 180], ['Reykjavik', 64.15, -21.95], ['Tromso', 69.65, 18.96], ['Svalbard', 78.2, 15.6], ['North Pole', 90, 0], ['South Pole', -90, 0],
  ];
  for (const [place, lat, lon] of places) for (const day of ['2026-12-22T03:17Z', '2027-03-20T03:17Z', '2027-06-10T03:17Z']) {
    const from = at(day), to = from + 2 * DAY, list = greylineWindows(from, to, lat, lon);
    list.forEach((w, i) => assert.ok(w.start < w.end && w.start >= from && w.end <= to && (!i || w.start > list[i - 1].end), `${place} ${day}: window ${i}`));
    for (let t = from; t <= to; t += 2 * MIN) {
      const el = sunElevation(t, lat, lon);
      if (Math.min(Math.abs(el - GREY_LO), Math.abs(el - GREY_HI)) < 0.01) continue; // too close to call
      assert.equal(list.some((w) => t >= w.start && t <= w.end), isGreyline(t, lat, lon), `${place}, ${new Date(t).toISOString()}, sun at ${el}`);
    }
  }
});

test('on the equator at the equinox the greyline lasts 40 minutes', () => {
  // The sun rises straight up at 15 degrees an hour and has 10 to go
  const list = greylineWindows(at('2027-03-20T00:00Z'), at('2027-03-21T00:00Z'), 0, 0);
  assert.deepEqual(list.map((w) => w.kind), ['sunrise', 'sunset']);
  for (const w of list) near((w.end - w.start) / MIN, 40, 0.1, w.kind);
});

test('an interval that is empty or runs backwards has no events', () => {
  const t = at('2026-12-22T14:00Z');
  for (const to of [t, t - DAY]) assert.deepEqual(sunEvents(t, to, 39.1, -96.6), []);
});

test('and no greyline either', () => {
  const sunrise = at('2026-12-22T13:42Z');
  assert.deepEqual(greylineWindows(sunrise, sunrise - HOUR, 39.1, -96.6), []);
});

test('a night is shared from the later sunset to the earlier sunrise', () => {
  const kansas = { lat: 39, lon: -97 }, berlin = { lat: 52.5, lon: 13.4 }, tokyo = { lat: 35.7, lon: 139.7 };
  const from = Date.UTC(2026, 11, 23, 12), to = from + DAY, at = (t: number) => new Date(t).toISOString().slice(11, 16);
  // Sunset in Kansas 23:10:07Z, sunrise in Berlin 07:16:07Z, looked at every five minutes
  assert.deepEqual(sharedNight(kansas, berlin, from, to).map((s) => [at(s.start), at(s.end)]), [['23:15', '07:20']]);
  assert.deepEqual(sharedNight(berlin, kansas, from, to), sharedNight(kansas, berlin, from, to));
  // Tokyo's night lies in the American day but for the last hours before the Kansas sunrise (13:43Z), here cut in two by the ends of the day
  const both = sharedNight(kansas, tokyo, from, to);
  assert.deepEqual(both.map((s) => at(s.end)), ['13:45', '12:00']);
  assert.ok(both.every((s) => s.end > s.start && s.start >= from && s.end <= to));
  // Midsummer in the far north: no night to share
  assert.deepEqual(sharedNight({ lat: 70, lon: 25 }, berlin, Date.UTC(2026, 5, 21), Date.UTC(2026, 5, 22)), []);
});
