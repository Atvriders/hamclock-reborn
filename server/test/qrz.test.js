// Reading an operator's own logbook at QRZ. The answers have the form QRZ gives
// them (the refusals are real ones); the stations in them are made up.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { contactOf, NoLog, PAGE, parseAdif, parseReply, readBook, readLog } from '../src/feeds/qrz.js';

const KEY = 'ABCD-0A0B-1C1D-2E2F';
const field = (name, value, length = [...value].length) => `<${name}:${length}>${value}`;
const record = (fields) => `${Object.entries(fields).map(([k, v]) => field(k, String(v))).join('')}<eor>\n`;
const escaped = (adif) => adif.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const CONTACT = {
  app_qrzlog_logid: 130877825, app_qrzlog_status: 'C', band: '20m', call: 'DL1ABC', country: 'Germany', dxcc: 230, freq: '14.27', gridsquare: 'JO62qm',
  lat: 'N052 31.200', lon: 'E013 24.600', mode: 'SSB', name: 'Test Operator', qso_date: '20261223', qth: 'Berlin', rst_rcvd: 57, rst_sent: 59, station_callsign: 'W1AW', time_on: '2324',
};
const answer = (contacts, { result = 'OK', count = contacts.length } = {}) => `RESULT=${result}&COUNT=${count}&LOGIDS=&ADIF=${escaped(contacts.map(record).join(''))}\n`;
/** Stands in for QRZ: remembers what it was asked and gives the prepared answers in turn. */
function qrz(...answers) {
  const asked = [];
  const post = async (url, fields) => { asked.push({ url, ...fields }); const a = answers.length > 1 ? answers.shift() : answers[0]; return typeof a === 'string' ? { status: 200, text: a } : a; };
  return { asked, post };
}

describe('what QRZ sends', () => {
  test('pairs, with the log at the end, in the middle, or percent-encoded', () => {
    const adif = record(CONTACT);
    assert.equal(parseReply(`RESULT=OK&COUNT=1&ADIF=${escaped(adif)}`).ADIF, adif.trim());
    const middle = parseReply(`ADIF=${escaped(adif)}&RESULT=OK&COUNT=1`);
    assert.deepEqual([middle.ADIF, middle.RESULT, middle.COUNT], [adif.trim(), 'OK', '1']);
    assert.equal(parseReply(`RESULT=OK&ADIF=${encodeURIComponent(adif)}`).ADIF.trim(), adif.trim());
  });

  test('a field is as long as it says, in characters or in bytes', () => {
    const name = 'José Müller', bytes = Buffer.byteLength(name);
    for (const length of [[...name].length, bytes]) {
      const [r] = parseAdif(`<call:5>EA1XX${field('name', name, length)} <qth:4>León<eor>`);
      assert.deepEqual([r.name, r.qth], [name, 'León'], `length ${length}`);
    }
  });

  test('a heading, capital letters, types and signs inside a field', () => {
    const [a, b] = parseAdif('Made by hand\n<ADIF_VER:5>3.1.4<EOH>\n<CALL:5:S>K1ABC<COMMENT:14>5 < 6 & a <b> <EOR>\n<call:4>W1AW<eor>');
    assert.deepEqual([a.call, a.comment, b.call], ['K1ABC', '5 < 6 & a <b> ', 'W1AW']);
    assert.deepEqual(parseAdif(''), []);
  });
});

