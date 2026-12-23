// Who is on the air: reading the five sources, and making one spot out of many reports.
import { test, describe, before, beforeEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(os.tmpdir(), 'spots-'));
process.env.HAMCLOCK_CACHE_DIR = folder;
const { addReports, cleanComment, gridPoint, guessMode, mergeReports, parseHamqth, parsePota, parseSota, parseSpothole, parseWwff, spotholeUrl, spots } = await import('../src/feeds/spots.js');
const { feedStatus, refresh } = await import('../src/feeds/core.js');
after(() => rmSync(folder, { recursive: true, force: true }));

const MIN = 60_000, HOUR = 60 * MIN;
const text = (name) => readFileSync(new URL(`./fixtures/dx-${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(text(`${name}.json`));
const real = json('spothole');
const NOW = 1_797_987_460_000; // just after the newest report in it
const merged = (raw, now = NOW) => mergeReports(parseSpothole(raw, now), now);
const find = (list, call, more = () => true) => list.filter((s) => s.call === call && more(s));

/** A cluster report as Spothole sends it, `ago` minutes old. */
const row = (call, khz, ago = 1, more = {}) => ({
  dx_call: call, freq: khz * 1000, time: (NOW - ago * MIN) / 1000, received_time: (NOW - ago * MIN) / 1000 + 5, de_call: 'W3LPL', comment: '', mode: 'SSB',
  mode_source: 'BANDPLAN', activities: [], activity_refs: [], qrt: false, from_skimmer: false, source: 'Cluster', dx_location_source: 'DXCC', ...more,
});
const park = (call, khz, ago, more = {}, programme = 'POTA', id = 'US-0001') => row(call, khz, ago, {
  source: programme, mode_source: 'SPOT', mode: 'CW', activities: [programme], dx_location_source: 'SPOT', dx_latitude: 40, dx_longitude: -80,
  activity_refs: [{ activity: programme, id, name: `Place ${id}`, latitude: 40, longitude: -80 }], ...more,
});

describe('a real hour from Spothole', () => {
  const list = merged(real);

  test('one entry per station, newest first, with every field filled in', () => {
    assert.deepEqual(list.map((s) => s.t), list.map((s) => s.t).toSorted((a, b) => b - a));
    assert.equal(new Set(list.map((s) => s.id)).size, list.length);
    assert.deepEqual(find(list, 'VP8TAA'), [{
      id: 'VP8TAA-30m-cw-dx', kind: 'dx', call: 'VP8TAA', khz: 10118, band: '30m', mode: 'CW', modeGuessed: true, t: 1797987360000, entity: 'Falkland Islands', dxcc: 141, rank: null,
      region: 'sa', lat: -51.63, lon: -58.72, exact: false, by: 'JH1GEX', byLat: 35.4, byLon: 138.7, spotters: 3, ref: null, refName: null, comment: 'coming through NNW',
    }]);
  });

  test('an activator and the copy of the same spot on another site are one', () => {
    const [s, ...rest] = find(list, 'KD2YIO');
    assert.equal(rest.length, 0);
    assert.deepEqual([s.kind, s.ref, s.refName, s.mode, s.modeGuessed, s.exact, s.lat, s.spotters], ['pota', 'US-8069', 'Genesee Valley Greenway State Park and 1 more', 'FT8', false, true, 43.1058, 1]);
    assert.equal(s.comment, '2-fer: US-8069 US-6532', 'what a person wrote, not the receiver');
    const [reserve] = find(list, 'VA2XMS');
    assert.deepEqual([reserve.kind, reserve.ref, reserve.t], ['wwff', 'VEFF-0049', 1797986520000], 'cluster and WWFF together, newest time');
    assert.deepEqual(find(list, 'NX9T').map((x) => [x.kind, x.ref]), [['pota', 'US-9513']], 'the park was only in the comment');
    assert.equal(find(list, 'ZL1BYZ')[0].ref, 'ZL1/AK-027');
  });

  test('left out: not a call, a beacon, gone home, a program posting all it decodes', () => {
    for (const call of ['WQNV', 'N8PUM/B', 'W2S', 'KD4UWU', 'R8CKD', 'WD4AMC', 'KD1ACD']) assert.equal(find(list, call).length, 0, call);
  });

  test('positions: a locator counts when it can be true', () => {
    const [sc] = find(list, 'W1AW/4SC'); // the source puts this one in Sri Lanka
    assert.deepEqual([sc.entity, sc.exact, sc.lat], ['United States', false, 34.5]);
    const [un] = find(list, '4U1UN'); // "FN30<>EM84": New York, heard in Georgia
    assert.deepEqual([un.exact, un.lat, un.lon], [true, 40.5, -73]);
    const [ship] = find(list, 'RA0LQ/MM'); // "TU LG44"
    assert.deepEqual([ship.entity, ship.dxcc, ship.exact, ship.lat, ship.lon], [null, null, true, -25.5, 49]);
  });
});

describe('merging', () => {
  test('same station, band and kind of mode: one entry, each spotter counted once', () => {
    const list = merged([row('DL1ABC', 14200, 3), row('DL1ABC', 14201, 2, { de_call: 'K1TTT' }), row('DL1ABC/P', 14201, 1, { de_call: 'K1TTT-2' }), row('DL1ABC', 14020, 4), row('DL1ABC', 21250, 4)]);
    assert.deepEqual(list.map((s) => [s.id, s.khz, s.spotters]), [['DL1ABC-20m-voice-dx', 14201, 2], ['DL1ABC-15m-voice-dx', 21250, 1], ['DL1ABC-20m-cw-dx', 14020, 1]]);
  });

  test('after a move the newest frequency wins, and an old remark stays behind', () => {
    const [s] = merged([row('DL1ABC', 14200, 9, { comment: 'up 5' }), row('DL1ABC', 14250, 2, { de_call: 'K1TTT' })]);
    assert.deepEqual([s.khz, s.t, s.comment, s.by, s.spotters], [14250, NOW - 2 * MIN, '', 'K1TTT', 2]);
  });

  test('W1AW/0 and W1AW/9 are different stations', () => {
    assert.equal(merged([row('W1AW/0', 14250), row('W1AW/9', 14250)]).length, 2);
  });

  test('a stated mode beats the band plan for everybody on that frequency', () => {
    const list = merged([row('DL1ABC', 14060, 1), row('DL1ABC', 14060.5, 5, { mode: 'FT8', mode_source: 'SPOT' })]);
    assert.deepEqual(list.map((s) => [s.mode, s.modeGuessed, s.khz]), [['FT8', false, 14060]]);
  });

  test('a station in two programmes is listed once for each; others don\'t add an entry', () => {
    const list = merged([park('K1ABC', 14062, 3), park('K1ABC', 14062, 2, {}, 'WWFF', 'KFF-0001'), park('K1ABC', 14062, 1, {}, 'GMA', 'US-NY-1'), row('K1ABC', 14062, 1, { de_call: 'DL1ABC' })]);
    assert.deepEqual(list.map((s) => [s.kind, s.ref, s.t, s.spotters]).sort(), [['pota', 'US-0001', NOW - MIN, 2], ['wwff', 'KFF-0001', NOW - MIN, 2]]);
    assert.deepEqual(merged([park('K1ABC', 14062, 3, {}, 'WWBOTA', 'B/US-0001')]).map((s) => [s.kind, s.ref]), [['other', 'B/US-0001']]);
  });

  test('labels that are not a programme leave a DX spot a DX spot', () => {
    assert.equal(merged([row('DL1ABC', 14200, 1, { activities: ['Contest', 'DOK'], activity_refs: [{ activity: 'DOK', id: 'F23', name: null }] })])[0].kind, 'dx');
  });

  test('a reference in a comment, and what only looks like one', () => {
    const what = (comment) => { const [s] = merged([row('DL1ABC', 14200, 1, { comment })]); return [s.kind, s.ref]; };
    assert.deepEqual(what('DE-0123 5w'), ['pota', 'DE-0123']);
    assert.deepEqual(what('GM/SS-123 qrp'), ['sota', 'GM/SS-123']);
    assert.deepEqual(what('DLFF-0123'), ['wwff', 'DLFF-0123']);
    for (const text of ['castle DL-01234', 'bunker B/GB-0123', 'IOTA EU-057', 'my IC-7300']) assert.deepEqual(what(text), ['dx', null], text);
    assert.equal(merged([park('K1ABC', 14062, 1, { comment: 'Beacon Rock' })]).length, 1);
  });

  test('goodbye: the entry goes, and comes back with a newer report', () => {
    const bye = (ago) => park('K1ABC', 14062, ago, { comment: 'QRT tnx all' });
    assert.equal(merged([park('K1ABC', 14062, 9), park('K1ABC', 7032, 8), bye(5)]).length, 0, 'an activator leaves all bands');
    assert.deepEqual(merged([park('K1ABC', 14062, 9), bye(5), park('K1ABC', 7032, 1)]).map((s) => s.band), ['40m']);
    const event = [row('GB1XMS', 7150, 9), row('GB1XMS', 14250, 9), row('GB1XMS', 7150, 2, { comment: 'QRT on 40' })];
    assert.deepEqual(merged(event).map((s) => s.band), ['20m'], 'a special event has other operators');
    for (const comment of ['QRT in 10 min', 'QRT 2200z', 'QRT?', 'qrt soon', 'last hour before QRT']) assert.equal(merged([row('GB1XMS', 7150, 2, { comment })]).length, 1, comment);
  });

  test('nothing older than an hour, and a clock slightly ahead is forgiven', () => {
    const list = merged([row('DL1ABC', 14200, 61), row('DL2ABC', 14200, 59), row('DL3ABC', 14200, -2), row('DL4ABC', 14200, -30)]);
    assert.deepEqual(list.map((s) => [s.call, s.t]), [['DL3ABC', NOW], ['DL2ABC', NOW - 59 * MIN]]);
    const kept = parseSpothole([row('DL1ABC', 14200, 50)], NOW);
    assert.equal(mergeReports(kept, NOW + 11 * MIN).length, 0);
    assert.equal(addReports(kept, [], NOW + 11 * MIN).length, 0);
  });

  test('kept reports: each once, however often it is sent', () => {
    const twice = addReports(addReports(null, parseSpothole(real, NOW), NOW), parseSpothole(real, NOW), NOW);
    assert.equal(twice.length, addReports([], parseSpothole(real, NOW), NOW).length);
    assert.deepEqual(mergeReports(JSON.parse(JSON.stringify(twice)), NOW), merged(real), 'the same after a trip to the disk');
  });

  test('a crowded hour: 400 at most, the activators among them', () => {
    const raw = Array.from({ length: 700 }, (_, i) => row(`DL${i % 10}A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, 14200, i / 100));
    const list = merged([...raw, park('K1ABC', 14062, 50)]);
    assert.equal(list.length, 400);
    assert.equal(list.at(-1).call, 'K1ABC');
  });

  test('junk and tests are skipped one by one', () => {
    const list = merged([null, 7, {}, row('', 14200), row('N0CALL', 14200), row('DL1ABC', 0), row('DL1ABC', NaN), row('DL1ABC', 14200, NaN), row('DL1ABC', 14200, 1, { comment: 'test spot, please ignore' }),
      park('K1ABC', 14062, 1, { comment: 'Test' }), park('K1ABC', 14062, 1, {}, 'POTA', 'K-TEST'), row('4U1UN', 14100), row('DL1ABC', 14060, 1, { comment: 'WSPR' }),
      row('DL1ABC', 14200, 1, { from_skimmer: true }), row('DL5ABC', 14025, 1, { comment: 'CQ TEST' })]);
    assert.deepEqual(list.map((s) => s.call), ['DL5ABC'], 'in a contest TEST is what people call');
  });

  test('one signal report is a tip, four in an hour are a program', () => {
    const heard = (n) => ['SP6URP', 'MW7RHR', 'Z31R', 'RV9XV'].slice(0, n).map((call, i) => row(call, 7075.1, i + 1, { comment: `FT8 -1${i} dB`, de_call: 'SV9MBH' }));
    assert.equal(merged(heard(3)).length, 3);
    assert.equal(merged(heard(4)).length, 0);
    assert.equal(merged([...heard(4), row('Z31R', 7075, 5, { de_call: 'K1TTT' })]).length, 1, 'what others report stays');
  });

  test('an unknown prefix: the source\'s country is better than none', () => {
    assert.equal(merged([row('X5ABC', 14200, 1, { dx_dxcc_id: 296 })])[0].entity, 'Serbia');
    assert.equal(merged([row('X5ABC/MM', 14200, 1, { dx_dxcc_id: 296 })])[0].entity, null);
  });
});

