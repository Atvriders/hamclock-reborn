// What is announced: contests, DXpeditions, and stations to look for by satellite.
//
//   contests.ical, contests.rss   the WA7BNM Contest Calendar, one week ahead
//   dxpeditions                   NG3K's list of announced DX operations (ADXO)
//   events                        Hamsat and ARISS announcements, by way of Spothole
//
// The contest calendar may be shown on other sites if it is credited by name and
// linked to, so the source line and the links have to stay. Its pages for later
// weeks may not be read by programs. The big contests follow fixed rules ("last
// full weekend of October"), so those are worked out here for the weeks after.
import { defineFeed, feed, forget, getJson, getText } from './core.js';
import { entityByName, lookupCall, rankOf } from './dxcc.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => String(s ?? '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : Number.parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
});
const tidy = (s, max = 120) =>
  String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const link = (s) => (/^https?:\/\/[^\s"'<>]+$/.test(s ?? '') ? s : null);
/** 2026-12-26T15:00Z -> "202612261500" */
const stamp = (t) => new Date(t).toISOString().replace(/\D/g, '').slice(0, 12);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The items of an RSS file as { title, link, description }. */
function rssItems(xml, what) {
  const text = String(xml ?? '');
  if (!/<rss[\s>]/.test(text)) throw new Error(`${what} had an unknown form`);
  if (!/<\/rss>/.test(text)) throw new Error(`${what} was cut off`);
  return [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const field = (tag) => unescape(new RegExp(`<${tag}>(?:\\s*<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>\\s*)?</${tag}>`).exec(item)?.[1]);
    return { title: tidy(field('title'), 200), link: field('link').trim(), description: field('description') };
  });
}

// ── The big contests ────────────────────────────────────────────────────────

const saturday = (year, month) => { const d = Date.UTC(year, month - 1, 1); return d + (6 - new Date(d).getUTCDay()) * DAY; };
const dayOfMonth = (t) => new Date(t).getUTCDate();
// Every rule gives a Saturday, 0000Z
const nth = (n) => (y, m) => saturday(y, m) + (n - 1) * 7 * DAY;
const last = (y, m) => saturday(y, m + 1) - 7 * DAY;
const lastFull = (y, m) => { const s = last(y, m); return dayOfMonth(s + DAY) === 1 ? s - 7 * DAY : s; };
// ARRL keeps off New Year's Day, and the North American QSO Parties follow in step
const roundup = (weeks) => (y) => { const s = saturday(y, 1); return s + (weeks + (dayOfMonth(s) === 1 ? 1 : 0)) * 7 * DAY; };
// Stew Perry: between Christmas and New Year, or the weekend before Christmas
const holidays = (y) => { const s = last(y, 12); return dayOfMonth(s) >= 26 && dayOfMonth(s) <= 30 ? s : nth(3)(y, 12); };

/**
 * What people plan a weekend around: name (as the calendar writes it), its page
 * there, modes, hours, and when: month, rule, start in hours after Saturday
 * 0000Z. Checked against the calendar's own dates for 2018 to 2026.
 */
const MAJORS = [
  ['ARRL RTTY Roundup', 217, ['RTTY', 'Digital'], 30, [1, roundup(0), 18]],
  ['North American QSO Party, CW', 218, ['CW'], 12, [1, roundup(1), 18], [8, nth(1), 18]],
  ['North American QSO Party, SSB', 229, ['SSB'], 12, [1, roundup(2), 18], [8, nth(3), 18]],
  ['North American QSO Party, RTTY', 263, ['RTTY'], 12, [2, last, 18], [7, nth(3), 18]],
  ['ARRL January VHF Contest', 231, ['CW', 'SSB', 'FM', 'Digital'], 33, [1, nth(3), 19]],
  ['Winter Field Day', 421, ['CW', 'SSB', 'Digital'], 30, [1, lastFull, 16]],
  ['CQ 160-Meter Contest, CW', 232, ['CW'], 48, [1, lastFull, -2]],
  ['CQ WW RTTY WPX Contest', 245, ['RTTY'], 48, [2, nth(2), 0]],
  ['ARRL Inter. DX Contest, CW', 256, ['CW'], 48, [2, nth(3), 0]],
  ['CQ 160-Meter Contest, SSB', 259, ['SSB'], 48, [2, nth(4), -2]],
  ['ARRL Inter. DX Contest, SSB', 289, ['SSB'], 48, [3, nth(1), 0]],
  ['Russian DX Contest', 310, ['CW', 'SSB'], 24, [3, nth(3), 12]],
  ['CQ WW WPX Contest, SSB', 291, ['SSB'], 48, [3, lastFull, 0]],
  ['SP DX Contest', 312, ['CW', 'SSB'], 24, [4, nth(1), 15]],
  ['JIDX CW Contest', 314, ['CW'], 30, [4, nth(2), 7]],
  ['Helvetia Contest', 326, ['CW', 'SSB', 'Digital'], 24, [4, lastFull, 13]],
  ['His Maj. King of Spain Contest, CW', 23, ['CW'], 24, [5, nth(3), 12]],
  ['CQ WW WPX Contest, CW', 29, ['CW'], 48, [5, lastFull, 0]],
  ['ARRL Inter. Digital Contest', 716, ['Digital'], 30, [6, nth(1), 18]],
  ['ARRL June VHF Contest', 43, ['CW', 'SSB', 'FM', 'Digital'], 33, [6, nth(2), 18]],
  ['All Asian DX Contest, CW', 47, ['CW'], 48, [6, nth(3), 0]],
  ['ARRL Field Day', 57, ['CW', 'SSB', 'Digital'], 27, [6, nth(4), 18]],
  ['His Maj. King of Spain Contest, SSB', 59, ['SSB'], 24, [6, nth(4), 12]],
  ['IARU HF World Championship', 67, ['CW', 'SSB'], 24, [7, nth(2), 12]],
  ['RSGB IOTA Contest', 75, ['CW', 'SSB'], 24, [7, lastFull, 12]],
  ['WAE DX Contest, CW', 85, ['CW'], 48, [8, nth(2), 0]],
  ['World Wide Digi DX Contest', 650, ['Digital'], 24, [8, lastFull, 12]],
  ['All Asian DX Contest, Phone', 102, ['SSB'], 48, [9, nth(1), 0]],
  ['WAE DX Contest, SSB', 111, ['SSB'], 48, [9, nth(2), 0]],
  ['ARRL September VHF Contest', 113, ['CW', 'SSB', 'FM', 'Digital'], 33, [9, nth(2), 18]],
  ['Scandinavian Activity Contest, CW', 121, ['CW'], 24, [9, nth(3), 12]],
  ['CQ Worldwide DX Contest, RTTY', 130, ['RTTY'], 48, [9, lastFull, 0]],
  ['Oceania DX Contest, Phone', 142, ['SSB'], 24, [10, nth(1), 6]],
  ['Oceania DX Contest, CW', 151, ['CW'], 24, [10, nth(2), 6]],
  ['Scandinavian Activity Contest, SSB', 131, ['SSB'], 24, [10, nth(2), 12]],
  ['Worked All Germany Contest', 163, ['CW', 'SSB'], 24, [10, nth(3), 15]],
  ['CQ Worldwide DX Contest, SSB', 172, ['SSB'], 48, [10, lastFull, 0]],
  ['ARRL Sweepstakes Contest, CW', 177, ['CW'], 30, [11, nth(1), 21]],
  ['WAE DX Contest, RTTY', 183, ['RTTY'], 48, [11, nth(2), 0]],
  ['JIDX Phone Contest', 184, ['SSB'], 30, [11, nth(2), 7]],
  ['ARRL Sweepstakes Contest, SSB', 178, ['SSB'], 30, [11, nth(3), 21]],
  ['CQ Worldwide DX Contest, CW', 192, ['CW'], 48, [11, lastFull, 0]],
  ['ARRL 160-Meter Contest', 194, ['CW'], 42, [12, nth(1), -2]],
  ['ARRL 10-Meter Contest', 199, ['CW', 'SSB'], 48, [12, nth(2), 0]],
  ['Stew Perry Topband Challenge', 207, ['CW'], 24, [12, holidays, 15]],
  // No fixed rule, but big when they come round
  ['UK/EI DX Contest, CW', null, ['CW'], 24], ['UK/EI DX Contest, SSB', null, ['SSB'], 24], ['CQ Worldwide VHF Contest', null, [], 27],
].map(([name, ref, modes, hours, ...when]) => ({ name, ref, modes, hours, when }));

/** The computed editions of the big contests that start in [from, to]. */
export function comingMajors(from, to) {
  const out = [], first = new Date(from).getUTCFullYear();
  for (const { name, ref, modes, hours, when } of MAJORS) {
    for (const [month, rule, offset] of when) for (let y = first; y <= first + 1; y++) {
      const start = rule(y, month) + offset * HOUR;
      if (start < from || start > to) continue;
      out.push({ name, start, end: start + hours * HOUR - 60_000, modes, url: `https://www.contestcalendar.com/contestdetails.php?ref=${ref}` });
    }
  }
  return out;
}

const plainName = (name) => name.toLowerCase().replace(/\binternational\b/g, 'inter').replace(/\bcontest\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const MAJOR_BY_NAME = new Map(MAJORS.map((m) => [plainName(m.name), m]));
/** The big contest an entry is an edition of. Stew Perry also has small warm-ups in other months. */
function majorOf(name, start) {
  const m = MAJOR_BY_NAME.get(plainName(name));
  const season = m?.when.map(([month]) => month);
  if (!m || !season.length) return m ?? null;
  const month = new Date(start + 2 * HOUR).getUTCMonth() + 1; // some start two hours before the weekend
  return season.includes(month) ? m : null;
}

// ── The contest calendar ────────────────────────────────────────────────────

const TAGS = { cw: 'CW', ssb: 'SSB', phone: 'SSB', rtty: 'RTTY', dig: 'Digital', digital: 'Digital', ft8: 'Digital', ft4: 'Digital', psk: 'Digital', fm: 'FM' };
const WORDS = [['CW', /\bcw\b|telegraph|\bcwt\b/i], ['SSB', /\bssb\b|phone|sideband/i], ['RTTY', /\brtty\b/i], ['Digital', /\b(digi|digital|ft8|ft4|psk\d*|jt65)\b/i], ['FM', /\bfm\b/i]];
const inOrder = (modes) => WORDS.map(([mode]) => mode).filter((mode) => modes.includes(mode));

/** iCalendar times; the calendar gives all of them in UTC. "20261226" alone is a whole day. */
const icalTime = (v) => {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?Z?)?$/.exec(v?.trim() ?? '');
  return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0) : NaN;
};

