// Which country a call belongs to, how rare it is, and what DX news calls it.
import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const folder = mkdtempSync(path.join(os.tmpdir(), 'dxcc-'));
process.env.HAMCLOCK_CACHE_DIR = folder;
const { bareCall, ctyJson, entityByDxcc, entityByName, lookupCall, looksLikeCall, parseCty, parseWanted, rankOf } = await import('../src/feeds/dxcc.js');
const { refresh } = await import('../src/feeds/core.js');
after(() => { mock.restoreAll(); rmSync(folder, { recursive: true, force: true }); });

const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const shipped = JSON.parse(file('../src/shared/cty.json'));
const country = (call) => lookupCall(call)?.entity ?? null;
const answer = (body) => mock.method(globalThis, 'fetch', async () => new Response(body));

/** The whole list as cty.csv again: the real rows of the fixture, and plain ones for all other countries. */
function csv(version, extra = '') {
  const rows = file('./fixtures/dx-cty.csv').trim().split(/\r?\n/), have = new Set(rows.map((r) => r.split(',')[0]));
  const rest = shipped.entities.filter((e) => !have.has(e[0])).map((e) => `${e.slice(0, 7).join(',')},${-e[7]},0,${e[0].replace(/^\*|\/.*$/g, '')};`);
  return [...rows, ...rest].join('\r\n').replace(',AA ', `,AA =VER${version} `).replace('JA JE JH;', `JA JE JH ${extra};`);
}

describe('calls', () => {
  test('plain calls: the longest prefix wins', () => {
    const table = { W1AW: 'United States', KL7QQQ: 'Alaska', KH6QQQ: 'Hawaii', KP4QQQ: 'Puerto Rico', KG4AB: 'Guantanamo Bay', KG4ABC: 'United States', VE3XYZ: 'Canada',
      G4ABC: 'England', GM4ABC: 'Scotland', UA3AAA: 'European Russia', UA9AAA: 'Asiatic Russia', UA2FAA: 'Kaliningrad', DL1ABC: 'Germany', JA1ABC: 'Japan',
      '3D2AB': 'Fiji', '3Y0J': 'Bouvet', '3Y0X': 'Peter 1 Island', '4U1UN': 'United Nations HQ', VP8TAA: 'Falkland Islands', '9A1A': 'Croatia', '8Q7PR': 'Maldives' };
    for (const [call, entity] of Object.entries(table)) assert.equal(country(call), entity, call);
  });

  test('portable calls: the prefix says where, on either side', () => {
    const table = { 'K1ABC/VP9': 'Bermuda', 'VP9/K1ABC': 'Bermuda', 'F/DL1ABC': 'France', 'F/DL1ABC/P': 'France', 'DL1ABC/P': 'Germany', 'G4ABC/QRP': 'England',
      'G4ABC/M': 'England', 'G4ABC/A': 'England', 'W1AW/KL7': 'Alaska', 'MM/DL1ABC': 'Scotland', 'HC1MD/2': 'Ecuador', 'HB0/DL1ABC': 'Liechtenstein' };
    for (const [call, entity] of Object.entries(table)) assert.equal(country(call), entity, call);
  });

  test('a digit moves a station inside its country, or into the next one', () => {
    for (const call of ['W1AW/7', 'W1AW/4SC', 'W1AW/5AR', 'W1AW/9WI', 'KL7JR/4']) assert.equal(country(call), 'United States', call);
    assert.ok(lookupCall('W1AW/7').lon < -100 && lookupCall('W1AW').lon > -80);
    assert.equal(country('UA3ABC/9'), 'Asiatic Russia');
    assert.equal(country('UA9ABC/3'), 'European Russia');
    assert.equal(country('RA3ABC/2'), 'Kaliningrad');
    assert.equal(country('JA1ABC/6'), 'Japan');
    assert.ok(lookupCall('VK2ABC/6').lon < 120);
  });

  test('calls that are listed one by one beat every rule', () => {
    assert.equal(country('VP9400/HW'), 'Bermuda'); // HW alone would be France
    assert.equal(lookupCall('VP9400/HW').dxcc, 64);
  });

  test('ships and aircraft are nowhere', () => {
    for (const call of ['DL1ABC/MM', 'RA0LQ/MM', 'K1ABC/AM', 'VP9/K1ABC/MM']) assert.equal(lookupCall(call), null, call);
  });

  test('station numbers and case do not matter', () => {
    assert.deepEqual(lookupCall('k1abc-9'), lookupCall('K1ABC'));
    assert.deepEqual(lookupCall(' K1ABC-# '), lookupCall('K1ABC'));
    assert.equal(bareCall('km3t-5-#'), 'KM3T');
  });

  test('what is not a call has no country', () => {
    for (const x of ['', null, undefined, 42, {}, 'HELLO', 'WQNV', '73', 'TNX73', 'VP9', '/P', 'K1 ABC', '<b>', 'A'.repeat(500)]) assert.equal(lookupCall(x), null, String(x).slice(0, 20));
    assert.equal(looksLikeCall('HF0PAS'), true);
    assert.equal(looksLikeCall('CQ'), false);
    const start = performance.now();
    assert.equal(looksLikeCall(`K1ABC${'/'.repeat(100_000)}P`), false);
    assert.ok(performance.now() - start < 200, 'a run of slashes costs no time');
  });

  test('the whole answer', () => {
    const { lat, lon, ...rest } = lookupCall('VP9/K1ABC');
    assert.deepEqual(rest, { entity: 'Bermuda', dxcc: 64, region: 'nae', cont: 'NA', cq: 5, itu: 11 });
    assert.ok(Math.abs(lat - 32.3) < 0.2 && Math.abs(lon + 64.7) < 0.2, 'west is negative');
    assert.equal(entityByDxcc(64).entity, 'Bermuda');
    assert.equal(entityByDxcc(9999), null);
  });
});

