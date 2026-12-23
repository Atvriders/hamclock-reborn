// Space weather, from saved answers of 22 and 23 December 2026 unless a test says otherwise.
import { after, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The feeds save what they fetch; keep that out of the repository
const cache = mkdtempSync(path.join(tmpdir(), 'space-test-'));
process.env.HAMCLOCK_CACHE_DIR = cache;
after(() => rmSync(cache, { recursive: true, force: true }));
const s = await import('../src/feeds/space.js');
const { feedStatus, NotModified, refresh } = await import('../src/feeds/core.js');

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const text = (name) => readFileSync(new URL(`./fixtures/space-${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(text(name));
const z = (iso) => Date.parse(`${iso.length > 10 ? iso : `${iso}T00:00`}Z`);
const NOW = z('2026-12-23T00:30');
/** The header-and-lists shape NOAA used for products/*.json before, with every value as text. */
const asLists = (rows) => [Object.keys(rows[0]), ...rows.map((r) => Object.values(r).map((v) =>
  (v === null ? null : String(v).replace(/^(\d{4}-\d\d-\d\d)T(.*)$/, '$1 $2.000'))))];
/** Each of these answers is refused, so that the last good one stays. */
const refuses = (parse, ...wrong) => {
  for (const w of wrong) assert.throws(() => parse(w, NOW), /^Error: answer had no /, JSON.stringify(w));
};

describe('Kp', () => {
  test('the estimate is the newest row, in UTC, whatever the order', () => {
    const rows = json('kp-1m.json');
    assert.deepEqual(s.parseKp(rows), { value: 0, at: z('2026-12-23T00:28') });
    assert.deepEqual(s.parseKp(rows.slice(0, 4).reverse()), { value: 0.33, at: z('2026-12-22T18:49') });
    assert.equal(s.parseKp([{ time_tag: '2026-12-22T18:49:00', kp_index: 2 }]).value, 2);
  });

  test('a blank is not a zero', () => {
    const at = (estimated_kp) => ({ time_tag: '2026-12-23T00:29:00', estimated_kp });
    for (const blank of [null, '', -1, 'n/a']) {
      assert.equal(s.parseKp([...json('kp-1m.json'), at(blank)]).at, z('2026-12-23T00:28'));
    }
    refuses(s.parseKp, [], null, 'Not found', { error: 1 }, [at(null)]);
  });

  test('the observed list reads the same in both of its shapes', () => {
    const rows = json('kp-3h.json'), past = s.parseKpPast(rows);
    assert.equal(past.length, 56);
    assert.deepEqual(past.slice(-2), [{ t: z('2026-12-22T18:00'), kp: 0.67 }, { t: z('2026-12-22T21:00'), kp: 0.67 }]);
    assert.deepEqual(s.parseKpPast(asLists(rows)), past);
    assert.deepEqual(s.parseKpPast([{ time_tag: '2026-12-22T21:00:00', Kp: -1 }, ...rows.slice(0, -1)]), past.slice(0, -1));
    refuses(s.parseKpPast, [], [['time_tag', 'Kp']], {});
  });

  test('daily A equals the figures in NOAA’s own table, and waits for a full day', () => {
    const past = s.parseKpPast(json('kp-3h.json'));
    const days = [16, 17, 18, 19, 20, 21, 22].map((d) => s.dailyA(past.filter((p) => p.t < z(`2026-12-${d}`) + DAY)));
    assert.deepEqual(days.map((a) => a.value), [7, 5, 4, 5, 6, 7, 3]); // daily-geomagnetic-indices.txt
    assert.equal(days[6].at, z('2026-12-22T12:00'));
    assert.deepEqual(s.dailyA(past.slice(0, -1)), { value: 7, at: z('2026-12-21T12:00') });
    assert.equal(s.dailyA([]), null);
  });

  test('the forecast leaves out what was observed and keeps NOAA’s storm level', () => {
    const next = s.parseKpNext(json('kp-forecast.json'));
    assert.deepEqual(next[0], { t: z('2026-12-23'), kp: 1.33, g: 0 });
    assert.deepEqual(next.filter((p) => p.g), [{ t: z('2026-12-24T03:00'), kp: 5, g: 1 }]);
    assert.deepEqual(s.parseKpNext(asLists(json('kp-forecast.json'))), next);
    const bare = [4.33, 4.67, 6, 7, 8, 8.67, 9].map((kp, i) => ({ time_tag: `2026-12-24T0${i}:00:00`, kp, observed: 'predicted' }));
    assert.deepEqual(s.parseKpNext(bare).map((p) => p.g), [0, 1, 2, 3, 4, 4, 5]);
    assert.equal(s.parseKpNext([{ ...bare[0], noaa_scale: 'G1' }])[0].g, 1);
  });
});

describe('solar wind', () => {
  test('every shape and field name seen so far', () => {
    const at = z('2026-12-23T00:11');
    for (const raw of [
      [{ proton_speed: 310, time_tag: '2026-12-23T00:11:00Z' }],
      { WindSpeed: '310', TimeStamp: '2026-12-23 00:11:00.000' },
      [['time_tag', 'density', 'speed'], ['2026-12-23 00:10:00.000', '4', '305'], ['2026-12-23 00:11:00.000', '4', '310']],
    ]) assert.deepEqual(s.parseWind(raw), { at, speed: 310 });
    for (const raw of [
      [{ bt: 3, bz_gsm: -1, time_tag: '2026-12-23T00:11:00Z' }],
      { Bt: '3', Bz: '-1', TimeStamp: '2026-12-23 00:11:00.000' },
    ]) assert.deepEqual(s.parseMagnet(raw), { at, bz: -1, bt: 3 });
  });

  test('no value is unknown, no such field is an error', () => {
    for (const blank of [null, '', -9999.9]) {
      assert.equal(s.parseWind([{ proton_speed: blank, time_tag: '2026-12-23T00:11:00Z' }]).speed, null);
    }
    refuses(s.parseWind, [], [{ velocity: 310, time_tag: '2026-12-23T00:11:00Z' }]);
    refuses(s.parseMagnet, [{ bt: 3, time_tag: '2026-12-23T00:11:00Z' }]);
  });

  test('our record: one sample per five minutes, for a day', () => {
    let past = [];
    for (let t = NOW - 30 * HOUR; t <= NOW; t += 2 * MIN) past = s.keepSample(past, t, 400);
    assert.equal(past.length, 288);
    assert.equal(past.at(-1)[0], NOW);
    assert.deepEqual(s.keepSample(past, NOW + MIN, 500).slice(-2), [[NOW - 5 * MIN, 400], [NOW, 500]]);
    assert.equal(s.keepSample(past, NOW + 5 * MIN, null), past);
  });
});

describe('X-rays and flares', () => {
  test('the long channel only: newest value and five-minute peaks', () => {
    const { last, past } = s.parseXrays(json('xrays.json'));
    assert.deepEqual(last, { flux: 2.29e-7, cls: 'B2.2', at: z('2026-12-23T00:11') });
    assert.deepEqual(past.map(([t, flux]) => [t - z('2026-12-23'), flux]), [[-5 * MIN, 2.3e-7], [0, 2.29e-7], [5 * MIN, 2.3e-7], [10 * MIN, 2.3e-7]]);
    const row = (flux, energy = '0.1-0.8nm') => ({ time_tag: '2026-12-23T00:12:00Z', flux, energy });
    for (const gap of [row(null), row(0), row(-99999), row(9.999999717180685e-10), row(5e-6, '0.05-0.4nm')]) {
      assert.deepEqual(s.parseXrays([...json('xrays.json'), gap]), { last, past });
    }
    refuses(s.parseXrays, [], {}, [row(null)]);
  });

  test('a newer stretch joins the older one, higher peaks win, a day is kept', () => {
    const day = { last: {}, past: [[NOW - 25 * HOUR, 9e-5], [NOW - 10 * MIN, 5e-6], [NOW - 5 * MIN, 1e-6]] };
    const fresh = { last: { at: NOW }, past: [[NOW - 10 * MIN, 2e-6], [NOW - 5 * MIN, 3e-6], [NOW, 2e-6]] };
    assert.deepEqual(s.joinXrays(day, fresh).past, [[NOW - 10 * MIN, 5e-6], [NOW - 5 * MIN, 3e-6], [NOW, 2e-6]]);
    assert.deepEqual(s.joinXrays(null, fresh), fresh);
  });

  test('classes are cut off like NOAA’s, not rounded', () => {
    for (const f of json('flares.json')) assert.equal(s.flareClass(f.max_xrlong), f.max_class);
    assert.deepEqual([4.9e-9, 1e-7, 9.99e-7, 1e-5, 3.3e-4, 1.23e-3].map(s.flareClass), ['A0.4', 'B1.0', 'B9.9', 'M1.0', 'X3.3', 'X12.3']);
  });

  test('the last 24 hours: C and up, and the largest of a quiet day', () => {
    const quiet = { begin: z('2026-12-22T01:21'), max: z('2026-12-22T01:33'), end: z('2026-12-22T01:38'), cls: 'B4.5' };
    assert.deepEqual(s.recentFlares(s.parseFlares(json('flares.json')), NOW), [quiet]);
    const f = (cls, hours) => ({ begin: NOW - hours * HOUR, max: NOW - hours * HOUR, end: null, cls });
    assert.deepEqual(s.recentFlares([f('X9.0', 25), f('C1.0', 9), f('B9.0', 5), f('M2.0', 3)], NOW).map((r) => r.cls), ['M2.0', 'C1.0']);
    assert.deepEqual(s.recentFlares([], NOW), []);
  });

  test('a flare still going on has no end; a week without any is fine', () => {
    const [last] = json('flares.json').slice(-1);
    assert.equal(s.parseFlares([{ ...last, end_time: 'Unk' }])[0].end, null);
    assert.deepEqual(s.parseFlares([]), []);
    refuses(s.parseFlares, null, {}, [{ flare: 1 }]);
  });
});

describe('daily figures', () => {
  test('solar flux: the newest measurement, not the oldest', () => {
    const newest = { value: 88, at: z('2026-12-22T22:00') }, rows = json('f107.json');
    assert.deepEqual(s.parseFlux(rows, NOW), newest);
    assert.deepEqual(s.parseFlux(rows.reverse(), NOW), newest);
    const blank = { time_tag: '2026-12-23T00:00:00', flux: null }, future = { time_tag: '2026-12-24T20:00:00', flux: 90 };
    assert.deepEqual(s.parseFlux([blank, future, ...rows], NOW), newest);
    refuses(s.parseFlux, []);
  });

  test('sunspots: the newest day that has a number', () => {
    const table = text('daily-solar.txt');
    assert.deepEqual(s.parseDaily(table), { ssn: { value: 27, at: z('2026-12-21T12:00') }, flux: { value: 84, at: z('2026-12-21T20:00') } });
    for (const gap of [' -1', '  *']) {
      const { ssn, flux } = s.parseDaily(`${table}\n2026 12 22   87    ${gap}       40      0    -999      *   0  0  0  0  0  0  0`);
      assert.deepEqual([ssn.value, flux.value], [27, 87]);
    }
    refuses(s.parseDaily, '', '<html>Not found</html>');
  });

  test('flare chances belong to the days after the issue date', () => {
    const days = s.parseChances(json('probabilities.json'));
    // Issued late on the 22nd for 23, 24 and 25; what is left of the 22nd still comes from the row before
    assert.deepEqual(s.chancesFrom(days, NOW), { m: [5, 5, 5], x: [1, 1, 1], proton: [1, 1, 1] });
    assert.deepEqual(s.chancesFrom(days, z('2026-12-22T22:30')).m, [1, 5, 5]);
    assert.deepEqual(s.chancesFrom(days, NOW + DAY).m, [5, 5]);
    assert.deepEqual(s.chancesFrom(days, NOW + 3 * DAY), { m: [], x: [], proton: [] });
    assert.deepEqual(s.parseChances(json('probabilities.json').reverse()), days);
    refuses(s.parseChances, [], [{ date: '2026-12-22T00:00:00', m_class_1_day: null }]);
  });

  test('the 27-day outlook', () => {
    const days = s.parseOutlook(text('outlook.txt'));
    assert.equal(days.length, 27);
    assert.deepEqual([days[0], days[26]], [{ day: z('2026-12-21'), sfi: 80, ap: 25, kp: 5 }, { day: z('2027-01-16'), sfi: 85, ap: 5, kp: 2 }]);
    refuses(s.parseOutlook, '', 'Not found');
  });
});

describe('scales, aurora and absorption', () => {
  test('NOAA scales at present', () => {
    assert.deepEqual(s.parseScales(json('scales.json')), { r: 0, s: 0, g: 0, at: z('2026-12-23T00:16') });
    const half = { 0: { DateStamp: '2026-12-23', TimeStamp: '00:16:00', R: { Scale: '3' }, S: { Scale: null } } };
    assert.deepEqual(s.parseScales(half), { r: 3, s: null, g: null, at: z('2026-12-23T00:16') });
    refuses(s.parseScales, null, [], { 0: {} });
  });

  test('aurora power: the last line with numbers in it', () => {
    assert.deepEqual(s.parsePower(text('hemi-power.txt')), { north: 14, south: 13, at: z('2026-12-23T00:15') });
    const blank = '2026-12-23_00:20    2026-12-23_01:40      n/a      n/a\n';
    assert.equal(s.parsePower(text('hemi-power.txt') + blank).at, z('2026-12-23T00:15'));
    refuses(s.parsePower, text('hemi-power.txt').replace(/^\d.*$/gm, '')); // just after midnight
  });

  test('absorption: the highest cell, 0 on a quiet day', () => {
    const quiet = text('drap.txt');
    assert.deepEqual(s.parseAbsorption(quiet), { mhz: 0, at: z('2026-12-23T00:15') });
    assert.equal(s.parseAbsorption(quiet.replace('-1 |  0.0  0.0', '-1 |  9.4 21.7')).mhz, 21.7);
    refuses(s.parseAbsorption, '', 'Not found');
  });

  test('the aurora map keeps the highest chance around each grid point', () => {
    const raw = json('ovation.json'), { pct, ...grid } = s.parseAurora(raw), cells = Buffer.from(pct, 'base64');
    assert.deepEqual(grid, { at: z('2026-12-23T01:30'), lat0: -90, lon0: -180, dLat: 2, dLon: 4, rows: 91, cols: 90 });
    assert.equal(cells.length, 91 * 90);
    const cell = (lat, lon) => cells[((lat + 90) / 2) * 90 + (lon + 180) / 4];
    const highest = (lat, ...lons) => Math.max(...raw.coordinates
      .filter(([x, y]) => lons.includes(x) && (y === lat || y === lat - 1)).map((p) => p[2]));
    for (let lat = -88; lat <= 90; lat += 2) {
      assert.equal(cell(lat, 0), highest(lat, 0, 359), `0 E, ${lat}`);
      assert.equal(cell(lat, -180), highest(lat, 180), `180 E, ${lat}`);
    }
    assert.ok(cell(-76, 0) >= 13);
    const empty = { ...raw, coordinates: raw.coordinates.map(([x, y]) => [x, y, 0]) };
    refuses(s.parseAurora, null, {}, { ...raw, coordinates: [] }, empty);
  });
});

describe('notices', () => {
  const board = (when, list = json('alerts.json')) => {
    const sent = list.filter((m) => Date.parse(`${m.issue_datetime.replace(' ', 'T')}Z`) <= z(when));
    return s.currentNotices(s.parseNotices(sent), z(when)).map((n) => `${n.kind}: ${n.text}`);
  };
  const message = (...lines) => ({
    product_id: 'NEW', issue_datetime: '2026-12-22 05:38:54.130',
    message: ['Space Weather Message Code: NEW', 'Serial Number: 1', '', ...lines].join('\r\n'),
  });
  const say = (...lines) => s.readNotice(message(...lines)).text;

  test('a watch stands until its days are over, however old it is', () => {
    const watch = { id: 'WATA20-1146', kind: 'watch', issued: z('2026-12-22T05:38:54'), text: 'Minor geomagnetic storm (G1) expected 24 December.' };
    assert.deepEqual(s.currentNotices(s.parseNotices(json('alerts.json')), NOW), [watch]);
    assert.deepEqual(board('2026-12-24T23:59'), [`watch: ${watch.text}`]);
    assert.deepEqual(board('2026-12-25T00:00'), []);
  });

  test('repeated, cancelled, reissued', () => {
    const watch = 'watch: Minor geomagnetic storm (G1) expected 20 and 21 December.';
    const warning = (until) => `warning: Kp 4 expected until ${until} on 21 December, just below storm level.`;
    assert.deepEqual(board('2026-12-20T23:55'), [warning('06:00Z'), watch]); // sent three times
    assert.deepEqual(board('2026-12-20T23:57'), [watch]);
    assert.deepEqual(board('2026-12-21T00:00'), [warning('12:00Z'), watch]);
    assert.deepEqual(board('2026-12-21T12:00'), [watch]);
  });

  test('extended, continued, and overtaken by something stronger', () => {
    assert.deepEqual(board('2026-11-28T22:00'), [
      'alert: Minor geomagnetic storm (G1): Kp reached 5 at 20:59Z.',
      'warning: Kp 4 expected until 12:00Z on 29 November, just below storm level.',
      'warning: Minor geomagnetic storm (G1, Kp 5) expected until 06:00Z on 29 November.',
    ]);
    assert.deepEqual(board('2026-12-12T03:00'), [
      'alert: Type IV solar radio burst at 01:00Z, often a sign of a large eruption.',
      'alert: Type II solar radio burst at 00:35Z, a sign of a shock wave moving out at about 1161 km/s.',
      'alert: High-energy electrons have been above the alert level since 6 December, a concern for satellites but not for HF.',
    ]);
  });

  test('a cancelled watch does not bring back the one it had replaced', () => {
    const cancel = message('CANCELLED WATCH: Geomagnetic Storm Category G1 Predicted', 'Cancel Serial Number: 1146');
    cancel.message = cancel.message.replace('Code: NEW', 'Code: WATA20').replace('Number: 1\r', 'Number: 1147\r');
    cancel.issue_datetime = '2026-12-22 06:00:00.000';
    assert.deepEqual(s.parseNotices([cancel, ...json('alerts.json')]).filter((n) => n.kind === 'watch'), []);
  });

  test('one real message of every other kind', () => {
    // The newest of each on NOAA's text server; these leave the time of issue to the message itself
    const all = text('bulletins.txt').split('\n====\n').map((m) => ({ product_id: 'X', message: m }));
    assert.deepEqual(Object.fromEntries(all.map(s.readNotice).map((n) => [n.id, n.text])), {
      'ALTXMF-543': 'X-ray flare reached M5 at 15:07Z.',
      'SUMXM5-328': 'M6.4 flare peaked at 15:10Z, radio blackout on the daylit side (R2, moderate).',
      'SUMX01-220': 'X1.3 flare peaked at 20:41Z, radio blackout on the daylit side (R3, strong).',
      'SUM10R-930': 'Solar radio burst on 10 cm, strongest at 08:59Z with 430 sfu.',
      'WARSUD-259': 'Solar wind shock due at Earth between 15:10Z and 15:50Z, a geomagnetic storm can follow.',
      'SUMSUD-303': 'Solar wind shock reached Earth at 15:16Z, a geomagnetic storm can follow.',
      'WARK06-673': 'Moderate geomagnetic storm (G2, Kp 6) expected until 23:59Z.',
      'ALTK06-729': 'Moderate geomagnetic storm (G2): Kp reached 6 at 19:14Z.',
      'WARK07-153': 'Strong geomagnetic storm (G3, Kp 7 or higher) expected until 23:59Z.',
      'ALTK07-220': 'Strong geomagnetic storm (G3): Kp reached 7 at 19:26Z.',
      'ALTK08-59': 'Severe geomagnetic storm (G4): Kp reached 8 by 00:08Z.',
      'ALTK09-8': 'Extreme geomagnetic storm (G5): Kp reached 9 by 11:39Z.',
      'WATA30-286': null, 'WATA50-100': null, 'WARPC0-124': null, // cancellations
      'WATA99-13': 'Severe geomagnetic storm (G4 or stronger) expected 20 January, minor (G1) 21 January.',
      'ALTPC0-58': 'Burst of high-energy solar protons since 15:52Z, a radiation storm can follow.',
      'SUMPC0-41': 'Burst of high-energy solar protons ended at 16:15Z.',
      'ALTPX1-368': 'Minor solar radiation storm (S1) since 16:15Z, HF paths over the poles can fade.',
      'WARPX1-632': 'Minor solar radiation storm (S1) expected until 12:00Z on 6 September.',
      'SUMPX1-134': 'Solar radiation storm ended at 21:35Z on 5 September after peaking at S1 (minor).',
      'ALTPX4-2': 'Severe solar radiation storm (S4) since 18:10Z, HF paths over the poles may be blacked out.',
      'SUMPX2-59': 'Solar radiation storm fell below S2 at 13:35Z on 20 January after peaking at S4 (severe).',
      'ALTPAV-8649': 'Satellite data available.',
    });
    // An event's summary takes the place of its alert or warning, but not of another flare's summary
    const ids = s.parseNotices(all).map((n) => n.id);
    assert.deepEqual(['SUMXM5-328', 'SUMX01-220', 'SUMSUD-303', 'SUMPX1-134', 'SUMPC0-41'].filter((id) => !ids.includes(id)), []);
    assert.deepEqual(['ALTXMF-543', 'WARSUD-259', 'ALTPX1-368', 'ALTPC0-58'].filter((id) => ids.includes(id)), []);
  });

  test('missing times, the turn of the year, a warning that starts later', () => {
    assert.equal(say('ALERT: X-Ray Flux exceeded M5'), 'X-ray flare reached M5 by 05:38Z.');
    assert.equal(say('WARNING: Geomagnetic K-index of 5 expected'), 'Minor geomagnetic storm (G1, Kp 5) expected.');
    assert.equal(say('WARNING: Geomagnetic K-index of 5 expected', 'Valid From: 2026 Dec 22 1800 UTC', 'Valid To: 2026 Dec 23 0600 UTC'),
      'Minor geomagnetic storm (G1, Kp 5) expected from 18:00Z to 06:00Z on 23 December.');
    const watch = 'WATCH: Geomagnetic Storm Category G2 Predicted', days = 'Dec 31:  G1 (Minor)   Jan 01:  G2 (Moderate)   Jan 02:  G2 (Moderate)';
    assert.equal(say(watch), 'Moderate geomagnetic storm (G2) expected.');
    assert.equal(say(watch, days), 'Moderate geomagnetic storm (G2) expected 1 and 2 January, minor (G1) 31 December.');
    assert.equal(s.readNotice(message(watch, days)).until, z('2027-01-03'));
  });

  test('something new keeps its headline, cleaned up', () => {
    assert.equal(say('ALERT: Coronal Dimming Seen By GOES-19 After CME'), 'Coronal dimming seen by GOES-19 after CME.');
    assert.equal(say('SUMMARY: CORONAL DIMMING \u0007 OBSERVED.'), 'Coronal dimming observed.');
    assert.ok(say(`ALERT: ${'long '.repeat(200)}`).length <= 300);
    assert.deepEqual([{}, message('ALERT:'), { issue_datetime: '2026-12-22 05:38:54', message: '' }].map(s.readNotice), [null, null, null]);
    assert.deepEqual(s.parseNotices([]), []);
    refuses(s.parseNotices, null, {}, [{ nothing: 1 }]);
  });
});

test('N0NBH’s ratings, recorded on 21 October 2026', () => {
  const xml = text('hamqsl.xml'), then = z('2026-10-21T20:00'), r = s.parseRatings(xml, then);
  assert.deepEqual(r.day, {
    '80m': 'Poor', '60m': 'Poor', '40m': 'Poor', '30m': 'Good', '20m': 'Good', '17m': 'Fair', '15m': 'Fair', '12m': 'Fair', '10m': 'Fair',
  });
  assert.deepEqual([r.night['60m'], r.night['20m'], r.night['10m'], r.noise], ['Fair', 'Good', 'Poor', 'S2-S3']);
  assert.deepEqual(r.vhf.map((v) => v.name).slice(0, 4), ['VHF Aurora Northern Hemisphere', 'E-Skip Europe', 'E-Skip North America', 'E-Skip Europe 6 m']);
  assert.equal(r.vhf[0].state, 'Band Closed');

  const gaps = s.parseRatings(xml.replace('time="day">Poor', 'time="day">').replace('S2-S3', 'No Report'), then);
  assert.deepEqual([gaps.day['40m'], gaps.day['20m'], gaps.noise], [undefined, 'Good', null]);
  assert.throws(() => s.parseRatings(xml, then + 2 * DAY), /^Error: not updated since 21 October$/);
  refuses(s.parseRatings, '', '<html>busy</html>');
});

describe('space(): one picture from many parts', () => {
  const at = NOW - 2 * MIN;
  const ok = (data, over = {}) => ({ data, at, freshMs: 20 * MIN, error: null, source: 'NOAA SWPC', ...over });
  const missing = (error = null) => ({ data: null, at: null, freshMs: 20 * MIN, error, source: 'NOAA SWPC' });
  const wind = { at: NOW - 4 * MIN, speed: 310, past: [[NOW - DAY - 5 * MIN, 300], [NOW - 10 * MIN, 305], [NOW - 5 * MIN, 310]] };
  const magnet = { at: NOW - 4 * MIN, bz: -2, bt: 3, past: [[NOW - 5 * MIN, -2]] };
  const parts = (over = {}) => ({
    kp: ok(s.parseKp(json('kp-1m.json'))),
    kpPast: ok(s.parseKpPast(json('kp-3h.json'))),
    kpNext: ok(s.parseKpNext(json('kp-forecast.json'))),
    wind: ok(wind),
    magnet: ok(magnet),
    xrays: ok(s.parseXrays(json('xrays.json'))),
    flares: ok(s.parseFlares(json('flares.json'))),
    scales: ok(s.parseScales(json('scales.json'))),
    power: ok(s.parsePower(text('hemi-power.txt'))),
    absorption: ok(s.parseAbsorption(text('drap.txt'))),
    flux: ok(s.parseFlux(json('f107.json'), NOW)),
    daily: ok(s.parseDaily(text('daily-solar.txt'))),
    chances: ok(s.parseChances(json('probabilities.json'))),
    ...over,
  });
  const names = Object.keys(parts());
  const all = (feed, list = names) => Object.fromEntries(list.map((n) => [n, feed]));
  const merge = (over) => s.mergeSpace(parts(over), NOW);

  test('everything there', () => {
    const { data, ...feed } = merge({ kp: ok({ value: 0, at: NOW - 2 * MIN }, { at: NOW }) });
    assert.deepEqual(feed, { at: NOW, freshMs: 15 * MIN, error: null, source: 'NOAA SWPC' });
    const { kpPast, kpNext, xrayPast, flares, ...rest } = data;
    assert.deepEqual(rest, {
      sfi: { value: 88, at: z('2026-12-22T22:00') }, ssn: { value: 27, at: z('2026-12-21T12:00') },
      kp: { value: 0, at: NOW - 2 * MIN }, ap: { value: 3, at: z('2026-12-22T12:00') },
      wind: { speed: 310, bz: -2, bt: 3, at: NOW - 4 * MIN },
      windPast: [{ t: NOW - 10 * MIN, speed: 305, bz: null }, { t: NOW - 5 * MIN, speed: 310, bz: -2 }],
      xray: { flux: 2.29e-7, cls: 'B2.2', at: z('2026-12-23T00:11') },
      chance: { m: [5, 5, 5], x: [1, 1, 1], proton: [1, 1, 1] }, scales: { r: 0, s: 0, g: 0 },
      auroraPower: { north: 14, south: 13, at: z('2026-12-23T00:15') }, absorbedMhz: 0,
    });
    assert.deepEqual([kpPast.length, kpPast[0].t, kpPast.at(-1).t], [23, z('2026-12-20T03:00'), z('2026-12-22T21:00')]);
    assert.deepEqual([kpNext[0].t, xrayPast.length, flares.length], [z('2026-12-23'), 4, 1]);
  });

  test('a part that never came is null or empty, not zero', () => {
    assert.deepEqual(merge(all(missing())), { data: null, at: null, freshMs: 15 * MIN, error: null, source: 'NOAA SWPC' });
    const { xray, xrayPast, ...rest } = merge({ ...all(missing()), xrays: parts().xrays }).data;
    assert.deepEqual([xray.cls, xrayPast.length], ['B2.2', 4]);
    assert.deepEqual(rest, {
      sfi: null, ssn: null, kp: null, ap: null, kpPast: [], kpNext: [],
      wind: { speed: null, bz: null, bt: null, at: null }, windPast: [], flares: [],
      chance: { m: [], x: [], proton: [] }, scales: { r: null, s: null, g: null }, auroraPower: null, absorbedMhz: null,
    });
  });

  test('an error shows only for parts that are failing and out of date', () => {
    const error = 'took too long to answer', old = { at: NOW - HOUR }, down = missing('could not be reached');
    assert.equal(merge({ wind: ok(wind, { error }) }).error, null);
    assert.equal(merge({ wind: ok(wind, old) }).error, null);
    assert.equal(merge({ wind: ok(wind, { ...old, error }) }).error, `solar wind speed: ${error}`);
    assert.equal(merge({ kp: missing(error), wind: down, magnet: down }).error,
      `Kp: ${error}; solar wind speed and solar wind field: could not be reached`);
    assert.equal(merge(all(down, names.slice(0, 5))).error, 'Kp, past Kp and 3 more: could not be reached');
    assert.equal(merge(all(down)).error, 'could not be reached');
  });

  test('figures without a time of their own go when they are old', () => {
    const shown = (made, fetched) => {
      const { scales, absorbedMhz } = merge({ scales: ok({ r: 0, s: 0, g: 2, at: made }, fetched), absorption: ok({ mhz: 9, at: made }, fetched) }).data;
      return [scales.g, absorbedMhz];
    };
    assert.deepEqual(shown(NOW - HOUR), [2, 9]);
    assert.deepEqual(shown(null), [2, 9]);
    assert.deepEqual(shown(NOW, { at: NOW - HOUR }), [null, null]);
    assert.deepEqual(shown(NOW - 3 * HOUR), [null, null]); // fetched just now, but stuck at the source
  });

  test('the next best source steps in, and a lagging instrument is not "now"', () => {
    const { data } = merge({ kp: ok({ value: 4, at: NOW - 5 * HOUR }), flux: missing(), magnet: ok({ ...magnet, at: NOW - 2 * HOUR }) });
    assert.deepEqual(data.kp, { value: 0.67, at: z('2026-12-23') });
    assert.deepEqual(data.sfi, { value: 84, at: z('2026-12-21T20:00') });
    assert.deepEqual(data.wind, { speed: 310, bz: null, bt: null, at: wind.at });
  });

  test('time moves on without a new answer', () => {
    const { data } = s.mergeSpace(parts(), z('2026-12-24T04:00'));
    assert.deepEqual([data.kpNext[0].t, data.chance.m], [z('2026-12-24T03:00'), [5, 5]]);
    assert.deepEqual([data.flares, data.xrayPast, data.windPast], [[], [], []]);
    assert.equal(s.mergeSpace(parts(), z('2026-12-22T23:30')).data.ap.at, z('2026-12-21T12:00')); // the 22nd isn't over yet
  });
});

test('the feeds: right file to right reader, and one dead source stays alone', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.mock.method(console, 'warn', () => {});
  const files = {
    'planetary_k_index_1m.json': text('kp-1m.json'),
    'noaa-planetary-k-index.json': text('kp-3h.json'),
    'noaa-planetary-k-index-forecast.json': text('kp-forecast.json'),
    'solar-wind-speed.json': '[{"proton_speed": 310, "time_tag": "2026-12-23T00:11:00Z"}]',
    'solar-wind-mag-field.json': '[{"bt": 3, "bz_gsm": 0, "time_tag": "2026-12-23T00:11:00Z"}]',
    'xrays-1-day.json': text('xrays.json'),
    'xrays-6-hour.json': text('xrays.json'),
    'xray-flares-7-day.json': text('flares.json'),
    'noaa-scales.json': text('scales.json'),
    'aurora-nowcast-hemi-power.txt': text('hemi-power.txt'),
    'drap_global_frequencies.txt': text('drap.txt'),
    'f107_cm_flux.json': text('f107.json'),
    'daily-solar-indices.txt': text('daily-solar.txt'),
    'solar_probabilities.json': text('probabilities.json'),
    '27-day-outlook.txt': text('outlook.txt'),
    'alerts.json': text('alerts.json'),
    'ovation_aurora_latest.json': text('ovation.json'),
  };
  const asked = [], broken = {};
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    const file = url.split('/').at(-1), known = headers['if-none-match'];
    asked.push({ file, known });
    if (known && !broken[file]) return new Response(null, { status: 304 });
    const body = broken[file] ?? files[file];
    return body ? new Response(body, { headers: { etag: '"1"' } }) : new Response('gone', { status: 404 });
  });
  const keys = feedStatus().map((f) => f.key), all = () => Promise.all(keys.map(refresh));
  const xrayFiles = () => asked.splice(0).map((a) => a.file).filter((file) => file.startsWith('xrays'));
  await all();

  const { data, error } = s.space();
  assert.deepEqual([error, data.sfi.value, data.ap.value, data.xray.cls, data.windPast.length], [null, 88, 3, 'B2.2', 1]);
  assert.deepEqual(data.wind, { speed: 310, bz: 0, bt: 3, at: z('2026-12-23T00:11') });
  assert.equal(s.outlook().data[0].day, z('2026-12-23'));
  assert.deepEqual(s.notices().data.map((n) => n.id), ['WATA20-1146']);
  assert.equal(s.aurora().data.rows, 91);
  assert.deepEqual([s.ratings().data, s.ratings().error], [null, 'answered with error 404']);

  // "Not modified" confirms what we have; after the first time the short X-ray file is enough
  assert.deepEqual(xrayFiles(), ['xrays-1-day.json']);
  t.mock.timers.tick(HOUR);
  await all();
  assert.deepEqual([s.space().at, s.space().error], [NOW + HOUR, null]);
  assert.deepEqual(xrayFiles(), ['xrays-6-hour.json']);

  // An answer that can't be read keeps the old data and is asked for in full next time, not "confirmed" by a 304
  broken['noaa-scales.json'] = '{"0": {}}';
  t.mock.timers.tick(HOUR);
  await refresh('space.scales');
  delete broken['noaa-scales.json'];
  assert.match(s.space().error, /^NOAA scales: answer had no scales$/);
  assert.equal(s.space().data.scales.g, null);
  await refresh('space.scales');
  assert.deepEqual([asked.at(-1).known, s.space().error], [undefined, null]);
});

describe('pictures of the sun', () => {
  const jpeg = { buf: Buffer.from('ffd8ffe000104a464946', 'hex'), type: 'text/html' };

  test('only real pictures get through', () => {
    assert.deepEqual(s.parsePicture(jpeg), { buf: jpeg.buf, type: 'image/jpeg' });
    for (const bad of ['<svg onload="x">', '<html>', '']) {
      assert.throws(() => s.parsePicture({ buf: Buffer.from(bad), type: 'image/jpeg' }), /^Error: answer had no picture$/);
    }
  });

  test('one request for everybody, for 15 minutes; the old one while the source is down', async (t) => {
    t.mock.method(console, 'warn', () => {});
    let now = NOW, asked = 0, answer = async () => ({ buf: jpeg.buf, type: 'image/jpeg' });
    const picture = s.pictureCache((kind) => { asked++; return answer(kind); }, () => now);

    const [a, b] = await Promise.all([picture('0193'), picture('0193')]);
    assert.deepEqual([a, b, asked], [{ buf: jpeg.buf, type: 'image/jpeg', at: NOW }, a, 1]);
    now += 14 * MIN;
    assert.deepEqual([(await picture('0193')).at, asked], [NOW, 1]);

    now += 2 * MIN;
    answer = async () => { throw new Error('HTTP 503'); };
    assert.deepEqual([(await picture('0193')).at, (await picture('0193')).at, asked], [NOW, NOW, 2]); // then a minute's rest
    assert.equal(await picture('0304'), null);

    now += 2 * MIN;
    answer = async () => { throw new NotModified(); };
    assert.equal((await picture('0193')).at, now);
  });

  test('the last picture outlives a restart, but not half a day', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const awake = setInterval(() => {}, 1000); // waiting for a slow answer doesn't keep the process alive by itself
    t.after(() => clearInterval(awake));
    let now = NOW, answer = async () => ({ buf: jpeg.buf, type: 'image/jpeg' });
    const disk = new Map(), shelf = { get: async (kind) => disk.get(kind) ?? null, put: async (kind, buf) => void disk.set(kind, { buf, type: 'image/jpeg', at: now }) };
    const start = () => s.pictureCache((kind) => answer(kind), () => now, shelf, 20);
    assert.equal((await start()('0193')).at, NOW);

    answer = async () => { throw new Error('HTTP 503'); };
    now += HOUR;
    assert.equal((await start()('0193')).at, NOW);
    now += 12 * HOUR;
    assert.equal(await start()('0193'), null, 'that is no longer the sun of now');
    now = NOW - HOUR;
    assert.equal(await start()('0193'), null, 'from the future');

    // An answer that takes long: the old picture first, the new one the next time
    now = NOW + 20 * MIN;
    let send;
    answer = () => new Promise((ok) => { send = () => ok({ buf: jpeg.buf, type: 'image/jpeg' }); });
    const picture = start();
    assert.equal((await picture('0193')).at, NOW);
    send();
    await new Promise(setImmediate);
    assert.equal((await picture('0193')).at, now);
  });

  test('the second source steps in for the camera, not for the magnetic instrument', async (t) => {
    const asked = [], up = new Set(['sdowww.lmsal.com']);
    t.mock.method(globalThis, 'fetch', async (url) => { const { host, pathname } = new URL(url); asked.push(host + pathname); return up.has(host) ? new Response(jpeg.buf) : new Response('busy', { status: 503 }); });
    assert.deepEqual(await s.loadPicture('0193'), { buf: jpeg.buf, type: 'image/jpeg' });
    assert.deepEqual(asked, ['sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0193.jpg', 'sdowww.lmsal.com/sdomedia/SunInTime/mostrecent/t0193.jpg']);
    await assert.rejects(s.loadPicture('HMIB'), /HTTP 503/);
    assert.equal(asked.length, 3);
    up.clear();
    await assert.rejects(s.loadPicture('0171'), /HTTP 503/);
    up.add('sdo.gsfc.nasa.gov'); asked.length = 0;
    await s.loadPicture('0193');
    assert.equal(asked.length, 1);
  });

  test('a disk that is full costs nobody the picture', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const shelf = { get: async () => null, put: async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); } };
    assert.equal((await s.pictureCache(async () => ({ buf: jpeg.buf, type: 'image/jpeg' }), () => NOW, shelf)('0193')).at, NOW);
    assert.match(warn.mock.calls[0].arguments[0], /could not save \(ENOSPC\)/);
  });

  test('nothing but the five kinds is ever asked for', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('should not be called'); });
    for (const kind of ['0094', '../0193', '', undefined, '__proto__']) assert.equal(await s.sunImage(kind), null);
    assert.equal(fetch.mock.callCount(), 0);
  });
});
