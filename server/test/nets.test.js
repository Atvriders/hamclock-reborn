// Live nets from hand-typed lists.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calmName, expected, khzOf, nets, parseNets, parsePast } from '../src/feeds/nets.js';

// Rows of two real answers, taken on the same evening
const real = readFileSync(new URL('./fixtures/net-active.xml', import.meta.url), 'latin1');
const list = (...rows) => `<NetLoggerXML><ServerList><ResponseCode>200 OK</ResponseCode><Server>${rows.join('')}</Server></ServerList></NetLoggerXML>`;
const net = (over = {}) => {
  const f = { NetName: 'Some Net', Frequency: '7.200', NetControl: 'W1AW', Date: '2026-12-22 23:38:14', Mode: 'SSB', Band: '40m', SubscriberCount: '4', ...over };
  return `<Net>${Object.entries(f).filter(([, v]) => v !== null).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</Net>`;
};
const one = (over) => parseNets(list(net(over)))[0];

describe('a real answer', () => {
  const found = parseNets(real);

  test('HF and 6 m nets with a usable frequency, best attended first', () => {
    assert.deepEqual(found.map((n) => [n.name, n.khz, n.band, n.mode, n.listeners]), [
      ['3905 40m SSB Early Net', 7277, '40m', 'SSB', 30],
      ['WASA NET', 7188, '40m', 'SSB', 25],
      ['YL System 40 Meter EC Shrimp Boat', 7255, '40m', 'SSB', 21],
      ['FreeDV 40 meter Activity Net', 7178.5, '40m', 'FreeDV', 17],
      ['The Rare Ones of New Orleans', 7275, '40m', 'SSB', 7],
      ['VWS 40m JS8 7PM Olivia 8PM EDT', 7073, '40m', 'Olivia', 7],
      ['3916 Nets', 3916, '80m', 'SSB', 1],
      ['BARA 6 Meter SSB Net', 50140, '6m', 'SSB', 1],
    ]);
  });

  test('complete rows', () => {
    assert.deepEqual(found[0], {
      id: '3905-40m-ssb-early-net-202612222349', name: '3905 40m SSB Early Net', khz: 7277, band: '40m', mode: 'SSB',
      since: Date.UTC(2026, 11, 22, 23, 49, 7), control: 'K9DBB', listeners: 30,
    });
    assert.deepEqual(found.slice(4, 8).map((n) => n.control), ['Big John', 'WA4BQM', 'KE5GGY', 'KD8LNO-Jay']);
  });

  test('repeaters, talkgroups, node numbers and "7.xxx" are gone', () => {
    const names = found.map((n) => n.name).join();
    for (const gone of ['Crooked River', 'Blue Ridge', 'QCWA', 'DMR', 'MARG', '325', 'OMISS']) assert.ok(!names.includes(gone), gone);
  });
});