/** The calendar's iCalendar file to { name, start, end, tags, url }. */
export function parseIcal(text) {
  const file = String(text ?? '').replace(/\r/g, '');
  if (!/^BEGIN:VCALENDAR/m.test(file)) throw new Error('the contest calendar had an unknown form');
  if (!/^END:VCALENDAR/m.test(file)) throw new Error('the contest calendar was cut off');
  const out = [];
  let seen = 0;
  // Long lines are folded: a line that starts with a blank belongs to the one before
  for (const [, event] of file.replace(/\n[ \t]/g, '').matchAll(/^BEGIN:VEVENT\n([\s\S]*?)^END:VEVENT/gm)) {
    seen += 1;
    const field = (name) => new RegExp(`^${name}(?:;[^:\n]*)?:(.*)$`, 'm').exec(event)?.[1]
      .replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? ' ' : c));
    const name = tidy(field('SUMMARY')), from = field('DTSTART'), start = icalTime(from);
    const end = field('DTEND') ? icalTime(field('DTEND')) : from?.includes('T') ? NaN : start + DAY;
    if (!name || !(end > start)) continue;
    const tags = [...(field('DESCRIPTION') ?? '').matchAll(/#([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase());
    out.push({ name, start, end, tags, url: link(field('URL')) });
  }
  if (seen && !out.length) throw new Error('none of the contests could be read');
  return out;
}

