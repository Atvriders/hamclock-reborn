import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedRate, radiant, showers, type Shower } from './meteors.ts';
import { siderealDeg } from './sun.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const kansas = { lat: 39.1, lon: -96.6 }, sydney = { lat: -33.9, lon: 151.2 };
const year = (y: number): Shower[] => showers(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1)).filter((s) => new Date(s.peak).getUTCFullYear() === y);
const find = (list: Shower[], id: string): Shower => list.find((s) => s.id === id)!;

test('peaks fall when the IMO calendars say, two years running', () => {
  // Times printed in the calendars, most of them rounded to the hour. (The 2027
  // calendar's 09 UT for the eta Aquariids is that of 2026; by its own solar
  // longitude it should read 15 UT, so only their date is checked.)
  const times = [
    ['QUA', '2026-01-03T21:00Z'], ['LYR', '2026-04-22T19:40Z'], ['GDR', '2026-07-28T13:00Z'], ['PER', '2026-08-13T02:00Z'],
    ['SPE', '2026-09-09T18:00Z'], ['OCT', '2026-10-06T04:40Z'], ['DRA', '2026-10-09T01:00Z'], ['LEO', '2026-11-17T23:45Z'],
    ['GEM', '2026-12-14T14:00Z'], ['QUA', '2027-01-04T03:25Z'], ['PER', '2027-08-13T08:00Z'], ['AUR', '2027-09-01T15:30Z'],
    ['SPE', '2027-09-10T00:00Z'], ['OCT', '2027-10-06T11:00Z'], ['DRA', '2027-10-09T07:00Z'], ['LEO', '2027-11-18T06:00Z'],
    ['URS', '2027-12-23T04:00Z'],
  ];
  for (const [id, iso] of times) {
    const off = (find(year(Number(iso.slice(0, 4))), id).peak - Date.parse(iso)) / MIN;
    assert.ok(Math.abs(off) <= 40, `${id} ${iso}: ${off.toFixed(0)} minutes off`);
  }
  const dates: Record<number, string> = {
    2026: 'QUA 01-03, ACE 02-08, LYR 04-22, ETA 05-06, ARI 06-07, GDR 07-28, CAP 07-31, SDA 07-31, PER 08-13, AUR 09-01, SPE 09-09, '
      + 'DSX 10-01, OCT 10-06, DRA 10-09, ORI 10-21, STA 11-05, NTA 11-12, LEO 11-17, PUP 12-07, HYD 12-09, GEM 12-14, URS 12-22',
    2027: 'QUA 01-04, ACE 02-08, LYR 04-23, ETA 05-06, ARI 06-08, GDR 07-28, CAP 07-31, SDA 07-31, PER 08-13, AUR 09-01, SPE 09-10, '
      + 'DSX 10-01, OCT 10-06, DRA 10-09, ORI 10-22, STA 11-06, NTA 11-13, LEO 11-18, PUP 12-07, HYD 12-09, GEM 12-14, URS 12-23',
  };
  for (const y of [2026, 2027]) {
    assert.equal(year(y).map((s) => `${s.id} ${new Date(s.peak).toISOString().slice(5, 10)}`).join(', '), dates[y]);
  }
});

test('start and end are within a day of the calendar', () => {
  const dates = 'LYR 04-14 04-30, ETA 04-19 05-28, PER 07-17 08-24, ORI 10-02 11-07, STA 09-20 11-20, NTA 10-20 12-10, LEO 11-06 11-30, GEM 12-04 12-20, URS 12-17 12-26';
  for (const row of dates.split(', ')) {
    const [id, a, b] = row.split(' '), s = find(year(2027), id);
    assert.ok(Math.abs(s.start - Date.parse(`2027-${a}T00:00Z`)) <= DAY, `${id} starts ${new Date(s.start).toISOString()}`);
    assert.ok(Math.abs(s.end - Date.parse(`2027-${b}T24:00Z`)) <= DAY, `${id} ends ${new Date(s.end).toISOString()}`);
    assert.ok(s.start < s.peak && s.peak < s.end);
  }
});

test('the list holds what is active in the interval, over New Year too', () => {
  const now = Date.UTC(2026, 11, 22, 18);
  assert.deepEqual(showers(now, now + HOUR).map((s) => s.id), ['URS']);
  assert.deepEqual(showers(now, now + 14 * DAY).map((s) => s.id), ['URS', 'QUA']);
  // Asked on New Year's Day, the Quadrantids of these days, not those of next December
  const [q] = showers(Date.UTC(2027, 0, 1), Date.UTC(2027, 0, 2));
  assert.equal(new Date(q.peak).toISOString().slice(0, 10), '2027-01-04');
  assert.equal(new Date(q.start).getUTCFullYear(), 2026);
  assert.deepEqual(showers(Date.UTC(2027, 2, 1), Date.UTC(2027, 2, 31)), [], 'March is quiet');
  // Each shower once for every year of a long interval
  const decade = showers(Date.UTC(2027, 1, 25), Date.UTC(2037, 1, 25));
  assert.equal(decade.length, 220);
  assert.equal(new Set(decade.map((s) => `${s.id} ${new Date(s.peak).getUTCFullYear()}`)).size, 220);
  for (let i = 1; i < decade.length; i++) assert.ok(decade[i].peak >= decade[i - 1].peak, 'in order');
});

