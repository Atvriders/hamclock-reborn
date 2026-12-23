// Nets: the ones meeting on the air right now, and the ones to expect today.
//
// Net controls keep their check-in lists on the NetLogger servers, so the open
// lists are the live nets. Everything but the start time is typed by hand, and
// it shows. Only HF and 6 m are kept: the rest are repeaters that reach a county
// or two, and talkgroups that aren't on a frequency at all.
import { defineFeed, feed, feedData, getText } from './core.js';
import { bandOf } from '../shared/regions.js';

const LIST_URL = 'https://www.netlogger.org/api/GetActiveNets.php';
const PAST_URL = 'https://www.netlogger.org/api/GetPastNets.php?Interval=7';
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : Number.parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
});
const tidy = (s, max = 120) =>
  String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** "7.185 MHz", "7073", "3916.00", "7.178.5" to kHz; null for "7.xxx", "TG 3141" and "EchoLink". */
export function khzOf(text) {
  const s = String(text ?? '').replace(',', '.');
  if (/[x?]|tg|talk|link|node/i.test(s)) return null;
  const [whole, ...rest] = /\d+(?:\.\d+)*/.exec(s)?.[0].split('.') ?? [];
  const n = Number(`${whole}.${rest.join('')}`);
  // A whole number below 1000 is a band or a channel, not a frequency
  if (!(n > 0) || (n < 1000 && !rest.length)) return null;
  return Math.round((n < 1000 ? n * 1000 : n) * 100) / 100;
}

// ── Names ───────────────────────────────────────────────────────────────────

// Ordinary words short enough to be mistaken for the initials of a club
const WORDS = new Set(('AFTER BAND BIG BIRD BIRDS BLUE BOAT BUNCH CHAT CITY CLUB COAST DAILY DAWN DAY EARLY EAST FAMILY FARM FIRST FRIDAY GROUP '
  + 'HAM HAMS HAPPY HEARD HILLS HOUR LAKE LAKES LATE LONE METER METERS MONDAY NET NETS NIGHT NOON NORTH OPEN PARTY POWER RADIO RIVER ROUND '
  + 'SOUTH STATE STATES SUNDAY SWAP TABLE TALK TALL TIME TRADE TRAIL WATCH WEEKLY WEST WOMEN WORLD YOUNG YOUTH').split(' '));
const SMALL = new Set('A AND AT FOR FROM IN OF ON OR THE TO WITH'.split(' '));
const KNOWN = { YLSYSTEM: 'YL System' };
const isWord = (w) => WORDS.has(w) || SMALL.has(w) || (w.length > 5 && /[AEIOU]/.test(w) && !/(ARS|ARC|ARES|RACES)$/.test(w));

/** "RV RADIO NETWORK HF NET" -> "RV Radio Network HF Net", while "OMISS SSB NET" stays what it is. */
export function calmName(raw) {
  const name = tidy(raw).replace(/^[a-z]+(?= )/, (w) => w[0].toUpperCase() + w.slice(1));
  const caps = name.match(/[A-Z]/g)?.length ?? 0, small = name.match(/[a-z]/g)?.length ?? 0;
  const shouted = caps > 3 * small && name.match(/[A-Z]+/g).some((w) => w !== 'NET' && isWord(w));
  if (!shouted) return name;
  return name.replace(/(?<![\w'])[A-Z]+(?![\w'])/g, (w, at) => KNOWN[w]
    ?? (at && SMALL.has(w) ? w.toLowerCase() : isWord(w) ? w[0] + w.slice(1).toLowerCase() : w));
}

/** Calls in capitals, first names not: "k8rkz", "KD8LNO-JAY", "BIG JOHN". */
const person = (raw) => tidy(raw, 60).replace(/\w+/g, (w) => (/\d/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()));
/** SSB, CW and FT8 are initials; OLIVIA isn't. */
const modeName = (raw) => tidy(raw, 20).replace(/\b[A-Z]{5,}\b/g, (w) => w[0] + w.slice(1).toLowerCase());

// ── The lists ───────────────────────────────────────────────────────────────

/** The rows of an answer, each as a function that reads one of its columns. */
function rowsOf(xml) {
  const text = String(xml ?? '');
  // Trouble is reported inside a perfectly successful answer
  if (/<ResponseCode>\s*429/.test(text)) throw new Error('NetLogger is busy and asked us to wait');
  if (!/<ServerList>/.test(text)) throw new Error('NetLogger sent no list of nets');
  if (!/<\/ServerList>/.test(text)) throw new Error('the list of nets was cut off');
  return [...text.matchAll(/<Net>([\s\S]*?)<\/Net>/g)]
    .map(([, row]) => (tag) => unescape(new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(row)?.[1] ?? '').trim());
}
const nameOf = (field) => calmName(field('AltNetName') || field('NetName'));
const moment = (text) => {
  const d = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text);
  return d ? Date.UTC(d[1], d[2] - 1, d[3], d[4], d[5], d[6]) : NaN;
};

/** Where to find a net with a radio, or null for one that isn't on HF or 6 m. */
function onAir(field, name) {
  const mode = modeName(field('Mode')), khz = khzOf(field('Frequency')), band = khz && bandOf(khz);
  if (!band || band === '2m' || /\btest(ing)?\b/i.test(name)) return null;
  // A talkgroup number can look like a frequency on 80 m; the other columns give it away
  if (/cm|^\s*(2|1\.25)\s*m/i.test(field('Band')) || /dmr|allstar|echolink|irlp|zello|wires/i.test(mode)) return null;
  if (band === '6m' && khz >= 51_000 && /fm/i.test(mode)) return null; // repeaters again
  return { name, khz, band, mode };
}

