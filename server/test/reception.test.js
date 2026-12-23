// Who hears whom: cutting one place out of the world table, and keeping 24 hours.
import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The feeds save what they fetch, so point them at a throwaway folder first
const folder = mkdtempSync(path.join(os.tmpdir(), 'reception-'));
process.env.HAMCLOCK_CACHE_DIR = folder;
const { parseTable, slice, wantedHours, loadHours, pauseAfter, reception, queryUrl } = await import('../src/feeds/reception.js');
const { refresh, feedStatus } = await import('../src/feeds/core.js');
after(() => rmSync(folder, { recursive: true, force: true }));

const HOUR = 3_600_000;
const at = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);
const real = JSON.parse(readFileSync(new URL('./fixtures/rx-table.json', import.meta.url), 'utf8'));

// Rows as the database gives them: band, from (south-west corner), to, reports, pairs, signal
const table = (...rows) => parseTable({ data: rows });
const place = (list, band, region) => list.filter((p) => p.band === band && p.region === region);

// A station at 40 N, 95 W has these two squares within 500 km
const HERE = { lat: 40, lon: -95 }, A = [40, -100], B = [35, -100];
const EUROPE = [50, 0], JAPAN = [35, 130];

describe('reading the answer', () => {
  test('a real answer: every row, four numbers each', () => {
    const rows = parseTable(real);
    assert.equal(rows.length, real.data.length * 4);
    assert.deepEqual(rows.slice(1, 4), [real.data[0][6], real.data[0][7], real.data[0][5]]);
  });

  test('bad rows are skipped, one by one', () => {
    const good = [14, ...A, ...EUROPE, 6, 3, 2];
    const rows = table(good, null, [14, 1, 2], [144, ...A, ...EUROPE, 6, 3, 2], [14, 95, 0, ...EUROPE, 6, 3, 2],
      [14, 40, 190, ...EUROPE, 6, 3, 2], [14, ...A, ...EUROPE, 6, 0, 2], [14, ...A, ...EUROPE, 6, 3, null], [14, 'x', 0, ...EUROPE, 6, 3, 2]);
    assert.deepEqual(rows, table(good));
  });

  test('numbers sent as text are numbers', () => {
    assert.deepEqual(table([14, ...A, ...EUROPE, '6', '3', 2]), table([14, ...A, ...EUROPE, 6, 3, 2]));
  });

  test('the wrong shape is an error in plain words, an empty table is not', () => {
    assert.throws(() => parseTable({ exception: 'x' }), /no table/);
    assert.throws(() => parseTable(null), /no table/);
    assert.throws(() => parseTable({ data: [[1, 2], [3, 4]] }), /could be read/);
    assert.deepEqual(parseTable({ data: [] }), []);
  });

  test('the question limits time, bands and distance, and leaves balloon telemetry out', () => {
    const sql = new URL(queryUrl('time > now() - INTERVAL 30 MINUTE')).searchParams.get('query');
    assert.match(sql, /WHERE time > now\(\) - INTERVAL 30 MINUTE AND band IN \(1,3,5,7,10,14,18,21,24,28,50\) AND distance > 300 AND NOT match\(tx_sign, '\^\[01Q\]'\) GROUP BY/);
  });
});