describe('the shipped list', () => {
  test('is complete, compact and leads every country back to itself', () => {
    assert.ok(statSync(new URL('../src/shared/cty.json', import.meta.url)).size < 200_000);
    assert.ok(shipped.entities.length >= 340);
    for (const [, name, dxcc, , , , lat, lon] of shipped.entities) {
      const e = entityByName(name);
      assert.deepEqual([e.dxcc, e.lat, e.lon], [dxcc, lat, lon], name);
      assert.ok(e.region, name);
    }
  });
});

describe('the country file', () => {
  test('real rows: signs, stars, overrides, the date stamp', () => {
    const { version, entities } = parseCty(csv(20991231)), row = (p) => entities.find((e) => e[0] === p);
    assert.equal(version, '20991231');
    assert.equal(entities.length, shipped.entities.length);
    assert.deepEqual(row('VP9').slice(0, 8), ['VP9', 'Bermuda', 64, 'NA', 5, 11, 32.32, -64.73]);
    assert.equal(row('*IT9')[2], 248);
    assert.ok(Object.keys(row('K')[8]).some((k) => /^\d+,\d*/.test(k)), 'zones of single calls are kept');
    assert.deepEqual(JSON.parse(ctyJson({ version, entities })), { version, entities });
  });

  test('half a file, or something else, is refused', () => {
    assert.throws(() => parseCty(file('./fixtures/dx-cty.csv')), /incomplete/);
    for (const junk of ['', null, '<html>busy</html>']) assert.throws(() => parseCty(junk), /incomplete/);
  });

  test('the weekly copy takes over only when it is newer than the shipped one', async () => {
    const before = country('K9ZZZZ');
    let stub = answer(csv(20010101, '=K9ZZZZ'));
    await refresh('dxcc.cty');
    assert.equal(country('K9ZZZZ'), before);
    stub.mock.restore();
    stub = answer(csv(20991231, '=K9ZZZZ'));
    await refresh('dxcc.cty');
    assert.equal(country('K9ZZZZ'), 'Japan');
    stub.mock.restore();
  });
});

describe('names in DX news', () => {
  // Every country in a real NG3K feed of December 2026
  const NEWS = 'Uganda|Cambodia|Falkland Is|Mozambique|Sierra Leone|St Helena|Sri Lanka|Panama|Canary Is|Tanzania|Fiji|Gambia|Seychelles|Marianas|Wallis and Futuna|Senegal'
    + '|Minami Torishima|Palau|Andaman Is|Barbados|French Guiana|Kenya|Benin|Micronesia|Ogasawara|Cyprus SBA|Burkina Faso|Cocos Keeling|Sint Maarten|Christmas I|Peter I'
    + '|St Kitts and Nevis|Solomon Is|St Martin|Somalia|Bhutan|Maldives|Monaco|Cayman Is|St Lucia|South Georgia I|South Cook Is|Norfolk I|French Polynesia|Bolivia|Lord Howe I'
    + '|Pitcairn I|East Malaysia|St Pierre and Miquelon';
  test('all of them are known', () => {
    assert.deepEqual(NEWS.split('|').filter((n) => !entityByName(n)), []);
  });

  test('the same place under its other names', () => {
    const table = { 'Bosnia-Herzegovina': 501, 'St Kitts & Nevis': 249, 'S Shetland Is': 241, 'DR Congo': 414, 'Congo (Kinshasa)': 414, 'Rep. of Congo': 412, 'Turks & Caicos': 89,
      "Cote d'Ivoire": 428, 'Côte d’Ivoire': 428, 'Ivory Coast': 428, 'Peter I': 199, 'St Martin': 213, 'Sint Maarten': 518, 'Am Samoa': 9, 'Western Samoa': 190, 'Swaziland': 468,
      'Rodrigues I': 207, 'Cape Verde': 409, 'Åland Is': 5, 'Republic of Chad': 410, 'Papua New Guinea': 163, 'New Guinea': 163, 'Guinea': 107, 'N Korea': 344 };
    for (const [name, dxcc] of Object.entries(table)) assert.equal(entityByName(name)?.dxcc, dxcc, name);
  });

  test('no answer rather than a wrong one', () => {
    for (const x of ['Atlantis', 'Virgin Is', 'Netherlands Antilles', 'S Georgia & S Sandwich', 'I', 'The', '', null, undefined, {}]) assert.equal(entityByName(x), null, String(x));
  });
});

describe('the most-wanted list', () => {
  test('ranks are unknown until it has loaded', async () => {
    assert.equal(rankOf(344), null);
    const stub = answer(file('./fixtures/dx-wanted.json'));
    await refresh('dxcc.wanted');
    stub.mock.restore();
    assert.equal(rankOf(344), 1); // North Korea
    assert.equal(rankOf(lookupCall('3Y0J').dxcc), 46); // Bouvet
    assert.ok(rankOf(291) > 300);
    assert.equal(rankOf(null), null);
    assert.equal(rankOf(9999), null);
  });

  test('another shape is refused', () => {
    for (const x of [null, [], 'x', { error: 'busy' }, { 1: '344' }]) assert.throws(() => parseWanted(x), /most-wanted list/);
  });
});