export function parseNets(xml) {
  const rows = rowsOf(xml), nets = new Map();
  let read = 0;
  for (const field of rows) {
    const name = nameOf(field), since = moment(field('Date')), listeners = Number.parseInt(field('SubscriberCount'), 10);
    if (!name || Number.isNaN(since) || !(listeners >= 0)) continue;
    read += 1;
    const where = onAir(field, name);
    if (!where) continue;
    // The frequency often gets filled in or changed later, so it's no part of the id
    const id = `${field('NetName').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${new Date(since).toISOString().replace(/\D/g, '').slice(0, 12)}`;
    nets.set(id, { id, ...where, since, control: person(field('NetControl')), listeners });
  }
  if (rows.length && !read) throw new Error('none of the nets could be read');
  return [...nets.values()].sort((a, b) => b.listeners - a.listeners || (a.name < b.name ? -1 : 1));
}

/** The nets of the past week and when each opened its list. The answer also holds the loggers' addresses; those stay out. */
export function parsePast(xml) {
  const rows = rowsOf(xml), past = [];
  let read = 0;
  for (const field of rows) {
    const name = nameOf(field), t = moment(field('Date')), end = moment(field('ClosedAt'));
    if (!name || Number.isNaN(t) || Number.isNaN(end)) continue;
    read += 1;
    // A list closed again within minutes was a mistake, one closed by NetLogger's staff no net
    const where = end - t >= 5 * MINUTE && field('Assassinated') !== 'Y' && onAir(field, name);
    if (where) past.push({ ...where, t });
  }
  if (!read) throw new Error('none of the past nets could be read');
  return past;
}

// ── What to expect ──────────────────────────────────────────────────────────

const TOGETHER = 45 * MINUTE; // lists of the same net open this close to the same hour
const sameName = (n) => n.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
const clock = (t) => ((t % DAY) + DAY) % DAY;
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

/** One net's meetings, grouped by the hour of the day they start at. */
function sittings(meetings) {
  const list = meetings.map((m) => ({ ...m, at: clock(m.t) })).sort((a, b) => a.at - b.at);
  // Midnight is an hour like any other: start counting after the longest silence
  let start = 0, silence = -1;
  list.forEach((m, i) => { const gap = clock(m.at - list[(i + list.length - 1) % list.length].at) || (list.length > 1 ? 0 : DAY); if (gap > silence) { silence = gap; start = i; } });
  const groups = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[(start + i) % list.length], last = groups.at(-1);
    if (last && clock(m.at - last[0].at) <= TOGETHER) last.push(m); else groups.push([m]);
  }
  return groups;
}

/**
 * The nets to expect in the next 24 hours, soonest first. Nobody publishes a
 * timetable, so last week is the timetable: a net is expected if it met at this
 * hour on this day last week, or on six of the past seven days. `days` tells on
 * how many of the seven, and it matters: tried on 22 December 2026, 20 of the 23
 * nets with six or seven days met again, but only 5 of the 11 with just the one.
 */
export function expected(past, live, now) {
  const names = new Map(), out = [];
  for (const m of past) { const k = sameName(m); if (names.has(k)) names.get(k).push(m); else names.set(k, [m]); }
  for (const [name, meetings] of names) for (const group of sittings(meetings)) {
    const from = group[0].at, at = from + middle(group.map((m) => clock(m.at - from)));
    const start = Math.round((now + clock(at - now)) / (5 * MINUTE)) * 5 * MINUTE;
    const days = new Set(group.map((m) => Math.round((start - m.t) / DAY)).filter((d) => d >= 1 && d <= 7));
    if (!days.has(7) && days.size < 6) continue;
    if (live.some((n) => sameName(n) === name && Math.abs(n.since - start) < 2 * TOGETHER)) continue;
    const { name: title, khz, band, mode } = group.reduce((a, b) => (b.t > a.t ? b : a));
    out.push({ id: `${name}-${start / MINUTE}`, name: title, khz, band, mode, start, days: days.size });
  }
  return out.sort((a, b) => a.start - b.start || b.days - a.days || (a.name < b.name ? -1 : 1));
}

// ── The feeds ───────────────────────────────────────────────────────────────

// NetLogger asks for no more than one call a minute, whatever the call is for
let next = 0;
async function ask(url, opts) {
  const wait = Math.max(0, next - Date.now());
  next = Date.now() + wait + 61_000;
  if (wait) await new Promise((done) => { setTimeout(done, wait).unref?.(); });
  return getText(url, opts);
}
defineFeed({
  key: 'nets', source: 'NetLogger', everyMs: 3 * MINUTE, freshMs: 10 * MINUTE, delayMs: 3_000,
  load: async () => parseNets(await ask(LIST_URL)),
});
defineFeed({
  key: 'netsPast', source: 'NetLogger', everyMs: 6 * 60 * MINUTE, freshMs: 2 * DAY, delayMs: 5_000,
  load: async () => parsePast(await ask(PAST_URL, { timeout: 40_000 })),
});

export const nets = () => feed('nets');
export const netsAhead = () => feed('netsPast', (past) => expected(past, feedData('nets') ?? [], Date.now()));