/** "Dec 28" in the year that puts it nearest to now. */
const nearest = (month, day, now) => {
  const y = new Date(now).getUTCFullYear(), m = MONTHS.indexOf(month);
  return m < 0 ? NaN : [y - 1, y, y + 1].map((year) => Date.UTC(year, m, day)).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
};
// "0000Z-0200Z, Dec 23" and "1500Z, Dec 26 to 1500Z, Dec 27", more than once for contests in several parts
const PART = /(\d\d)(\d\d)Z(?:, ([A-Z][a-z]{2}) (\d{1,2}))?(?:\s*-\s*| to )(\d\d)(\d\d)Z, ([A-Z][a-z]{2}) (\d{1,2})/g;

/** The calendar's RSS file to { name, start, end, tags, url }. It says nothing about modes. */
export function parseRss(xml, now) {
  const items = rssItems(xml, 'the contest list'), out = [];
  for (const { title, link: url, description } of items) {
    const parts = [...description.matchAll(PART)].map(([, h, min, mon, d, h2, min2, mon2, d2]) => [
      nearest(mon ?? mon2, Number(d ?? d2), now) + h * HOUR + min * 60_000, nearest(mon2, Number(d2), now) + h2 * HOUR + min2 * 60_000]);
    const start = Math.min(...parts.map((p) => p[0])), end = Math.max(...parts.map((p) => p[1]));
    if (title && parts.length && end > start) out.push({ name: tidy(title), start, end, tags: [], url: link(url) });
  }
  if (items.length && !out.length) throw new Error('none of the contests could be read');
  return out;
}