describe('one contact', () => {
  test('everything the screen shows', () => {
    assert.deepEqual(contactOf(Object.fromEntries(Object.entries(CONTACT).map(([k, v]) => [k, String(v)]))), {
      id: '130877825', call: 'DL1ABC', t: Date.UTC(2026, 11, 23, 23, 24), band: '20m', khz: 14270, mode: 'SSB', group: 'voice', sent: '59', rcvd: '57',
      name: 'Test Operator', qth: 'Berlin', entity: 'Germany', lat: 52.52, lon: 13.41, exact: true, confirmed: true,
    });
  });
  const one = (more) => contactOf({ call: 'DL1ABC', qso_date: '20261223', time_on: '000130', ...more });

  test('modes by the name people use', () => {
    const named = (mode, submode) => { const c = one({ mode, submode }); return [c.mode, c.group]; };
    assert.deepEqual(named('MFSK', 'FT4'), ['FT4', 'digital']);
    assert.deepEqual(named('SSB', 'USB'), ['SSB', 'voice']);
    assert.deepEqual(named('usb'), ['SSB', 'voice']);
    assert.deepEqual(named('DIGITALVOICE', 'C4FM'), ['C4FM', 'voice']);
    assert.deepEqual(named('CW'), ['CW', 'cw']);
    assert.deepEqual(named('RTTY'), ['RTTY', 'digital']);
    assert.deepEqual(named(undefined), [null, null]);
  });

  test('a place from what the log says, and the middle of the country when it says nothing', () => {
    const at = (more) => { const c = one(more); return [c.lat, c.lon, c.exact]; };
    assert.deepEqual(at({ gridsquare: 'JO62' }), [52.5, 13, true]);
    // The locator was logged for this contact; coordinates far away from it are those of a home address
    assert.deepEqual(at({ gridsquare: 'JO62', lat: 'N048 08.000', lon: 'E011 34.000' }), [52.5, 13, true]);
    assert.deepEqual(at({ lat: '48.1333', lon: '11.5667' }), [48.1333, 11.5667, true]);
    assert.deepEqual(at({ lat: 'S033 52.000', lon: 'W070 40.000' }), [-33.8667, -70.6667, true]);
    const [lat, lon, exact] = at({ dxcc: '230' });
    assert.ok(Math.abs(lat - 51) < 3 && Math.abs(lon - 10) < 3 && exact === false, `${lat} ${lon}`);
    assert.deepEqual(at({ lat: 'N000 00.000', lon: 'E000 00.000', gridsquare: 'nonsense' }).at(-1), false);
    assert.deepEqual(one({ call: 'QQ', gridsquare: '' }).lat, null);
  });

  test('in North America the state tells more than the call', () => {
    const at = (more) => { const c = one({ gridsquare: '', lat: '', lon: '', ...more }); return [c.lat, c.lon, c.exact]; };
    // A Connecticut call that lives in Seattle, and a Canadian one
    assert.deepEqual(at({ call: 'W1TST', dxcc: '291', state: 'wa' }), [47.4, -120.4, false]);
    assert.deepEqual(at({ call: 'VE3TST', dxcc: '1', state: 'ON' }), [44.5, -79.5, false]);
    assert.deepEqual(at({ call: 'W1TST', dxcc: '291', state: 'WA', gridsquare: 'CN87' }), [47.5, -123, true]);
    // No state, or one of another country: as before
    assert.deepEqual(at({ call: 'W1TST', dxcc: '291', state: 'XX' }), at({ call: 'W1TST', dxcc: '291' }));
    assert.deepEqual(at({ call: 'DL1TST', dxcc: '230', state: 'WA' }), at({ call: 'DL1TST', dxcc: '230' }));
  });

  test('odd records: no call or date is no contact; the rest is null, never made up', () => {
    for (const bad of [{ call: '' }, { qso_date: '' }, { qso_date: '20261399' }, { qso_date: 'yesterday' }, { time_on: '2561' }]) assert.equal(one(bad), null, JSON.stringify(bad));
    const c = one({ time_on: undefined, freq: 'abc', band: undefined });
    assert.deepEqual([c.t, c.khz, c.band, c.name, c.qth, c.sent, c.confirmed], [Date.UTC(2026, 11, 23), null, null, null, null, null, false]);
    assert.equal(one({ freq: '7.0475' }).band, '40m');
    assert.equal(one({ band: '70CM' }).band, '70cm');
    assert.equal(one({ call: 'dl1abc_p' }).call, 'DL1ABC/P');
    assert.equal(one({ qth: 'Newton', state: 'KS' }).qth, 'Newton, KS');
    assert.equal(one({ qth: 'Newton, KS', state: 'KS' }).qth, 'Newton, KS');
    assert.equal(one({ name: '\u202eevil\u0000 name ' }).name, 'evil name');
  });
});