describe('hand-typed columns', () => {
  test('frequencies', () => {
    const forms = { 28.363: 28363, '3.9775': 3977.5, '7.185 MHz': 7185, 7073: 7073, '3916.00': 3916, '7.178.5': 7178.5, '14,300': 14300, '7265 kHz': 7265, '14.300 USB': 14300 };
    for (const [text, khz] of Object.entries(forms)) assert.equal(khzOf(text), khz, text);
    for (const text of ['7.xxx', '7.2??', 'TG 3141', '3154 TG', 'TG3777', 'EchoLink', 'Node 41234', '40', '7', '0.0', '', null, undefined]) assert.equal(khzOf(text), null, String(text));
  });

  test('a number that only looks like a frequency', () => {
    assert.equal(one({ Frequency: '3777', Band: '70cm', Mode: 'Digital' }), undefined);
    assert.equal(one({ Frequency: '3777', Band: '80m', Mode: 'DMR' }), undefined);
    assert.equal(one({ Frequency: '641490', Mode: 'ALLSTAR' }), undefined);
    assert.equal(one({ Frequency: '7.350' }), undefined, 'outside the band');
  });

  test('6 m: the low end stays, repeaters go', () => {
    assert.equal(one({ Frequency: '53.670', Mode: 'FM', Band: '6m' }), undefined);
    assert.equal(one({ Frequency: '50.140', Mode: 'FM', Band: '6m' }).band, '6m');
  });

  test('test nets are nobody\'s business', () => {
    assert.equal(one({ NetName: 'omiss test' }), undefined);
    assert.equal(one({ NetName: 'Testing 123' }), undefined);
    assert.equal(one({ NetName: 'Greatest Generation Net' }).name, 'Greatest Generation Net');
  });

  test('shouting is turned down, initials are left alone', () => {
    const forms = {
      'RV RADIO NETWORK HF NET': 'RV Radio Network HF Net', 'GARDEN STATE 10M NET': 'Garden State 10M Net', 'WOMEN OF POWER': 'Women of Power',
      'THE BREAKFAST CLUB': 'The Breakfast Club', 'the N0SWR net': 'The N0SWR net',
      'OMISS SSB NET': 'OMISS SSB NET', 'WASA NET': 'WASA NET', 'SOUTHCARS NET': 'SOUTHCARS NET', '3905 40m SSB Early Net': '3905 40m SSB Early Net',
    };
    for (const [text, name] of Object.entries(forms)) assert.equal(calmName(text), name);
  });

  test('escaped, padded and endless text', () => {
    const n = one({ NetName: `Rag &amp; Chew&#39;s\n  &#x201C;Net&#x201D; ${'x'.repeat(200)}`, NetControl: ' kc9vge\u0007' });
    assert.ok(n.name.startsWith('Rag & Chew\'s “Net” xxx'));
    assert.equal(n.name.length, 120);
    assert.equal(n.control, 'KC9VGE');
  });
});

describe('over time', () => {
  test('a net keeps its id when its frequency or its name is changed', () => {
    const before = one({ NetName: 'OMISS 40m SSB Net', Frequency: '7.185', SubscriberCount: '7' });
    const after = one({ NetName: 'OMISS 40m SSB Net', AltNetName: 'OMISS 40m Late Net', Frequency: '7.215', SubscriberCount: '55' });
    assert.equal(after.id, before.id);
    assert.equal(after.name, 'OMISS 40m Late Net');
  });

  test('times are UTC, across a new year too', () => {
    assert.equal(one({ Date: '2027-01-01 00:00:05' }).since, Date.UTC(2027, 0, 1, 0, 0, 5));
    assert.equal(one({ Date: '2026-12-31 23:59:59' }).since, Date.UTC(2027, 0, 1) - 1000);
  });
});

describe('odd answers', () => {
  test('a row with something missing is skipped, the others stay', () => {
    const found = parseNets(list(net({ Date: null }), net({ SubscriberCount: null }), net({ NetName: '' }), net({ NetName: 'Good', Mode: null, NetControl: null })));
    assert.deepEqual(found.map((n) => [n.name, n.mode, n.control]), [['Good', '', '']]);
  });

  test('no nets at all, or none on HF, is an ordinary answer', () => {
    assert.deepEqual(parseNets(list()), []);
    assert.deepEqual(parseNets(list(net({ Frequency: '146.640', Band: '2m', Mode: 'FM' }))), []);
  });

  test('anything else is an error in plain words', () => {
    assert.throws(() => parseNets('<html>Sorry</html>'), /no list of nets/);
    assert.throws(() => parseNets(null), /no list of nets/);
    assert.throws(() => parseNets('<NetLoggerXML><Error>slow down</Error><ResponseCode>429 Too Many Requests</ResponseCode></NetLoggerXML>'), /asked us to wait/);
    assert.throws(() => parseNets(real.slice(0, 3000)), /cut off/);
    assert.throws(() => parseNets(list(net({ Date: 'yesterday' }), net({ Date: 'today' }))), /could be read/);
  });

  test('nothing fetched yet', () => {
    assert.deepEqual(nets(), { data: null, at: null, freshMs: 600_000, error: null, source: 'NetLogger' });
  });
});

