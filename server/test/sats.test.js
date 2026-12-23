// Orbits, reports, and which satellites are worth listing.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linesFrom, listSats, parseActivity, parseBulletin, parseTle, sats } from '../src/feeds/sats.js';

const DAY = 86_400_000;
const file = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 11, 23, 0, 55); // when the samples were taken
const tleText = file('sat-elements.txt'), records = JSON.parse(file('sat-bulletin.json')), reports = JSON.parse(file('sat-summary.json'));
const tle = parseTle(tleText), gp = parseBulletin(records), day = parseActivity(reports);
const digit = (line) => [...line.slice(0, 68)].reduce((n, c) => n + (c === '-' ? 1 : Number(c) || 0), 0) % 10;

describe('orbits in two lines', () => {
  test('a real file', () => {
    assert.equal(Object.keys(tle).length, 35);
    const { name, line1, line2, epoch } = tle[7530];
    assert.deepEqual([name, line1.slice(0, 32), line2.slice(0, 16)], ['AO-07', '1 07530U 74089B   26356.29474323', '2 07530 101.9845']);
    // Day 356.29474323 is 22 December, 7:04:25.8
    assert.ok(Math.abs(epoch - Date.UTC(2026, 11, 22, 7, 4, 25, 815)) < 2);
  });

  test('damaged lines are left out, the rest stays', () => {
    const [name, a, b] = tleText.split('\n').slice(0, 3);
    const broken = [
      [a.replace('U 98067A', 'U 98068A'), b], [a, b.slice(0, 40)], [a, b.replace(/^2 25544/, '2 25545')], ['', b],
    ];
    for (const lines of broken) {
      const found = parseTle([name, ...lines, ...tleText.split('\n').slice(3)].join('\r\n'));
      assert.equal(found[25544], undefined);
      assert.equal(Object.keys(found).length, 34);
    }
  });

  test('half a file is an error, so that the last good one stays', () => {
    for (const text of ['', null, '<html>Sorry</html>', tleText.slice(0, 2000)]) assert.throws(() => parseTle(text), /incomplete/);
  });
});

describe('orbits as JSON', () => {
  test('converted, they are the lines AMSAT itself writes', () => {
    const same = Object.keys(gp).filter((id) => tle[id]?.epoch === gp[id].epoch);
    const identical = same.filter((id) => tle[id].line1 === gp[id].line1 && tle[id].line2 === gp[id].line2);
    // The other two differ in the last digit of one number, in the source
    assert.deepEqual([same.length, identical.length], [15, 13]);
  });

  test('catalogue numbers above 99999 get a letter', () => {
    const so131 = gp[101101];
    assert.match(so131.line1, /^1 A1101U /);
    assert.match(so131.line2, /^2 A1101 /);
    for (const l of [so131.line1, so131.line2]) assert.equal(digit(l), Number(l[68]));
    const others = tleText.split('\n').slice(3).join('\n');
    assert.deepEqual(parseTle(`SO-131\n${so131.line1}\n${so131.line2}\n${others}`)[101101], so131, 'and back');
    const number = (n) => linesFrom({ ...records[0], NORAD_CAT_ID: n })?.line1.slice(2, 7);
    // I and O are skipped
    assert.deepEqual([99_999, 100_000, 179_999, 180_000, 230_000, 339_999, 340_000].map(number), ['99999', 'A0000', 'H9999', 'J0000', 'P0000', 'Z9999', undefined]);
  });

  test('signs, powers of ten and the first days of a year', () => {
    const { line1, line2 } = linesFrom({
      ...records[0], EPOCH: '2027-01-01T06:00:00', BSTAR: -0.000012345, MEAN_MOTION_DDOT: 0.000999996, MEAN_MOTION_DOT: -0.0012, ECCENTRICITY: 0.0000005, OBJECT_ID: '2027-001A',
    });
    assert.equal(line1.slice(0, 68), '1 25544U 27001A   27001.25000000 -.00120000  10000-2 -12345-4 0  999');
    assert.equal(line2.slice(26, 33), '0000005');
    assert.equal(line1.length + line2.length, 138);
  });

  test('incomplete records are left out, the wrong shape is an error', () => {
    for (const bad of [null, {}, { ...records[0], EPOCH: null }, { ...records[0], INCLINATION: null }, { ...records[0], NORAD_CAT_ID: null }]) assert.equal(linesFrom(bad), null);
    assert.equal(Object.keys(parseBulletin([...records, null, {}])).length, 35);
    assert.throws(() => parseBulletin({ error: 'x' }), /unknown form/);
    assert.throws(() => parseBulletin(records.slice(0, 5)), /incomplete/);
  });
});