describe('one place', () => {
  test('out, in, and both ways added up', () => {
    const { paths } = slice(HERE, table(
      [14, ...A, ...EUROPE, 6, 3, 2],
      [14, ...EUROPE, ...A, 4, 2, 7],
      [7, ...A, ...EUROPE, 5, 5, -10],
      [7, ...JAPAN, ...B, 9, 4, -20],
    ), []);
    const km = 7183; // 40 N 95 W to 52.5 N 5 E
    assert.deepEqual(place(paths, '20m', 'euw'), [{ band: '20m', lat: 52.5, lon: 5, region: 'euw', km, reports: 10, pairs: 5, snr: 7, dir: 'both' }]);
    assert.deepEqual(place(paths, '40m', 'euw'), [{ band: '40m', lat: 52.5, lon: 5, region: 'euw', km, reports: 5, pairs: 5, snr: -10, dir: 'out' }]);
    assert.deepEqual(place(paths, '40m', 'jas').map((p) => [p.dir, p.pairs, p.snr, p.lat, p.lon]), [['in', 4, -20, 37.5, 135]]);
    assert.equal(paths.length, 3);
  });

  test('a single pair does not set the strength when others say otherwise', () => {
    const snr = (...rows) => slice(HERE, table(...rows), []).paths[0].snr;
    assert.equal(snr([14, ...A, ...EUROPE, 6, 5, -3], [14, ...EUROPE, ...A, 1, 1, 40]), -3, 'across directions');
    assert.equal(snr([14, ...A, ...EUROPE, 10, 10, -5], [14, ...B, ...EUROPE, 1, 1, 30]), -5, 'across near squares');
    assert.equal(snr([14, ...A, ...EUROPE, 3, 3, 12], [14, ...B, ...EUROPE, 5, 5, 0]), 12, 'a good quarter of the pairs is enough');
    assert.equal(snr([14, ...A, ...EUROPE, 1, 1, -9], [14, ...EUROPE, ...A, 1, 1, 4]), 4, 'if there is nothing better, the best single one');
  });

  test('paths inside the area, and paths that have nothing to do with it, are left out', () => {
    assert.deepEqual(slice(HERE, table([14, ...A, ...B, 50, 50, 20], [14, ...EUROPE, ...JAPAN, 50, 50, 20]), []).paths, []);
  });

  test('Antarctic stations do not pass for Southern Africa', () => {
    const rows = table([14, -75, -10, ...A, 50, 50, -5], [14, -65, -10, ...A, 5, 5, -5], [14, -35, 10, ...A, 2, 2, -8]);
    const r = slice(HERE, rows, [{ t: 0, rows }]);
    assert.deepEqual(r.paths.map((p) => [p.region, p.pairs]), [['afs', 2]]);
    assert.deepEqual(r.past, [{ t: 0, band: '20m', region: 'afs', pairs: 2, snr: -8 }]);
  });

  test('a ship in mid-ocean belongs to no region, an island station does', () => {
    const at = (lat, lon) => slice(HERE, table([14, lat, lon, ...A, 9, 9, 12]), []).paths.map((p) => p.region)[0] ?? null;
    assert.deepEqual([at(-35, 90), at(-25, 80), at(40, -180), at(15, -40)], [null, null, null, null]);
    assert.deepEqual([at(35, -40), at(-20, -10), at(-10, -20), at(-15, 90)], ['euw', 'afs', 'afs', 'sea'], 'Azores, St Helena, Ascension, Cocos');
  });

  test('looks further out until there are 40 pairs', () => {
    const near = (n) => [14, ...A, ...EUROPE, n, n, 0];
    const further = (n) => [14, 40, -90, ...EUROPE, n, n, 0]; // its centre is 880 km away
    const radius = (...rows) => { const r = slice(HERE, table(...rows), []); return [r.radiusKm, r.paths.reduce((s, p) => s + p.pairs, 0)]; };
    assert.deepEqual(radius(near(40)), [500, 40]);
    assert.deepEqual(radius(near(39), further(1)), [1200, 40]);
    assert.deepEqual(radius(near(39)), [1800, 39], 'gives up there, with what it has');
    assert.deepEqual(radius([14, ...EUROPE, ...JAPAN, 9, 9, 0]), [1800, 0]);
    // Once the second square belongs to the area, the path between the two is not DX any more
    assert.deepEqual(radius(near(5), [14, ...A, 40, -90, 30, 30, 9]), [1800, 5]);
  });

  test('the square the station is in always counts, even from its far corner', () => {
    const r = slice({ lat: 0, lon: 0 }, table([14, 0, 0, ...JAPAN, 40, 40, 1]), []); // centre 621 km away
    assert.equal(r.radiusKm, 500);
    assert.equal(r.paths.length, 1);
  });

  test('works across the date line', () => {
    const r = slice({ lat: -17, lon: 179 }, table([14, -20, -180, 35, -120, 40, 40, 1]), []);
    assert.deepEqual([r.radiusKm, r.paths[0].region, r.paths[0].dir], [800, 'naw', 'out']);
  });

  test('hours: pairs added per band and region, signal from squares with two pairs or more', () => {
    const T = Date.UTC(2026, 11, 22, 14);
    const { past, paths } = slice(HERE, [], [
      { t: T, rows: table([14, ...A, ...EUROPE, 3, 3, 2], [14, ...A, 45, 0, 1, 1, 30], [14, ...A, 40, 0, 2, 2, 5], [7, ...JAPAN, ...A, 1, 1, -4], [7, 40, 130, ...A, 1, 1, -9]) },
      { t: T + HOUR, rows: table([28, ...A, -25, -60, 4, 2, -15]) },
      { t: T + 2 * HOUR, rows: [] },
    ]);
    assert.deepEqual(paths, []);
    assert.deepEqual(past, [
      { t: T, band: '20m', region: 'euw', pairs: 6, snr: 5 },
      { t: T, band: '40m', region: 'jas', pairs: 2, snr: -4 },
      { t: T + HOUR, band: '10m', region: 'sa', pairs: 2, snr: -15 },
    ]);
  });

  test('a real table around Kansas', () => {
    // Worked out separately, by hand and with a short Python script
    const { paths, radiusKm } = slice({ lat: 39, lon: -97 }, parseTable(real), []);
    assert.equal(radiusKm, 500);
    assert.deepEqual(paths.map((p) => [p.band, p.lat, p.lon, p.km, p.pairs, p.reports, p.snr, p.dir].join(' ')), [
      '40m 42.5 -75 1888 210 367 13 both',
      '40m 47.5 -125 2440 34 50 9 both',
      '20m 47.5 -125 2440 20 20 14 both',
      '20m 42.5 -75 1888 19 33 3 both',
      '40m 52.5 -5 6798 4 4 -9 out',
      '40m 52.5 5 7379 1 1 -14 out',
    ]);
  });
});