/**
 * The files list what starts from yesterday on. A contest that began on Friday
 * evening may be missing on Sunday although it is still running, so those are
 * carried over from the previous answer.
 */
export const keepRunning = (list, previous, now) => [...list, ...(previous ?? []).filter((c) => c.start <= now && c.end > now
  && !list.some((d) => d.name === c.name && d.start === c.start))];

/**
 * One list from both files (either may be null), with the big contests of the
 * following weeks added from their rules.
 */
export function mergeContests(ical, rss, now) {
  const found = new Map();
  const add = ({ name, start, end, tags = [], modes, url }) => {
    const id = `${slug(name)}-${stamp(start)}`, old = found.get(id), major = majorOf(name, start);
    const known = modes ?? inOrder(tags.map((t) => TAGS[t]));
    const guessed = WORDS.filter(([, re]) => re.test(name)).map(([mode]) => mode);
    const small = tags.includes('wkly') || end - start <= 4 * HOUR + 60_000;
    found.set(id, {
      id, name, start, end,
      modes: known.length ? known : old?.modes.length ? old.modes : guessed.length ? guessed : major?.modes ?? [],
      size: major ? 'major' : small ? 'minor' : 'normal',
      url: url ?? old?.url ?? null,
    });
  };
  const listed = [...(rss ?? []), ...(ical ?? [])]; // the iCalendar entries come last and win: they know the modes
  listed.forEach(add);
  // Within the days the calendar covers it is the only authority: contests do get moved or cancelled
  const covered = Math.max(now, ...listed.map((c) => (Math.floor(c.start / DAY) + 1) * DAY));
  comingMajors(covered, now + 35 * DAY).forEach(add);
  return [...found.values()]
    .filter((c) => c.end > now && (c.size === 'major' || c.start <= now + 8 * DAY))
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.name < b.name ? -1 : 1));
}

/** Either file is enough, so trouble is worth a word only when both are out of date. */
export function contests(now = Date.now()) {
  const parts = [feed('contests.ical'), feed('contests.rss')], loaded = parts.filter((f) => f.data);
  const { freshMs, source } = parts[0], at = loaded.length ? Math.max(...loaded.map((f) => f.at)) : null;
  const current = at !== null && now - at <= freshMs;
  return {
    data: loaded.length ? mergeContests(parts[0].data, parts[1].data, now) : null,
    at, freshMs, error: current ? null : parts.map((f) => f.error).find(Boolean) ?? null, source,
  };
}

// ── DXpeditions ─────────────────────────────────────────────────────────────