describe('who is heard', () => {
  test('only real reports of hearing it count', () => {
    assert.deepEqual(day['RS-44_[V/u]'], { heard: 43, last: Date.UTC(2026, 11, 22, 23, 55) });
    assert.equal(day['FO-29_[V/u]'], undefined, 'six times "not heard"');
  });

  test('the wrong shape is an error, and so is silence', () => {
    assert.throws(() => parseActivity(null), /unknown form/);
    assert.throws(() => parseActivity({ data: [] }), /cannot be right/);
  });
});

describe('the list', () => {
  const list = listSats([tle, gp], day, null, NOW);
  const by = (label, l = list) => l.find((s) => s.label === label);
  const heard = (...names) => Object.fromEntries(names.map(([n, count, last = NOW - DAY]) => [n, { heard: count, last }]));

  test('satellites people work, ready to show', () => {
    assert.deepEqual(list.map((s) => s.label), ['ISS', 'SO-50', 'AO-123', 'SO-131', 'AO-91', 'RS-44', 'AO-7', 'JO-97', 'AO-73', 'FO-29',
      'SONATE-2', 'GRBBeta', 'LASARsat', 'CroCube', 'Marina', 'RS40S', 'JAMX01']);
    assert.deepEqual(by('RS-44'), {
      name: 'RS-44', norad: 44909, label: 'RS-44', kind: 'linear', line1: gp[44909].line1, line2: gp[44909].line2, // the newer sample
      up: '145.935-145.995', down: '435.610-435.670', how: 'LSB up, USB down, inverting', heard24h: 43,
    });
    for (const s of list) {
      assert.equal(digit(s.line1), Number(s.line1[68]), s.label);
      assert.match(s.down, /^\d+\.\d{3}(-\d+\.\d{3})?$/);
    }
  });

  test('the mode that is on: most heard, or heard last where it changes by itself', () => {
    assert.deepEqual([by('ISS').down, by('ISS').heard24h], ['437.800', 23]);
    const packet = listSats([tle, gp], { ...day, 'ISS_[FM]': undefined }, null, NOW);
    assert.deepEqual([by('ISS', packet).kind, by('ISS', packet).down, by('ISS', packet).heard24h], ['digital', '437.825', 4]);
    // AO-7: 14 reports of one mode, but the two newest are of the other
    assert.deepEqual([by('AO-7').down, by('AO-7').heard24h], ['145.925-145.975', 2]);
  });

  test('silent for a day is 0, not asked is unknown', () => {
    assert.equal(by('FO-29').heard24h, 0);
    assert.equal(by('FO-29', listSats([tle, gp], null, null, NOW)).heard24h, null);
  });

  test('silent for a week is gone; back on the air is back on the list', () => {
    const week = heard(['RS-44_[V/u]', 300], ['ISS_[FM]', 100], ['CAS-3H_[FM]', 1]);
    assert.deepEqual(listSats([tle, gp], day, week, NOW).map((s) => s.label).filter((l) => ['CAS-3H', 'FO-29', 'AO-91', 'RS-44', 'ISS'].includes(l)), ['ISS', 'CAS-3H', 'RS-44']);
    assert.equal(by('CAS-3H'), undefined, 'the moody ones need a recent report');
  });

  test('the newest orbit is used, and none older than a month', () => {
    const older = { 44909: { ...tle[44909], epoch: tle[44909].epoch - DAY, line1: 'old' } };
    assert.equal(by('RS-44', listSats([older, tle], day, null, NOW)).line1, tle[44909].line1);
    assert.deepEqual(listSats([tle, gp], day, null, NOW + 40 * DAY), []);
  });

  test('nothing fetched yet', () => {
    assert.deepEqual(sats(NOW), { data: null, at: null, freshMs: DAY / 2, error: null, source: 'AMSAT' });
  });
});