// An answer with enough rows to be believed, all of them on 20 m
const busy = (snr = 0) => {
  const data = [];
  for (let lat = -40; lat < 60; lat += 5) for (let lon = -180; lon < 180; lon += 10) data.push([14, lat, lon, ...EUROPE, 2, 2, snr], [14, lat, lon, ...A, 2, 2, snr]);
  return { data };
};

describe('the last 24 hours', () => {
  const day = (t) => new Date(t).toISOString().slice(5, 13);

  /** Runs the loader like the feed does; `answer` may throw or return something else for an hour. */
  function run(answer = () => busy()) {
    const state = {}, asked = [];
    const get = async (url) => {
      const [, from, to] = /time >= toDateTime\((\d+)\) AND time < toDateTime\((\d+)\)/.exec(decodeURIComponent(url));
      assert.equal(to - from, 3600);
      asked.push(from * 1000);
      return answer(from * 1000);
    };
    return { asked, step: (previous, now) => loadHours({ previous, state, now, get }) };
  }
  const full = (now) => ({ hours: wantedHours(now).reverse().map((t) => ({ t, rows: [] })) });

  test('an hour counts eight minutes after it is over, also at midnight', () => {
    assert.equal(day(wantedHours(at(23, 0, 7))[0]), '12-22T22');
    assert.equal(day(wantedHours(at(23, 0, 8))[0]), '12-22T23');
    const all = wantedHours(at(23, 0, 8));
    assert.equal(all.length, 24);
    assert.equal(day(all[23]), '12-22T00');
    assert.ok(all.every((t, i) => !i || all[i - 1] - t === HOUR));
  });

  test('a cold start fills up from the newest hour backwards, then asks for nothing', async () => {
    const { asked, step } = run(), now = at(22, 15, 20);
    let data;
    for (let i = 0; i < 24; i++) { data = await step(data, now); assert.equal(pauseAfter(data, now), i < 23 ? 15_000 : 48 * 60_000); }
    assert.deepEqual(asked, wantedHours(now));
    assert.deepEqual(data.hours.map((h) => h.t), wantedHours(now).reverse(), 'kept oldest first');
    assert.equal(await step(data, now), data);
    assert.equal(asked.length, 24);
  });

  test('past midnight: the new hour comes, the one of yesterday goes', async () => {
    const { asked, step } = run();
    const before = full(at(22, 23, 30));
    assert.equal(await step(before, at(23, 0, 7)), before, 'not yet');
    const later = await step(before, at(23, 0, 8));
    assert.deepEqual(asked.map(day), ['12-22T23']);
    assert.equal(later.hours.length, 24);
    assert.equal(day(later.hours[0].t), '12-22T00');
    assert.equal(day(later.hours[23].t), '12-22T23');
  });

  test('after a night without power only the missing hours are fetched', async () => {
    const { asked, step } = run();
    let data = full(at(22, 21, 30)); // holds up to 20:00
    const now = at(23, 3, 30);
    for (let i = 0; i < 6; i++) data = await step(data, now);
    assert.deepEqual(asked.map(day), ['12-23T02', '12-23T01', '12-23T00', '12-22T23', '12-22T22', '12-22T21']);
    assert.equal(await step(data, now), data);
    assert.deepEqual(data.hours.map((h) => h.t), wantedHours(now).reverse());
  });

  test('an hour that fails or is almost empty waits for the others, and is believed the third time', async () => {
    const now = at(22, 15, 20), [first, ...rest] = wantedHours(now);
    const { asked, step } = run((t) => (t === first ? { data: [[14, ...A, ...EUROPE, 1, 1, 0]] } : busy()));
    let data;
    await assert.rejects(step(data, now), /hardly any reports/);
    for (let i = 0; i < 23; i++) data = await step(data, now);
    assert.deepEqual(asked, [first, ...rest]);
    await assert.rejects(step(data, now), /hardly any reports/);
    data = await step(data, now);
    assert.equal(data.hours.at(-1).t, first);
    assert.equal(data.hours.at(-1).rows.length, 4);
    assert.equal(await step(data, now), data);
  });
});