test('radiants drift the way the calendar tabulates', () => {
  // date, right ascension, declination; the last column is how close to expect
  const table: [string, number, number, number, number, number][] = [
    ['QUA', 1, 10, 234, 48, 2], ['ACE', 2, 20, 224, -62, 2], ['LYR', 4, 15, 263, 34, 4], ['ETA', 4, 20, 323, -7, 2], ['ETA', 5, 25, 353, 7, 2],
    ['CAP', 7, 5, 285, -16, 4], ['SDA', 8, 20, 356, -11, 6], ['PER', 7, 25, 22, 53, 6], ['PER', 8, 20, 57, 58, 3], ['SPE', 9, 20, 59, 41, 2],
    ['STA', 10, 5, 28, 8, 10], ['STA', 11, 15, 60, 16, 3], ['NTA', 10, 20, 38, 18, 6], ['ORI', 10, 15, 91, 15, 4], ['LEO', 11, 30, 159, 19, 5],
    ['GEM', 12, 5, 103, 33, 3], ['HYD', 12, 20, 134, 0, 2], ['URS', 12, 25, 217, 74, 2],
  ];
  const D2R = Math.PI / 180;
  for (const [id, m, d, ra, dec, within] of table) {
    const t = Date.UTC(2027, m - 1, d), s = find(showers(t - DAY, t + DAY), id);
    // Over the pole the height is the declination, and the direction gives the right ascension
    const p = radiant(s, t, { lat: 90, lon: 0 }), east = siderealDeg(t) - p.az + 180;
    const apart = Math.acos(Math.sin(p.el * D2R) * Math.sin(dec * D2R) + Math.cos(p.el * D2R) * Math.cos(dec * D2R) * Math.cos((east - ra) * D2R)) / D2R;
    assert.ok(apart <= within, `${id} on ${m}/${d}: ${apart.toFixed(1)} degrees from the table`);
  }
});

test('the Geminids climb nearly overhead in Kansas at two in the morning', () => {
  const s = find(year(2026), 'GEM');
  let best = { t: 0, el: -90 };
  for (let t = Date.UTC(2026, 11, 14); t < Date.UTC(2026, 11, 15); t += 10 * MIN) {
    const { el } = radiant(s, t, kansas);
    if (el > best.el) best = { t, el };
  }
  assert.ok(best.el > 83 && best.el < 85, `${best.el}`); // 90 - 39.1 + 33
  assert.ok(Math.abs(best.t - Date.UTC(2026, 11, 14, 8, 20)) < 20 * MIN, new Date(best.t).toISOString());
  // From Sydney it stays low in the north
  let low = { az: 0, el: -90 };
  for (let t = Date.UTC(2026, 11, 14); t < Date.UTC(2026, 11, 15); t += 10 * MIN) { const p = radiant(s, t, sydney); if (p.el > low.el) low = p; }
  assert.ok(low.el > 21 && low.el < 25 && (low.az < 5 || low.az > 355), JSON.stringify(low));
});

test('the rate follows the date and the height of the radiant', () => {
  const s = find(year(2026), 'GEM');
  // Where the radiant is overhead at the peak, the full rate
  const over = { lat: 33, lon: 0 };
  for (let lon = -180, best = -90; lon < 180; lon++) { const { el } = radiant(s, s.peak, { lat: 33, lon }); if (el > best) { best = el; over.lon = lon; } }
  assert.ok(Math.abs(expectedRate(s, s.peak, over) - 150) < 1, `${expectedRate(s, s.peak, over)}`);
  // 30 degrees up is half of it
  for (let lat = 33; lat > -57; lat -= 0.5) {
    const { el } = radiant(s, s.peak, { lat, lon: over.lon });
    if (Math.abs(el - 30) < 0.25) assert.ok(Math.abs(expectedRate(s, s.peak, { lat, lon: over.lon }) - 75) < 1.5);
  }
  // On the other side of the world it is below the horizon
  assert.equal(expectedRate(s, s.peak, { lat: -33, lon: over.lon + 180 }), 0);
  // Never more than at the peak, and always less further away from it, both ways
  const nightly = (days: number) => expectedRate(s, s.peak + days * 0.99727 * DAY, over);
  for (const way of [-1, 1]) for (let d = 0; d < 6; d++) assert.ok(nightly(way * (d + 1)) < nightly(way * d), `day ${way * (d + 1)}`);
  assert.ok(nightly(1) < nightly(-1), 'the Geminids stop more suddenly than they start');
  assert.ok(nightly(-1) > 40 && nightly(-1) < 80, `${nightly(-1)}`);
  // Nothing outside the season
  assert.equal(expectedRate(s, s.start - 1, over), 0);
  assert.equal(expectedRate(s, s.end + 1, over), 0);
});

test('odd input gives numbers or nothing, never NaN', () => {
  assert.deepEqual(showers(5, 4), []);
  assert.deepEqual(showers(NaN, 4), []);
  assert.deepEqual(showers(0, Infinity), []);
  for (const s of year(2027)) for (const here of [{ lat: 90, lon: 0 }, { lat: -90, lon: 0 }, { lat: 0, lon: 180 }, { lat: 51, lon: -540 }]) {
    for (const t of [s.start, s.peak, s.end]) {
      const p = radiant(s, t, here), rate = expectedRate(s, t, here);
      assert.ok(p.az >= 0 && p.az < 360 && Math.abs(p.el) <= 90, `${s.id} ${JSON.stringify(p)}`);
      assert.ok(rate >= 0 && rate <= s.zhr);
    }
  }
  assert.equal(expectedRate(year(2027)[0], NaN, kansas), 0);
});
