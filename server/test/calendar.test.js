// Contests, DXpeditions and announced satellite operations.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  comingMajors, contests, dxpeditions, events, keepRunning, mergeContests, parseDxpeditions, parseEvents, parseIcal, parseRss, parseSpan,
} from '../src/feeds/calendar.js';
import { entityByName, lookupCall } from '../src/feeds/dxcc.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const file = (name, how = 'utf8') => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), how);
const NOW = Date.UTC(2026, 11, 23, 0, 40); // when the samples were taken
const iso = (t) => new Date(t).toISOString().slice(0, 16);

const ical = (...events_) => ['BEGIN:VCALENDAR', ...events_.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
const rss = (...items) => `<rss version="2.0"><channel>${items.map(([t, d]) => `<item><title>${t}</title><link>https://example.com/x</link><description>${d}</description></item>`).join('')}</channel></rss>`;

describe('the contest calendar', () => {
  test('a real iCalendar file, folded lines and all', () => {
    const list = parseIcal(file('cal-week.ics'));
    assert.equal(list.length, 9);
    assert.deepEqual(list[0], {
      name: 'Worldwide Sideband Activity Contest', start: Date.UTC(2026, 11, 22, 1), end: Date.UTC(2026, 11, 22, 1, 59),
      tags: ['hf', 'ssb', 'qrp', 'wkly'], url: 'https://www.contestcalendar.com/contestdetails.php?ref=672',
    });
  });

  test('other ways to write the same things', () => {
    const [a, b, c] = parseIcal(ical(
      ['SUMMARY;LANGUAGE=en:One\\, Two\\; Three\\nFour', 'DTSTART;TZID=UTC:20261231T233000', 'DTEND;TZID=UTC:20270101T013000'],
      ['SUMMARY:All day', 'DTSTART;VALUE=DATE:20261231', 'URL:javascript:alert(1)'],
      ['SUMMARY:Lon', ' g name', 'DTSTART:20270101T00', ' 0000Z', 'DTEND:20270101T010000Z'],
    ));
    assert.deepEqual([a.name, iso(a.start), iso(a.end)], ['One, Two; Three Four', '2026-12-31T23:30', '2027-01-01T01:30']);
    assert.deepEqual([iso(b.start), iso(b.end), b.url], ['2026-12-31T00:00', '2027-01-01T00:00', null]);
    assert.deepEqual([c.name, iso(c.start)], ['Long name', '2027-01-01T00:00']);
  });

  test('entries without a name or a sensible time are skipped', () => {
    const good = ['SUMMARY:Good', 'DTSTART:20270101T000000Z', 'DTEND:20270101T010000Z'];
    const list = parseIcal(ical(['DTSTART:20270101T000000Z', 'DTEND:20270101T010000Z'], ['SUMMARY:No end', 'DTSTART:20270101T000000Z'],
      ['SUMMARY:Backwards', 'DTSTART:20270101T010000Z', 'DTEND:20270101T000000Z'], good));
    assert.deepEqual(list.map((c) => c.name), ['Good']);
    assert.deepEqual(parseIcal(ical()), []);
  });

  test('every form of time in the RSS file', () => {
    const at = (text, now = NOW) => { const [c] = parseRss(rss(['X', text]), now); return `${iso(c.start)} ${iso(c.end)}`; };
    assert.equal(at('0000Z-0200Z, Dec 23'), '2026-12-23T00:00 2026-12-23T02:00');
    assert.equal(at('1500Z, Dec 26 to 1500Z, Dec 27'), '2026-12-26T15:00 2026-12-27T15:00');
    assert.equal(at('0000Z-2400Z, Jan 2'), '2027-01-02T00:00 2027-01-03T00:00');
    assert.equal(at('1400Z-1700Z, Jan 1 (144) and 1700Z-1800Z, Jan 1 (432)'), '2027-01-01T14:00 2027-01-01T18:00');
    // The file names no year
    assert.equal(at('1800Z, Dec 31 to 0559Z, Jan 1'), '2026-12-31T18:00 2027-01-01T05:59');
    assert.equal(at('1800Z, Dec 31 to 0559Z, Jan 1', Date.UTC(2027, 0, 1, 3)), '2026-12-31T18:00 2027-01-01T05:59');
  });

  test('the wrong shape is an error in plain words', () => {
    for (const parse of [parseIcal, (x) => parseRss(x, NOW)]) {
      assert.throws(() => parse('<html>Sorry</html>'), /unknown form/);
      assert.throws(() => parse(null), /unknown form/);
    }
    assert.throws(() => parseIcal(file('cal-week.ics').slice(0, 2000)), /cut off/);
    assert.throws(() => parseRss(file('cal-week.xml').slice(0, 1500), NOW), /cut off/);
    assert.throws(() => parseRss(rss(['X', 'soon'], ['Y', 'later']), NOW), /could be read/);
  });
});

describe('one list of contests', () => {
  const cal = parseIcal(file('cal-week.ics')), feed = parseRss(file('cal-week.xml'), NOW);
  const list = mergeContests(cal, feed, NOW);
  const named = (name) => list.find((c) => c.name === name);

  test('both files together, nothing twice, soonest first', () => {
    assert.equal(new Set(list.map((c) => c.id)).size, list.length);
    assert.deepEqual(list.filter((c) => c.start < NOW + 8 * DAY).map((c) => `${iso(c.start)} ${c.name}`), [
      '2026-12-23T00:00 SKCC Sprint', '2026-12-23T13:00 CWops Test (CWT)', '2026-12-23T19:00 CWops Test (CWT)',
      '2026-12-24T03:00 CWops Test (CWT)', '2026-12-24T07:00 CWops Test (CWT)', // only in the RSS sample
      '2026-12-25T01:00 NCCC FT4 Sprint', '2026-12-26T08:30 DARC Christmas Contest', '2026-12-26T15:00 Original QRP Contest',
      '2026-12-26T15:00 Stew Perry Topband Challenge', '2026-12-27T00:00 RAC Winter Contest', '2026-12-28T10:00 YOTA Contest',
    ]);
  });

  test('modes from the tags, else from the name, else unknown', () => {
    assert.deepEqual(named('RAC Winter Contest').modes, ['CW', 'SSB']);
    assert.deepEqual(named('NCCC FT4 Sprint').modes, ['Digital']);
    assert.deepEqual(named('Original QRP Contest').modes, []);
    const modes = (name) => mergeContests(null, [{ name, start: NOW, end: NOW + HOUR, url: null }], NOW)[0].modes;
    assert.deepEqual(modes('Weekly RTTY Test'), ['RTTY']);
    assert.deepEqual(modes('Phone Weekly Test'), ['SSB']);
    assert.deepEqual(modes("Tuesday's Telegraphy Contest"), ['CW']);
    assert.deepEqual(modes('Some Contest'), []);
  });

  test('what is big and what is small', () => {
    assert.deepEqual(['Stew Perry Topband Challenge', 'RAC Winter Contest', 'CWops Test (CWT)', 'DARC Christmas Contest'].map((n) => named(n).size),
      ['major', 'normal', 'minor', 'minor']);
    const size = (name, start) => mergeContests([{ name, start, end: start + DAY, tags: [], url: null }], null, start)[0].size;
    assert.equal(size('Stew Perry Topband Challenge', Date.UTC(2026, 5, 20, 15)), 'normal', 'the warm-up in June');
    assert.equal(size('ARRL International DX Contest, CW', Date.UTC(2027, 1, 20)), 'major', 'spelled out');
    assert.equal(size('ARRL 160-Meter Contest', Date.UTC(2018, 10, 30, 22)), 'major', 'starts the evening before the first');
    assert.equal(size('North American QSO Party, RTTY', Date.UTC(2026, 1, 28, 18)), 'major', 'last day of the month');
    assert.equal(size('UK/EI DX Contest, CW', Date.UTC(2027, 0, 30, 12)), 'major');
  });

  test('over is over, and running is still there', () => {
    const at = (now) => mergeContests(cal, feed, now).map((c) => c.name);
    assert.ok(at(Date.UTC(2026, 11, 27, 14, 59)).includes('Stew Perry Topband Challenge'));
    assert.ok(!at(Date.UTC(2026, 11, 27, 15)).includes('Stew Perry Topband Challenge'));
  });

  test('a contest from Friday evening is still there on Sunday, listed or not', () => {
    const c160 = { name: 'CQ 160-Meter Contest, CW', start: Date.UTC(2027, 0, 29, 22), end: Date.UTC(2027, 0, 31, 22), tags: ['cw'], url: null };
    const other = { name: 'Another Contest', start: Date.UTC(2027, 0, 30, 12), end: Date.UTC(2027, 0, 31, 12), tags: [], url: null };
    const sunday = Date.UTC(2027, 0, 31, 6), names = (l) => l.map((c) => c.name);
    assert.deepEqual(names(keepRunning([other], [c160, other], sunday)), ['Another Contest', 'CQ 160-Meter Contest, CW']);
    assert.deepEqual(names(keepRunning([other], [c160], c160.end)), ['Another Contest'], 'over');
    assert.deepEqual(names(keepRunning([other], [c160], c160.start - HOUR)), ['Another Contest'], 'taken off the list before it began');
    assert.deepEqual(names(keepRunning([other], null, sunday)), ['Another Contest']);
  });

  test('after the week the calendar covers, the big ones by their rules', () => {
    assert.deepEqual(list.filter((c) => c.start > NOW + 8 * DAY).map((c) => [c.name, iso(c.start), iso(c.end), c.size]), [
      ['ARRL RTTY Roundup', '2027-01-02T18:00', '2027-01-03T23:59', 'major'],
      ['North American QSO Party, CW', '2027-01-09T18:00', '2027-01-10T05:59', 'major'],
      ['North American QSO Party, SSB', '2027-01-16T18:00', '2027-01-17T05:59', 'major'],
      ['ARRL January VHF Contest', '2027-01-16T19:00', '2027-01-18T03:59', 'major'],
    ]);
    assert.equal(list.at(-1).url, 'https://www.contestcalendar.com/contestdetails.php?ref=231');
  });

  test('the calendar takes over from the rules, under the same id', () => {
    const later = Date.UTC(2026, 11, 28), id = named('ARRL RTTY Roundup').id;
    const entry = (name, start) => ({ name, start, end: start + 30 * HOUR, tags: ['rtty'], url: null });
    const official = mergeContests([entry('ARRL RTTY Roundup', Date.UTC(2027, 0, 2, 18))], null, later).filter((c) => c.name === 'ARRL RTTY Roundup');
    assert.deepEqual(official.map((c) => [c.id, c.modes]), [[id, ['RTTY']]]);
    // Not in the calendar although it covers that day: then it isn't held
    assert.ok(!mergeContests([entry('Another Contest', Date.UTC(2027, 0, 2, 18))], null, later).some((c) => c.id === id));
  });

  test('either file alone is enough; without any there is no list', () => {
    assert.ok(mergeContests(null, feed, NOW).length > 8);
    assert.ok(mergeContests(cal, null, NOW).length > 8);
    assert.deepEqual(contests(NOW), { data: null, at: null, freshMs: 26 * HOUR, error: null, source: 'WA7BNM Contest Calendar' });
  });
});

describe('rules of the big contests', () => {
  const past = JSON.parse(file('cal-major-dates.json')); // the calendar's own dates since 2018, "start/hours"
  const computed = new Map();
  for (let y = 2018; y <= 2026; y++) {
    for (const c of comingMajors(Date.UTC(y, 0, 1), Date.UTC(y, 11, 31))) {
      const text = `${new Date(c.start).toISOString().replace(/[-:]/g, '').slice(0, 11)}/${(c.end - c.start + 60_000) / HOUR}`;
      computed.set(c.name, [...(computed.get(c.name) ?? []), text]);
    }
  }

  test('every past weekend is right', () => {
    assert.deepEqual([...computed.keys()].sort(), Object.keys(past).sort());
    for (const [name, dates] of Object.entries(past)) {
      const days = (list) => list.map((d) => d.slice(0, 8)), real = dates.split(' ');
      // Some are younger than 2018, and the first Digi contest had a date of its own
      const mine = computed.get(name).filter((d) => days(real).includes(d.slice(0, 8)));
      const odd = real.filter((d) => !days(computed.get(name)).includes(d.slice(0, 8)));
      assert.deepEqual(odd, name === 'World Wide Digi DX Contest' ? ['20190831T12/24'] : [], name);
      // Rules on hours change now and then; the latest edition is what counts
      assert.equal(mine.at(-1), real.at(-1), name);
    }
  });

  test('a window across the new year', () => {
    const names = comingMajors(Date.UTC(2026, 11, 26), Date.UTC(2027, 0, 10)).map((c) => c.name);
    assert.deepEqual(names.sort(), ['ARRL RTTY Roundup', 'North American QSO Party, CW', 'Stew Perry Topband Challenge']);
  });
});

describe('DXpeditions', () => {
  const dxcc = { entityByName, lookupCall };
  const list = parseDxpeditions(file('cal-adxo.xml', 'latin1'), NOW, dxcc);
  const by = (call) => list.find((d) => d.call === call);

  test('dates in all their forms', () => {
    const forms = {
      'Nov 8-Dec 29, 2026': ['2026-11-08', '2026-12-29'], 'Dec 28, 2026-Jan 5, 2027': ['2026-12-28', '2027-01-05'],
      'Dec 8-22, 2026': ['2026-12-08', '2026-12-22'], 'Jan 5, 2027': ['2027-01-05', '2027-01-05'],
      'Dec 28\u2013Jan 5, 2027': ['2026-12-28', '2027-01-05'], 'Feb 20-29, 2028': ['2028-02-20', '2028-02-29'],
    };
    for (const [text, [from, to]] of Object.entries(forms)) {
      const { start, end } = parseSpan(text);
      assert.deepEqual([iso(start), iso(end)], [`${from}T00:00`, `${to}T23:59`], text);
    }
    for (const text of ['', 'early 2027', 'Jan 5-3, 2027', 'Foo 5-9, 2027', 'Jan 2027']) assert.equal(parseSpan(text), null, text);
  });

  test('a complete entry, up to the end of its last day', () => {
    assert.deepEqual(by('5X7W'), {
      id: '5x7w-20261108', call: '5X7W', entity: 'Uganda', dxcc: 286, start: Date.UTC(2026, 10, 8), end: Date.UTC(2026, 11, 30) - 1,
      lat: 1.92, lon: 32.6, region: 'afs', qsl: 'LoTW',
      notes: 'By SM0HPL; also using 5X1Q when running QRP; 80-10m; slow CW FT8 FT4; QRV for CQWW DX CW; QSL via M0OXO or Club Log OQRS',
    });
    assert.equal(by('9L1BXU'), undefined, 'ended yesterday');
  });

  test('the real call from the notes when the title has only a prefix', () => {
    assert.deepEqual(list.map((d) => d.call), ['5X7W', 'VP8TAB', '4S6', 'EA8/M9WHU', 'S79/OL1T', 'JG8NQJ/JD1', 'JD1/JI1IZS', 'T88RU', 'VK9/OE3GEA', '3Y0L', '6O6X']);
    assert.equal(by('4S6').entity, 'Sri Lanka', 'nothing better known yet');
  });

  test('countries that share a prefix go by name, unless the island number says otherwise', () => {
    assert.deepEqual([by('JG8NQJ/JD1').entity, by('VK9/OE3GEA').entity], ['Minami Torishima', 'Cocos (Keeling) Islands']);
    assert.equal(by('3Y0L').dxcc, 199); // Peter I, not Bouvet
    assert.equal(by('JD1/JI1IZS').entity, 'Ogasawara'); // the title says Palau, the notes AS-031
  });

  test('several calls in one title', () => {
    const item = (stations) => rss([`Fiji: Jan 5-9, 2027 -- ${stations} -- QSL via: TBA`, '\nJan 5-9, 2027 --\nFiji --\nX --\nQSL: TBA --\nSource: ABC (Dec 1, 2026) --\nHF; CW\n']);
    const [a] = parseDxpeditions(item('3D2AB 3D2CD'), NOW, dxcc), [b] = parseDxpeditions(item('TBA, 3D2/K1ABC/P'), NOW, dxcc);
    assert.deepEqual([a.call, a.notes, a.qsl], ['3D2AB', 'Also 3D2CD. HF; CW', null]);
    assert.deepEqual([b.call, b.notes], ['3D2/K1ABC/P', 'HF; CW']);
  });

  test('a country nobody knows is still news', () => {
    const [d] = parseDxpeditions(rss(['Atlantis: Jan 5, 2027 -- XX0XX -- QSL via: LoTW', 'no notes']), NOW, { entityByName: () => null, lookupCall: () => null });
    assert.deepEqual([d.entity, d.dxcc, d.lat, d.region, d.notes], ['Atlantis', null, null, null, '']);
  });

  test('odd items are skipped, the wrong shape is an error', () => {
    assert.equal(parseDxpeditions(rss(['Hello', ''], ['Fiji: soon -- 3D2XX --', ''], ['Fiji: Jan 5, 2027 -- 3D2XX -- QSL via: ', '']), NOW, dxcc).length, 1);
    assert.throws(() => parseDxpeditions(rss(['Hello', '']), NOW, dxcc), /could be read/);
    assert.throws(() => parseDxpeditions('gone', NOW, dxcc), /unknown form/);
    assert.equal(dxpeditions(NOW).data, null);
  });
});

describe('announced satellite operations', () => {
  const alerts = JSON.parse(file('cal-alerts.json'));

  test('rovers from Hamsat', () => {
    assert.deepEqual(parseEvents(alerts)[1], {
      id: 'hamsat-8f9250b3-d192-4c2d-a6b7-88cb26fd0017', kind: 'satellite', name: 'WH6WR on RS-44',
      start: Date.UTC(2026, 11, 23, 7, 20, 30), end: Date.UTC(2026, 11, 23, 7, 40, 30), notes: 'From BL11. 145.955 MHz up, SSB. CQ New Zealand.',
    });
  });

  // None was scheduled when the sample was taken; these follow the source's own code
  const ariss = (over) => ({ id: 'a', source_id: 'u1', source: 'ARISS', dx_calls: ['NA1SS'], freqs_modes: '145.800 MHz FM (over USA)', start_time: 1798000000, end_time: 1798000600, activities: ['Satellite'], ...over });

  test('contacts with the space station', () => {
    const [school] = parseEvents([ariss({ comment: 'ARISS educational contact: Jane Doe with Some School, Ohio' })]);
    assert.deepEqual([school.kind, school.name, school.notes], ['ariss', 'ISS school contact: Some School, Ohio', '145.800 MHz FM (over USA). Jane Doe']);
    const [tv] = parseEvents([ariss({ freqs_modes: '145.800 MHz SSTV', comment: 'ARISS: RS0ISS - SSTV activity' })]);
    assert.deepEqual([tv.name, tv.notes], ['ISS slow-scan TV', '145.800 MHz SSTV. ARISS: RS0ISS - SSTV activity']);
    assert.equal(parseEvents([ariss({ comment: 'ARISS: Crew change' })])[0].name, 'ISS: Crew change');
  });

  test('other sources, and rows without a time or a call, are left out', () => {
    assert.deepEqual(parseEvents([ariss({ source: 'NG3K' }), ariss({ end_time: null }), { ...alerts[0], dx_calls: [] }, null, {}]), []);
    assert.throws(() => parseEvents({ error: 'x' }), /no list/);
    assert.equal(events(NOW).data, null);
  });
});