// "Nov 8-Dec 29, 2026", "Dec 28, 2026-Jan 5, 2027", "Dec 8-22, 2026", "Jan 5, 2027"
const SPAN = /^([A-Z][a-z]{2})[a-z]* (\d{1,2})(?:, (\d{4}))?(?:\s*-\s*(?:([A-Z][a-z]{2})[a-z]* )?(\d{1,2}))?(?:, (\d{4}))?$/;
export function parseSpan(text) {
  const [, m1, d1, y1, m2, d2, y2] = SPAN.exec(text.trim().replace(/[\u2013\u2014]/g, '-')) ?? [];
  const a = MONTHS.indexOf(m1), b = m2 ? MONTHS.indexOf(m2) : a, year = Number(y2 ?? y1);
  if (a < 0 || b < 0 || !year) return null;
  const lastDay = Date.UTC(year, b, Number(d2 ?? d1));
  let start = Date.UTC(Number(y1 ?? year), a, d1);
  if (start > lastDay && !y1 && m2) start = Date.UTC(year - 1, a, d1); // "Dec 28-Jan 5, 2027"
  return start <= lastDay ? { start, end: lastDay + DAY - 1 } : null;
}

// A complete call, not just the prefix that the list gives while the rest is unknown or in the notes
const CALL = /^(?:[A-Z0-9]{1,4}\/)?(?:[A-Z]{1,2}|\d[A-Z]{1,2}|[A-Z]\d)\d{1,4}[A-Z]{1,5}(?:\/[A-Z0-9]{1,5})*$/;
const callsIn = (text) => text.toUpperCase().split(/[\s,;()&+]+/).filter((w) => CALL.test(w));

function whereIs(name, call, notes, dxcc) {
  const named = dxcc.entityByName(name), called = dxcc.lookupCall(call);
  if (!named || !called || named.dxcc === called.dxcc) return called ?? named;
  // Several countries share a prefix (JD1, VK9, FO), so the name counts. If the
  // island number contradicts the name and fits the call, the name is a slip.
  const iota = /\b(AF|AN|AS|EU|NA|OC|SA)-?\d{3}\b/.exec(notes)?.[1];
  return iota && iota !== named.cont && iota === called.cont ? called : named;
}

/**
 * ADXO's RSS file to Dxpedition[] without the rank, which is added when somebody
 * asks: the most-wanted list may arrive later than this one.
 * @param {{ entityByName: Function, lookupCall: Function }} dxcc
 */
export function parseDxpeditions(xml, now, dxcc) {
  const items = rssItems(xml, 'the DXpedition list'), out = new Map();
  let read = 0;
  for (const { title, description } of items) {
    const [, name, dates, stations, qsl] = /^(.+?):\s+(.+?)\s+--\s+(.+?)(?:\s+--\s*(?:QSL via:\s*(.*))?)?$/.exec(title) ?? [];
    const span = dates && parseSpan(dates);
    if (!span) continue;
    read += 1;
    if (span.end <= now) continue;

    // After four lines that repeat the title comes "Source: … --", then what we want
    const about = tidy(/(?:^|\n)\s*Source:[^\n]*--\s*\n([\s\S]*)$/.exec(description)?.[1], 1000);
    const [first, ...others] = callsIn(stations);
    const call = first ?? [...about.matchAll(/\bas ([^;]+)/g)].flatMap((m) => callsIn(m[1]))[0] ?? tidy(stations, 20).toUpperCase();
    const notes = tidy([others.length && `Also ${others.join(', ')}.`, about].filter(Boolean).join(' '), 300);
    const place = whereIs(name, call, notes, dxcc);
    const id = `${slug(call)}-${stamp(span.start).slice(0, 8)}`;
    if (out.has(id)) continue;
    out.set(id, {
      id, call, entity: place?.entity ?? tidy(name), dxcc: place?.dxcc ?? null, start: span.start, end: span.end,
      lat: place?.lat ?? null, lon: place?.lon ?? null, region: place?.region ?? null,
      notes, qsl: /^(tba|tbd|see info|\?*)$/i.test(qsl ?? '') ? null : tidy(qsl),
    });
  }
  if (!read) throw new Error('none of the DXpeditions could be read');
  return [...out.values()].sort((a, b) => a.start - b.start || (a.call < b.call ? -1 : 1));
}