describe('the other sources', () => {
  const at = Date.UTC(2026, 11, 23, 0, 20);

  test('HamQTH, also with its own separator inside a comment', () => {
    const list = parseHamqth(text('hamqth.txt'), at);
    assert.deepEqual(list.map((r) => [r.call, r.khz, r.by, r.mode, r.t]).slice(0, 3), [
      ['OY9JD', 3573, 'XE2X', 'FT8', Date.UTC(2026, 11, 23, 0, 17)], ['TI5RR', 14076, 'W6YXY', undefined, Date.UTC(2026, 11, 23, 0, 17)], ['VA2XMS', 7279, 'VE2PIJ', undefined, Date.UTC(2026, 11, 23, 0, 16)]]);
    const [r] = parseHamqth('K1TTW^7074.0^W1AW/1VT^cq ^ up 2^0016 2026-12-23^L^E^NA^40M^United States^291', at);
    assert.deepEqual([r.call, r.comment, r.dxcc], ['W1AW/1VT', 'cq up 2', 291]);
  });

  test('POTA times are UTC wherever this runs', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
        process.env.TZ = tz;
        assert.equal(new Date(at).getTimezoneOffset(), { 'America/Los_Angeles': 480, 'Asia/Tokyo': -540, UTC: 0 }[tz], 'the zone is in force');
        const list = parsePota(json('pota'), at);
        assert.equal(list.length, 5, tz);
        assert.equal(list.find((r) => r.call === 'K4DSX').t, Date.UTC(2026, 11, 23, 0, 17, 2), tz);
        assert.equal(parseHamqth(text('hamqth.txt'), at)[0].t, Date.UTC(2026, 11, 23, 0, 17), tz);
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  test('POTA: gone home, and the receiver that heard it', () => {
    const list = mergeReports(parsePota(json('pota'), at), at);
    assert.deepEqual(list.map((s) => s.call), ['K4DSX', 'K5MGY', 'AE0MM', 'KC5JEC'], 'K8PJ said QRT');
    assert.deepEqual([list[2].by, list[2].mode, list[2].ref, list[2].exact], ['KM3T', 'CW', 'US-12377', true]);
    assert.equal(parsePota([{ ...json('pota')[1], invalid: 1 }, json('pota')[2]], at).length, 1);
  });

  test('SOTA in MHz, a row without a frequency, and the retired address', () => {
    const list = mergeReports(parseSota(json('sota'), at), at);
    assert.deepEqual(list.map((s) => [s.call, s.khz, s.mode, s.ref, s.refName]), [['W6BFT', 146550, 'FM', 'W6/CT-150', '4202'], ['JA4RQO/4', 7013.5, 'CW', 'JA/SN-128', 'Dakesan']]);
    assert.throws(() => parseSota(json('sota-retired'), at), /unknown form/);
    const [first] = json('sota');
    assert.equal(mergeReports(parseSota([{ ...first, type: 'QRT', timeStamp: '2026-12-23T00:19:30Z' }, first], at), at).length, 0);
    assert.deepEqual(parseSota([{ ...first, type: 'TEST' }], at), []);
  });

  test('WWFF', () => {
    const list = mergeReports(parseWwff(json('wwff'), at), at);
    assert.deepEqual(list.map((s) => [s.call, s.kind, s.ref, s.refName]), [['VA2XMS', 'wwff', 'VEFF-0049', 'Lac Saint-Pierre Biosphere Reserve'], ['K3CBK', 'wwff', 'KFF-2549', 'Percy E Quin']]);
  });

  test('another shape is an error in plain words, a quiet hour is not', () => {
    for (const parse of [parseSpothole, parsePota, parseSota, parseWwff]) {
      for (const x of [null, 'busy', { error: 'busy' }, [{ a: 1 }, 'b']]) assert.throws(() => parse(x, at), /^Error: the \w+ .*had an unknown form$/);
      assert.deepEqual(parse([], at), []);
    }
    assert.throws(() => parseHamqth('', at), /empty/);
    assert.throws(() => parseHamqth('<html>\n<b>busy</b>', at), /unknown form/);
  });
});

describe('modes', () => {
  test('by frequency', () => {
    const table = [[1840, 'FT8'], [3573, 'FT8'], [3575.5, 'FT8'], [7025, 'CW'], [7041, 'DIGI'], [7047.5, 'FT4'], [7074, 'FT8'], [7180, 'SSB'], [10110, 'CW'], [10136.8, 'FT8'], [10140, 'FT4'],
      [14025, 'CW'], [14071, 'DIGI'], [14076, 'FT8'], [14080, 'FT4'], [14195, 'SSB'], [14230, 'SSTV'], [18100, 'FT8'], [18104, 'FT4'], [21074, 'FT8'], [24915, 'FT8'], [28074, 'FT8'], [28500, 'SSB'],
      [29050, 'AM'], [29600, 'FM'], [50110, 'SSB'], [50313, 'FT8'], [144174, 'FT8'], [145500, 'FM'], [5405, null], [222100, null], [28200, null], [0, null], [NaN, null]];
    for (const [khz, mode] of table) assert.equal(guessMode(khz), mode, String(khz));
  });

  test('by country: American voice starts further up, Japan has its own FT8 channel', () => {
    assert.deepEqual([7052, 7180, 14130, 14200, 21150].map((f) => guessMode(f, 291)), ['CW', 'SSB', null, 'SSB', null]);
    assert.deepEqual([7041, 7052].map((f) => guessMode(f, 339)), ['FT8', 'SSB']);
  });

  test('as written by people', () => {
    const mode = (comment, khz = 14200, more = {}) => { const [s] = merged([row('DL1ABC', khz, 1, { comment, ...more })]); return `${s.mode}${s.modeGuessed ? '?' : ''}`; };
    assert.equal(mode('FT-8 1 trace', 14060), 'FT8');
    assert.equal(mode('EME JT65B', 144120), 'JT65');
    assert.equal(mode('LO93LK<MS>KO85 MSK144 +1 dB', 144360, { mode: 'DATA', mode_source: 'COMMENT' }), 'MSK144');
    assert.equal(mode('nice usb signal', 14060), 'SSB');
    assert.equal(mode('tnx FM Ohio'), 'SSB?');
    assert.equal(mode('FM', 29600), 'FM');
    assert.equal(mode('up early this AM'), 'SSB?');
    assert.equal(mode('hell of a signal'), 'SSB?');
    assert.equal(mode('', 14085, { mode: 'DATA', mode_source: 'SPOT' }), 'DIGI');
    assert.equal(mode('', 14074, { mode: 'DATA', mode_source: 'SPOT' }), 'FT8?');
    assert.equal(mode('', 14200, { mode: 'USB', mode_source: 'SPOT' }), 'SSB');
  });
});

describe('comments and places', () => {
  test('no addresses, links or tricks, one line, 120 characters', () => {
    assert.equal(cleanComment('  tnx\tQSO \u0007 me@example.com  https://example.com/x?y=1 www.example.com qrz.example.com/db/K1ABC 73\n'), 'tnx QSO 73');
    assert.equal(cleanComment('[PARC-Feed · POTA US-8069] RBN -20 dB'), 'RBN -20 dB');
    assert.equal(cleanComment('5/9 59+20 14.205/14.210 \u202egnp.exe'), '5/9 59+20 14.205/14.210 gnp.exe');
    assert.equal(cleanComment('x'.repeat(500)).length, 120);
    assert.ok(cleanComment('😀'.repeat(200)).length <= 120 && cleanComment('😀'.repeat(200)).isWellFormed());
    assert.equal(cleanComment(null), '');
    assert.equal(cleanComment(`${' '.repeat(499)}😀`), '');
  });

  test('a hostile comment costs no time', () => {
    const start = performance.now();
    for (const bit of ['@', 'a@', 'a.', 'a', '-', ' ', '[ pota ', 'www.', 'a@b.c ']) assert.ok(cleanComment(bit.repeat(200_000)).length <= 120);
    assert.ok(performance.now() - start < 500, 'two thousand "@" once took four seconds');
  });

  test('locators', () => {
    assert.deepEqual(gridPoint('FN31'), [41.5, -73]);
    assert.deepEqual(gridPoint('JO65HA').map((x) => Math.round(x * 100) / 100), [55.02, 12.63]);
    const where = (call, comment, by = 'W3LPL') => { const [s] = merged([row(call, 50313, 1, { comment, de_call: by })]); return s.exact ? [s.lat, s.lon] : null; };
    assert.deepEqual(where('DL1ABC', 'JO31<TR>FM19'), [51.5, 7]);
    assert.deepEqual(where('DL1ABC', 'FM19<TR>JO31'), [51.5, 7]);
    assert.deepEqual(where('DL1ABC', 'JO31 tnx'), [51.5, 7]);
    assert.equal(where('DL1ABC', 'heard in FM19'), null);
    assert.equal(where('DL1ABC', 'RR73'), null);
    assert.equal(where('DL1ABC', 'QF22 oops'), null, 'Melbourne is not in Germany');
    // Both in France, where the calls don't tell who is where: the spotter's comes first
    assert.deepEqual(where('F5SHG', 'IN88IJ<TR>JN05UG 52 mci Lauren', 'F6DBI')?.map(Math.round), [45, 2]);
    assert.equal(where('F6DBI', '51 en JN05UG mci QSO Sylvain', 'F5SHG'), null);
    assert.equal(where('F6DBI', 'JN05 51', 'F5SHG'), null);
  });
});

describe('asking', () => {
  // Each source answers from here, or fails when its answer is missing
  let answers, asked, clock;
  const T = NOW + 5000;
  const hosts = { 'spothole.app': 'spothole', 'www.hamqth.com': 'hamqth', 'api.pota.app': 'pota', 'api-db2.sota.org.uk': 'sota', 'spots.wwff.co': 'wwff' };
  const backups = ['hamqth', 'pota', 'sota', 'wwff'], poll = () => Promise.all(backups.map((k) => refresh(`spots.${k}`)));
  const later = (ms) => { clock += ms; mock.timers.setTime(clock); };
  before(() => {
    clock = T;
    mock.timers.enable({ apis: ['Date'], now: T });
    mock.method(console, 'warn', () => {});
    mock.method(globalThis, 'fetch', async (url) => {
      const host = hosts[new URL(url).host];
      asked.push(host === 'spothole' ? new URL(url) : host);
      if (answers[host] === undefined) throw new TypeError('fetch failed');
      return new Response(typeof answers[host] === 'string' ? answers[host] : JSON.stringify(answers[host]));
    });
  });
  beforeEach(() => { asked = []; });
  after(() => { mock.timers.reset(); mock.restoreAll(); });

  test('before the first answer there is nothing, and no error either', () => {
    assert.deepEqual(spots(T), { data: null, at: null, freshMs: 5 * MIN, error: null, source: 'Spothole' });
  });

  test('first the last hour, then only what is new; the other sources rest', async () => {
    answers = { spothole: real };
    await refresh('spots.spothole');
    const first = asked[0].searchParams;
    assert.equal(first.get('received_since'), String(Math.floor((T - HOUR) / 1000)));
    assert.ok(Number(first.get('limit')) <= 2000 && first.get('fields').includes('activity_refs') && !/RBN|APRS/.test(first.get('source')));
    const feed = spots(clock);
    assert.deepEqual([feed.source, feed.error, feed.at], ['Spothole', null, T]);
    assert.deepEqual(feed.data, merged(real, T));

    later(75_000);
    answers = { spothole: [row('DL1ABC', 14200, -1)] };
    await refresh('spots.spothole');
    assert.equal(asked[1].searchParams.get('received_since'), '1797987396', 'a second before the newest one it had');
    assert.deepEqual(spots(clock).data.map((s) => s.call), ['DL1ABC', ...merged(real, clock).map((s) => s.call)]);
    asked = [];
    await poll();
    assert.deepEqual(asked, []);
    assert.ok(feedStatus().filter((f) => backups.some((k) => f.key === `spots.${k}`)).every((f) => f.source.endsWith('(standing by)') && !f.error));
  });

  test('a restart finds the last hour on disk', () => {
    const { data } = JSON.parse(readFileSync(path.join(folder, 'spots.spothole.json'), 'utf8'));
    assert.deepEqual(mergeReports(data.reports, T), merged(real, T));
    assert.equal(spotholeUrl(data.seen, T + 2 * HOUR).includes(`since=${Math.floor((T + HOUR) / 1000)}&`), true, 'and never asks for more than an hour');
  });

  test('when it fails it is left alone for a minute, and the others are asked', async () => {
    later(75_000);
    answers = { pota: json('pota').map((s) => ({ ...s, spotTime: new Date(clock - MIN).toISOString().slice(0, 19) })), sota: [], wwff: [], hamqth: text('hamqth.txt') };
    await refresh('spots.spothole');
    assert.equal(spots(clock).error, 'could not be reached');
    assert.equal(spots(clock).source, 'Spothole');
    later(30_000);
    await refresh('spots.spothole');
    assert.equal(asked.length, 1, 'half a minute later it is not asked again');
    await poll();
    assert.deepEqual(asked.slice(1).sort(), backups);
    const feed = spots(clock);
    assert.deepEqual([feed.source, feed.error, feed.at], ['HamQTH, POTA, SOTA, WWFF', null, clock]);
    assert.ok(find(feed.data, 'K5MGY').length && find(feed.data, 'DL1ABC').length, 'what we had stays, what is new comes in');
  });

  test('one of the others failing too is said, with its name', async () => {
    delete answers.hamqth;
    later(6 * MIN);
    await poll();
    const feed = spots(clock);
    assert.deepEqual([feed.source, feed.error], ['POTA, SOTA, WWFF', 'HamQTH could not be reached']);
  });

  test('a different answer from the source counts as a failure', async () => {
    answers.spothole = { detail: 'version 3 has ended' };
    await refresh('spots.spothole');
    assert.equal(asked.length, 1);
    assert.equal(feedStatus().find((f) => f.key === 'spots.spothole').error, 'the spot list had an unknown form');
  });

  test('when it is back, it is enough again', async () => {
    later(11 * MIN);
    answers = { spothole: [row('DL1ABC', 14200, (NOW - clock) / MIN + 1)] };
    await refresh('spots.spothole');
    await poll();
    assert.equal(asked.length, 1);
    assert.deepEqual([spots(clock).source, spots(clock).error, spots(clock).at], ['Spothole', null, clock]);
  });

  test('ten minutes without anything new means it is stuck', async () => {
    answers = { spothole: [] };
    later(9 * MIN);
    await refresh('spots.spothole');
    assert.equal(spots(clock).error, null);
    later(2 * MIN);
    await refresh('spots.spothole');
    assert.equal(spots(clock).error, 'nothing new for ten minutes');
  });

  test('rare countries carry their rank, and stay DX in a smaller programme', async () => {
    mock.method(globalThis, 'fetch', async () => new Response(text('wanted.json')));
    await refresh('dxcc.wanted');
    const list = merged([row('3Y0J', 14200, 1), park('VP6A', 14210, 1, { dx_latitude: -24.7, dx_longitude: -124.8 }, 'IOTA', 'OC-182'), park('DL1ABC', 14220, 1, {}, 'IOTA', 'EU-057')]);
    const ranks = Object.fromEntries(list.map((s) => [s.call, [s.kind, s.rank !== null && s.rank <= 150, s.ref]]));
    assert.deepEqual(ranks, { '3Y0J': ['dx', true, null], VP6A: ['dx', true, 'OC-182'], DL1ABC: ['other', false, 'EU-057'] });
  });
});