describe('asking QRZ', () => {
  test('a page of the log, and only ever by reading', async () => {
    const q = qrz(answer([CONTACT, { ...CONTACT, app_qrzlog_logid: 130877830, call: 'JA1ABC', dxcc: 339 }]));
    const page = await readLog({ key: KEY, from: '2026-09-24', to: '2026-12-24', after: 7, ACTION: 'DELETE', LOGIDS: '1' }, q.post);
    assert.deepEqual(q.asked, [{ url: 'https://logbook.qrz.com/api', KEY, ACTION: 'FETCH', OPTION: 'MAX:250,AFTERLOGID:7,BETWEEN:2026-09-24 2026-12-24' }]);
    assert.deepEqual(page.contacts.map((c) => c.call), ['DL1ABC', 'JA1ABC']);
    assert.deepEqual([page.last, page.more, page.total], [130877830, false, 2]);
  });

  test('a full page says there is more, also when a record in it is no contact', async () => {
    const many = Array.from({ length: PAGE }, (_, i) => ({ ...CONTACT, app_qrzlog_logid: 1000 + i, ...(i === 3 && { call: '' }) }));
    const page = await readLog({ key: KEY, from: '2026-01-01', to: '2026-12-24' }, qrz(answer(many, { count: 1204 })).post);
    assert.deepEqual([page.contacts.length, page.last, page.more, page.total], [PAGE - 1, 1000 + PAGE - 1, true, 1204]);
  });

  test('nothing in that time is an empty log, not an error', async () => {
    for (const none of ['RESULT=OK&COUNT=0', 'STATUS=FAIL&RESULT=FAIL&COUNT=0&EXTENDED=', 'STATUS=FAIL&RESULT=FAIL&REASON=no log entries found&EXTENDED=', 'RESULT=FAIL&REASON=']) {
      assert.deepEqual(await readLog({ key: KEY, from: '2026-01-01', to: '2026-01-02' }, qrz(none).post), { contacts: [], last: null, more: false, total: 0 }, none);
    }
  });

  test('refusals in plain words, without the key', async () => {
    const no = async (reply) => { try { await readLog({ key: KEY, from: '2026-01-01', to: '2026-01-02' }, qrz(reply).post); } catch (err) { return err; } return null; };
    const unknown = await no({ status: 401, text: 'STATUS=AUTH&RESULT=AUTH&REASON=API USER:  BOOK:  STATUS: AUTH REASON: invalid api key EXTENDED: &EXTENDED=' });
    assert.ok(unknown instanceof NoLog); assert.equal(unknown.status, 401); assert.match(unknown.message, /doesn’t know this key/);
    const unpaid = await no({ status: 401, text: 'STATUS=AUTH&RESULT=AUTH&REASON=user does not have a valid QRZ subscription&EXTENDED=' });
    assert.equal(unpaid.status, 403); assert.match(unpaid.message, /subscription/);
    const other = await no(`STATUS=FAIL&RESULT=FAIL&REASON=unknown option for ${KEY}\n&EXTENDED=`);
    assert.equal(other.status, 502); assert.match(other.message, /unknown option/); assert.ok(!other.message.includes(KEY));
    for (const strange of ['<html>maintenance</html>', { status: 503, text: '' }]) { const e = await no(strange); assert.equal(e.status, 502); assert.ok(!/html/.test(e.message)); }
  });

  test('the logbook in a line, with what QRZ says about it and nothing else', async () => {
    const q = qrz('RESULT=OK&DATA=BOOK_NAME=Home&CALLSIGN=W1AW&COUNT=1,204&CONFIRMED=611&DXCC_COUNT=87&START_DATE=2012-04-01');
    assert.deepEqual(await readBook({ key: KEY }, q.post), { call: 'W1AW', contacts: 1204, confirmed: 611, countries: 87 });
    assert.deepEqual(q.asked, [{ url: 'https://logbook.qrz.com/api', KEY, ACTION: 'STATUS' }]);
    assert.deepEqual(await readBook({ key: KEY }, qrz(`RESULT=OK&DATA=${encodeURIComponent('COUNT=12&DXCC_COUNT=3')}`).post), { call: null, contacts: 12, confirmed: null, countries: 3 });
    await assert.rejects(readBook({ key: KEY }, qrz({ status: 401, text: 'STATUS=AUTH&RESULT=AUTH&REASON=invalid api key\n&EXTENDED=' }).post), /doesn’t know this key/);
  });
});