export const dxpeditions = (now = Date.now()) => feed('dxpeditions', (list) => list
  .filter((d) => d.end > now && d.start <= now + 30 * DAY)
  .map((d) => ({ ...d, rank: d.dxcc === null ? null : rankOf(d.dxcc) })));

// ── Announced satellite operations ──────────────────────────────────────────

/** Spothole's alerts to SkyEvent[]: Hamsat (rovers) and ARISS (contacts with the space station) only. */
export function parseEvents(raw) {
  if (!Array.isArray(raw)) throw new Error('the answer had no list of announcements');
  const out = new Map();
  for (const a of raw) {
    const start = Math.round(a?.start_time * 1000), end = Math.round(a?.end_time * 1000);
    if (!(end > start) || !['Hamsat', 'ARISS'].includes(a.source)) continue;
    const comment = tidy(a.comment, 200), radio = tidy(a.freqs_modes, 100).replace(/^(\d+\.\d+) (up|down)\b/, '$1 MHz $2');
    const id = `${a.source.toLowerCase()}-${tidy(a.source_id ?? a.id, 60)}`;
    if (a.source === 'Hamsat') {
      const call = tidy(a.dx_calls?.[0], 20), sat = tidy(a.activity_refs?.[0]?.id, 30), grid = tidy(a.dx_grid, 10);
      if (!call || !sat) continue;
      const notes = [grid && `From ${grid}`, radio, comment].filter(Boolean).map((s) => s.replace(/\.$/, ''));
      out.set(id, { id, kind: 'satellite', name: `${call} on ${sat}`, start, end, notes: tidy(`${notes.join('. ')}.`, 300) });
    } else {
      const school = /^ARISS educational contact: (.+?) with (.+)$/.exec(comment), sstv = /SSTV/i.test(`${radio} ${comment}`);
      const name = school ? `ISS school contact: ${school[2]}` : sstv ? 'ISS slow-scan TV' : `ISS: ${comment.replace(/^ARISS:?\s*/, '')}`;
      out.set(id, { id, kind: 'ariss', name: tidy(name), start, end, notes: tidy([radio, school ? school[1] : comment].filter(Boolean).join('. '), 300) });
    }
  }
  return [...out.values()].sort((a, b) => a.start - b.start);
}

export const events = (now = Date.now()) => feed('events', (list) => list.filter((e) => e.end > now && e.start <= now + 7 * DAY));

// ── Where it all comes from ─────────────────────────────────────────────────

/** Ask only for changes; but an answer that can't be read must not count as seen. */
async function read(get, url, parse) {
  const raw = await get(url, { conditional: true });
  try { return parse(raw); } catch (err) { forget(url); throw err; }
}

const CONTESTS = { source: 'WA7BNM Contest Calendar', everyMs: 6 * HOUR, freshMs: 26 * HOUR };
defineFeed({
  key: 'contests.ical', ...CONTESTS, delayMs: 5_000,
  load: ({ previous, now }) => read(getText, 'https://www.contestcalendar.com/weeklycontcustom.php', (text) => keepRunning(parseIcal(text), previous, now)),
});
defineFeed({
  key: 'contests.rss', ...CONTESTS, delayMs: 12_000,
  load: ({ previous, now }) => read(getText, 'https://www.contestcalendar.com/calendar.rss', (xml) => keepRunning(parseRss(xml, now), previous, now)),
});
defineFeed({
  key: 'dxpeditions', source: 'NG3K ADXO', everyMs: 6 * HOUR, freshMs: 26 * HOUR, delayMs: 7_000,
  load: ({ now }) => read(getText, 'https://www.ng3k.com/adxo.xml', (xml) => parseDxpeditions(xml, now, { entityByName, lookupCall })),
});
defineFeed({
  key: 'events', source: 'Hamsat and ARISS, via Spothole', everyMs: 30 * 60_000, freshMs: 2 * HOUR, delayMs: 10_000,
  load: () => read(getJson, 'https://spothole.app/api/v3/alerts?activity=Satellite', parseEvents),
});