describe('nets to expect', () => {
  const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.UTC(2026, 11, 23, 6, 14); // a Wednesday
  const week = parsePast(readFileSync(new URL('./fixtures/net-past.xml', import.meta.url), 'latin1'));
  const met = (name, ...times) => times.map((t) => ({ name, khz: 7200, band: '40m', mode: 'SSB', t }));
  const soon = (past, live = [], at = now) => expected(past, live, at).map((n) => [n.name, new Date(n.start).toISOString().slice(5, 16), n.days]);

  test('a real week: repeaters, closed again at once and closed by the staff are gone', () => {
    assert.equal(week.length, 31);
    assert.ok(week.every((n) => n.band !== '2m' && Object.keys(n).join() === 'name,khz,band,mode,t'));
    assert.deepEqual(soon(week), [
      ['Hhhnet', '12-23T06:30', 7], ['40-8ers', '12-23T13:55', 7], ['SVARA Submarine Veterans Net', '12-23T15:40', 5],
      ['OMISS 15m SSB Net', '12-23T15:45', 3], ['OMISS 20m SSB Net', '12-23T17:35', 7], ['W6SD(dot_com) 10m NET', '12-24T03:50', 1],
    ]);
  });

  test('every day, on weekdays, once a week, now and then', () => {
    const at = (day, h, m = 0) => Date.UTC(2026, 11, day, h, m);
    const daily = met('Daily', ...[16, 17, 18, 19, 20, 21, 22].map((d) => at(d, 14, 52)));
    const weekdays = met('Weekdays', ...[16, 17, 18, 21, 22].map((d) => at(d, 15))); // not on the 19th and 20th
    assert.deepEqual(soon([...daily, ...weekdays]), [['Daily', '12-23T14:50', 7], ['Weekdays', '12-23T15:00', 5]]);
    const friday = at(25, 20), more = [...weekdays, ...met('Weekdays', at(23, 15), at(24, 15), at(25, 15))];
    assert.deepEqual(soon(more, [], friday), [], 'nothing on Saturday');
    assert.deepEqual(soon(more, [], friday + 2 * DAY).map((n) => n[1]), ['12-28T15:00'], 'and back on Monday');
    // Missed on this day last week, there on all the others
    assert.deepEqual(soon(daily.slice(1)), [['Daily', '12-23T14:50', 6]]);
    assert.deepEqual(soon(met('Weekly', at(16, 14))), [['Weekly', '12-23T14:00', 1]]);
    assert.deepEqual(soon(met('Yesterday', at(22, 14))), []);
  });

  test('around midnight, and twice a day', () => {
    const late = met('Late', ...[16, 17, 18, 19, 20, 21, 22].map((d, i) => Date.UTC(2026, 11, d + (i % 2), i % 2 ? 0 : 23, i % 2 ? 4 : 57)));
    assert.deepEqual(soon(late), [['Late', '12-23T23:55', 7]]);
    const twice = [16, 17, 18, 19, 20, 21, 22].flatMap((d) => met('Twice', Date.UTC(2026, 11, d, 13), Date.UTC(2026, 11, d, 19)));
    assert.deepEqual(soon(twice).map((n) => n[1]), ['12-23T13:00', '12-23T19:00']);
  });

  test('one that is meeting already is not expected as well', () => {
    const daily = met('Daily Net', ...[16, 17, 18, 19, 20, 21, 22].map((d) => Date.UTC(2026, 11, d, 6, 30)));
    assert.equal(soon(daily).length, 1);
    assert.deepEqual(soon(daily, [{ name: 'DAILY NET', since: now - 9 * 60_000 }]), []);
    assert.equal(soon(daily, [{ name: 'Another Net', since: now }]).length, 1);
  });

  test('answers that make no sense', () => {
    for (const bad of ['', '<html>', list(), list(net())]) assert.throws(() => parsePast(bad), Error, bad.slice(0, 40));
    assert.deepEqual(expected([], [], now), []);
  });
});