describe('the feeds', () => {
  let answer, urls;
  const kansas = { lat: 39.2, lon: -96.6 }, now = at(22, 14, 20);
  before(() => {
    mock.timers.enable({ apis: ['Date'], now });
    mock.method(globalThis, 'fetch', async (url) => { urls.push(String(url)); return answer(); });
    mock.method(console, 'warn', () => {});
  });
  after(() => { mock.timers.reset(); mock.restoreAll(); });
  const ok = (body) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  test('from the source to a visitor', async () => {
    urls = [];
    assert.deepEqual([reception(kansas, now).data, reception(kansas, now).at, reception(kansas, now).error], [null, null, null], 'nothing yet, and nothing wrong');

    answer = ok(busy());
    await refresh('wspr');
    assert.match(urls[0], /^https:\/\/db1\.wspr\.live\//);
    const first = reception(kansas, now);
    assert.equal(first.source, 'WSPR.live');
    assert.equal(first.error, null);
    assert.deepEqual([first.data.lat, first.data.lon, first.data.minutes, first.data.radiusKm, first.data.past], [39, -97, 30, 500, []]);
    assert.ok(first.data.paths.length > 100);

    // Neighbours share the work until something new arrives
    assert.equal(reception({ lat: 39.4, lon: -97.3 }, now).data, first.data);
    assert.notEqual(reception({ lat: 41, lon: -97 }, now).data, first.data);

    await refresh('wspr.hours');
    const second = reception(kansas, now).data;
    assert.notEqual(second, first.data);
    assert.ok(second.past.length > 0);
    assert.ok(second.past.every((p) => p.t === second.past[0].t && p.band === '20m'));
    assert.deepEqual(second.paths, first.data.paths);

    // Hours of a day ago are not shown as part of the last 24
    assert.deepEqual(reception(kansas, now + 27 * HOUR).data.past, []);
  });

  test('old data stays when the source fails, and the reason shows once it is out of date', async () => {
    const good = reception(kansas, now).data;
    answer = () => new Response('', { status: 503 });
    await refresh('wspr');
    assert.equal(reception(kansas, now).data, good);
    assert.equal(reception(kansas, now).error, null, 'still current');
    assert.equal(reception(kansas, now + 26 * 60_000 + 5_000).error, 'answered with error 503');

    answer = ok({ data: [[14, ...A, ...EUROPE, 1, 1, 0]] });
    await refresh('wspr');
    assert.equal(reception(kansas, now).data, good, 'an outage upstream must not look like dead bands');
    assert.equal(reception(kansas, now + 26 * 60_000 + 5_000).error, 'hardly any reports came in');
  });

  test('while hours are missing it asks every 15 seconds; after trouble it backs off', async () => {
    const pace = () => feedStatus().find((f) => f.key === 'wspr.hours').everyMs;
    answer = ok(busy());
    await refresh('wspr.hours');
    assert.equal(pace(), 15_000);
    answer = () => { throw new TypeError('fetch failed'); };
    await refresh('wspr.hours');
    assert.equal(pace(), HOUR, 'the longest wait: core starts at half a minute and doubles');
  });
});
