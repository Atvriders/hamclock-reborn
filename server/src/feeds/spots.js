// Who is on the air right now, as reported by people: the DX cluster, and the
// programmes that send operators to parks and summits.
//
// Spothole (spothole.app) collects all of these, so normally one request every
// 75 seconds is enough, asking only for what came in since the last one. When it
// fails, or its last good answer is over five minutes old, HamQTH's cluster list
// and the POTA, SOTA and WWFF sites are asked directly until it is back.
//
// Each source is first turned into the same small "reports" (somebody heard this
// call on this frequency at this time). mergeReports() then makes one spot per
// station, band, kind of mode and programme out of the last hour of them.
import { defineFeed, getJson, getText, NotModified } from './core.js';
import { bareCall, entityByDxcc, lookupCall, looksLikeCall, rankOf } from './dxcc.js';
import { bandOf, distanceKm, regionOf } from '../shared/regions.js';

const MIN = 60_000, HOUR = 60 * MIN;
const FRESH = 5 * MIN;
const MOST = 400; // spots on the screen
const KEEP = 4000; // reports behind them; a big contest brings thousands an hour
const NEAR = 3; // kHz: still the same conversation
const RARE = 150; // most-wanted rank that makes a station interesting whatever else it does

// ── Modes ───────────────────────────────────────────────────────────────────

const MODES = new Map(Object.entries({
  CW: 'CW CWU CWT WPM', SSB: 'SSB USB LSB PHONE VOICE', AM: 'AM', FM: 'FM NFM', DV: 'DV C4FM DMR DSTAR D-STAR FREEDV',
  FT8: 'FT8 FT-8', FT4: 'FT4 FT-4', FT2: 'FT2 FT-2', JS8: 'JS8 JS8CALL', RTTY: 'RTTY', PSK: 'PSK PSK31 PSK63 PSK125 BPSK BPSK31 BPSK63 QPSK31',
  SSTV: 'SSTV', JT65: 'JT65 JT65A JT65B JT65C', Q65: 'Q65 Q65A Q65B Q65C Q65-30A Q65-30B Q65-60A Q65-60B Q65-60C', MSK144: 'MSK144', WSPR: 'WSPR',
  DIGI: 'DIGI DATA DIGITAL FSK MFSK OLIVIA CONTESTIA HELL VARA VARAC PACTOR PACKET PKT JT9 FST4 JTTY',
}).flatMap(([name, words]) => words.split(' ').map((w) => [w, name])));
// Ordinary words inside a sentence ("a hell of a signal", "data"), a mode only in a mode field
const VAGUE = new Set('PHONE VOICE DATA DIGITAL HELL PACKET DV'.split(' '));

const groupOf = (mode) => (!mode ? null : mode === 'CW' ? 'cw' : ['SSB', 'AM', 'FM', 'DV'].includes(mode) ? 'voice' : 'digital');
const modeField = (text) => MODES.get(String(text ?? '').trim().toUpperCase()) ?? null;

/** The mode somebody wrote in a comment. "Tnx FM Ohio" and "this AM" are not modes. */
function modeInText(text, khz) {
  for (const word of text.match(/[A-Za-z][A-Za-z0-9-]*/g) ?? []) {
    const mode = VAGUE.has(word.toUpperCase()) ? null : MODES.get(word.toUpperCase());
    if (mode === 'FM' && !(word === word.toUpperCase() && khz >= 29500)) continue;
    if (mode === 'AM' && !(word === 'AM' && guessMode(khz) === 'AM')) continue;
    if (mode) return mode;
  }
  return null;
}

// Dial frequencies of FT8 and FT4; the stations themselves sit up to 3 kHz higher
const FT8 = [1840, 3573, 5357, 7074, 10136, 14074, 18100, 21074, 24915, 28074, 50313, 50323, 144174];
const FT4 = [3575, 7047.5, 10140, 14080, 18104, 21140, 24919, 28180, 50318, 144170];
// The IARU band plans as [from kHz, mode]; null where several modes share the space
const PLAN = {
  '160m': [[0, 'CW'], [1838, 'DIGI'], [1843, 'SSB']],
  '80m': [[0, 'CW'], [3570, 'DIGI'], [3600, 'SSB']],
  '60m': [[0, null]],
  '40m': [[0, 'CW'], [7040, 'DIGI'], [7050, 'SSB']],
  '30m': [[0, 'CW'], [10130, 'DIGI']],
  '20m': [[0, 'CW'], [14070, 'DIGI'], [14112, 'SSB'], [14229.5, 'SSTV'], [14230.6, 'SSB']],
  '17m': [[0, 'CW'], [18095, 'DIGI'], [18110, 'SSB']],
  '15m': [[0, 'CW'], [21070, 'DIGI'], [21151, 'SSB']],
  '12m': [[0, 'CW'], [24915, 'DIGI'], [24930, 'SSB']],
  '10m': [[0, 'CW'], [28070, 'DIGI'], [28190, null], [28225, 'SSB'], [29000, 'AM'], [29200, null], [29510, 'FM']],
  '6m': [[0, 'CW'], [50100, 'SSB'], [50300, 'DIGI'], [50340, null], [51000, 'FM']],
  '2m': [[0, 'CW'], [144110, null], [144150, 'SSB'], [144400, null], [145000, 'FM']],
};
// American licences allow voice only further up; CW spreads into the gap
const PLAN_US = {
  '40m': [[0, 'CW'], [7070, 'DIGI'], [7100, null], [7125, 'SSB']],
  '20m': [[0, 'CW'], [14070, 'DIGI'], [14112, null], [14150, 'SSB'], [14229.5, 'SSTV'], [14230.6, 'SSB']],
  '15m': [[0, 'CW'], [21070, 'DIGI'], [21110, null], [21200, 'SSB']],
  '10m': [[0, 'CW'], [28070, 'DIGI'], [28150, null], [28300, 'SSB'], ...PLAN['10m'].slice(4)],
};
const AMERICAN = new Set([291, 6, 110, 202, 285]);

/** The likely mode on a frequency, from what people do there; null where it could be anything. */
export function guessMode(khz, dxcc = null) {
  const on = (dials) => dials.some((f) => khz >= f - 0.6 && khz <= f + NEAR);
  const band = bandOf(khz), us = AMERICAN.has(dxcc) && PLAN_US[band];
  if (!band) return null;
  // On 40 m American CW runs on past the FT4 channel, and Japan has an FT8 channel of its own
  if (us && band === '40m' && khz < 7070) return Math.abs(khz - 7047.5) < 0.3 ? 'FT4' : 'CW';
  if (on(FT8) || (dxcc === 339 && on([7041]))) return 'FT8';
  if (on(FT4)) return 'FT4';
  return (us || PLAN[band]).findLast(([from]) => khz >= from)[1];
}

// ── Reports ─────────────────────────────────────────────────────────────────

/** A comment fit to show: no links, mail addresses or control characters, at most 120 characters. */
export function cleanComment(text, max = 120) {
  // Strangers type these. Cut first, then look: a line of some thousand "@" would keep the patterns below busy for minutes.
  const whole = (s) => s.replace(/[\ud800-\udbff]$/, ''); // never half an emoji
  const t = whole(String(text ?? '').slice(0, 500))
    // Control characters, and the invisible ones that reverse or hide text
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/^\s*\[[^\]]*\b(?:feed|pota|sota|wwff|gma|parc)\b[^\]]*\]/i, ' ') // where GMA copied it from
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+|(?:https?:|www\.)\S*|\b(?:[\w-]+\.)+[a-z]{2,}\/\S*/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${whole(t.slice(0, max - 1)).trimEnd()}…`;
}

const KIND = { POTA: 'pota', SOTA: 'sota', WWFF: 'wwff' };
// Other programmes for going somewhere and being on the air. Everything else a
// spot can be labelled with (contest, satellite, club district …) stays plain DX.
const PLACES = new Set(('WWBOTA GMA HEMA WCA MOTA SIOTA ARLHS ILLW ZLOTA KRMNPA IOTA WOTA BOTA LLOTA History PPOTA UKCOTA WHOTA AUSParks Towers '
  + 'Tiles PARC BIWOTA COTA Railways Toilets APRSOTA Heritage WLOTA').split(' '));
const REFERENCE = {
  sota: /\b[A-Z0-9]{1,3}\/[A-Z]{2}-\d{3}\b/, wwff: /\b[A-Z0-9]{1,3}FF-\d{4}\b/,
  // Parks go by country code (DE-0123). Castles go by call prefix (DL-01234), and an IC-7300 is a radio
  pota: /(?<![\w/])(?!IC|FT|TS|DL|EA|EI|HA|HB|LZ|OE|OK|ON|SP|YO)[A-Z]{2}-\d{4,5}\b/,
};
const GRID = /\b[A-R]{2}\d\d(?:[A-X]{2}(?:\d\d)?)?\b/gi;
// How far (km) from the middle of the country or district a place may be
const WIDE = { 291: 5000, 1: 4500, 15: 5000, 54: 3000, 150: 4000, 318: 3500, 108: 3500, 13: 6000, 237: 2500, 130: 2500, 324: 2500, 100: 2500 };

const place = (lat, lon) => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)
  ? [Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4] : undefined);
const middle = (e) => (e ? [e.lat, e.lon] : undefined);
const km = (a, b) => distanceKm(a[0], a[1], b[0], b[1]);

/** The middle of a locator square, "FN31" or "JO65ab". */
export function gridPoint(text) {
  const g = text.toUpperCase(), at = (i, base) => g.charCodeAt(i) - base, fine = g.length >= 6;
  return [at(1, 65) * 10 + at(3, 48) - 90 + (fine ? (at(5, 65) + 0.5) / 24 : 0.5), at(0, 65) * 20 + at(2, 48) * 2 - 180 + (fine ? (at(4, 65) + 0.5) / 12 : 1)];
}

/**
 * Where the station is, from "FN31<TR>EM79" and the like. One of the two is the
 * spotter's: by custom the first, unless the distances clearly say otherwise.
 * Undefined without a locator, null when there is one that doesn't settle it.
 */
function locatorIn(text, home, byAt) {
  const found = [...text.matchAll(GRID)].filter(([g]) => !/^.{2}(?:73|88)$/.test(g)); // RR73, GL73
  if (!found.length) return undefined;
  const [a, b, more] = found.map(([g]) => gridPoint(g));
  if (more || (b && !home)) return null;
  if (!home) return place(...a); // a ship tells where it is
  const m = middle(home), far = (p, q) => (q ? km(p, q) : 0);
  if (b) return place(...(far(a, m) + far(b, byAt) + 50 < far(b, m) + far(a, byAt) ? a : b));
  // A lone one is whose end it is nearer to; within one country nobody can tell
  const theirs = /\b(?:in|from|at|my|to|here|de|en|em|im|aus|dans|desde)\s*$/i.test(text.slice(0, found[0].index));
  return theirs || (byAt && km(a, byAt) <= km(a, m)) ? null : place(...a);
}

const NOBODY = /^(?:N0CALL|NOCALL|N0NE|TEST)/;
const IBP = [14100, 18110, 21150, 24930, 28200]; // the worldwide beacon network
const isBeacon = (call, khz, mode, text) => /\/(?:B|BCN|BEACON)$/.test(call) || mode === 'WSPR' || /\b(?:beacon|bcn|ncdxf|wspr)\b/i.test(text)
  || (IBP.some((f) => Math.abs(khz - f) <= 0.5) && (!mode || mode === 'CW'));
const isTest = (text, own) => /\b(?:test(?:ing)?[\s,.-]+(?:spot|only|(?:please |pls )?ignore)|spot test|ignore (?:this|spot|test)|(?:please|pls) ignore)\b/i.test(text)
  || (own && /^\W*test(?:ing)?\W*$/i.test(text)); // on the cluster a bare "test" is somebody calling in a contest
// "QRT" is goodbye, "QRT in 10 min" and "QRT 2200z" are not yet
const saysGoodbye = (text) => /\bQRT\b(?!\s*(?:in|at|soon|by|after|around|about|\d|@|~|\?))/i.test(text) && !/\b(?:before|until|till|not|no|going|soon)\s+QRT\b/i.test(text);

/**
 * One report in the common form, or null for something nobody can work: not a
 * callsign, a beacon, a test, too old. Times are epoch ms, positions [lat, lon]
 * and only given when they are better than the middle of the country. What isn't
 * known is left out, because thousands of these are kept on disk.
 */
function report({ call, khz, t, by, byAt, mode, comment, refs = [], at, grid, dxcc, qrt, skimmer }, now) {
  const who = bareCall(call), f = Number(khz) > 0 ? Math.round(khz * 1000) / 1000 : undefined;
  const text = cleanComment(comment), via = /^RBN\b.*\bvia ([A-Z0-9/]+)/i.exec(text);
  const goodbye = /\bQRT\b/i.test(text) ? saysGoodbye(text) : Boolean(qrt);
  if (!looksLikeCall(who) || NOBODY.test(who) || (!f && !goodbye) || !Number.isFinite(t) || now - t > HOUR || t - now > 10 * MIN) return null;
  if (refs.some((r) => /TEST|-0+$/i.test(r.ref ?? ''))) return null;

  for (const [kind, form] of Object.entries(REFERENCE)) {
    const ref = form.exec(text)?.[0];
    if (ref && !refs.some((r) => r.kind === kind)) refs = [...refs, { kind, ref }];
  }
  const field = modeField(mode), said = field && field !== 'DIGI' ? field : modeInText(text, f) ?? field; // "MSK144" says more than DATA
  // A park may well be called Beacon Rock
  if (isBeacon(who, f, said, refs.length ? '' : text) || isTest(text, refs.length > 0 || who === bareCall(by))) return null;
  // Receivers that report whatever they decode; useful only to follow an activator
  if ((skimmer || via) && !refs.length) return null;

  const teller = bareCall(via?.[1] ?? by), home = lookupCall(who);
  const near = (p) => (p && (!home || km(p, middle(home)) <= (WIDE[home.dxcc] ?? 1500)) ? p : undefined);
  const written = locatorIn(text, home, byAt ?? middle(lookupCall(teller)));
  return {
    call: who, khz: f, t: Math.min(Math.round(t), now), by: looksLikeCall(teller) ? teller : undefined,
    // A home address is nobody's business: roughly is enough for a heading
    byAt: byAt && !via ? byAt.map((v) => Math.round(v * 10) / 10) : undefined,
    mode: said ?? undefined, comment: text || undefined, dxcc: Number(dxcc) || undefined,
    at: at ?? near(written === undefined ? grid : written), qrt: goodbye || undefined,
    // "FT8 -13 dB", "FT8 -16 dB 904 Hz CQ": written by a program
    auto: Boolean(via) || /[+-]?\d+ ?dB\b.{0,12}\b\d{2,4} ?Hz\b|^(?:FT\d|JS8|CW|RTTY|PSK\d*)? ?[+-]?\d+ ?dB$/i.test(text) || undefined,
    refs: refs.length ? refs.map(({ kind, ref, name, at: spot }) => ({
      kind, ref: /^[\w/. -]{2,24}$/.test(ref ?? '') ? ref : undefined, name: cleanComment(name) || undefined, at: spot,
    })) : undefined,
  };
}

/** Reads a list row by row. A bad row is skipped; if every row is bad, the source has changed. */
function readAll(rows, read, now, what) {
  if (!Array.isArray(rows)) throw new Error(`${what} had an unknown form`);
  let known = 0;
  const out = [];
  for (const row of rows) {
    try {
      const raw = read(row);
      if (!raw?.call || !Number.isFinite(raw.t)) continue;
      known++;
      const r = report(raw, now);
      if (r) out.push(r);
    } catch { /* one odd row */ }
  }
  if (rows.length && !known) throw new Error(`${what} had an unknown form`);
  return out;
}

/** Times without a zone are UTC in this hobby; JavaScript would take them for local time. */
const utc = (text) => Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(text ?? '') ? text : `${text}Z`);

const TRUSTED = new Set(['SPOT', 'ACTIVITY REF LOOKUP']);
export const parseSpothole = (raw, now) => readAll(raw, (s) => {
  const refs = (s.activity_refs ?? []).map((r) => ({
    kind: KIND[r.activity] ?? (PLACES.has(r.activity) ? 'other' : null), ref: r.id, name: r.name, at: place(r.latitude, r.longitude),
  })).filter((r) => r.kind);
  for (const a of s.activities ?? []) {
    const kind = KIND[a] ?? (PLACES.has(a) ? 'other' : null);
    if (kind && !refs.some((r) => r.kind === kind)) refs.push({ kind });
  }
  if (!refs.length && !['Cluster', 'API', undefined].includes(s.source)) refs.push({ kind: 'other' });
  const there = place(s.dx_latitude, s.dx_longitude);
  return {
    call: s.dx_call, khz: s.freq / 1000, t: s.time * 1000, by: s.de_call, comment: s.comment, qrt: s.qrt, skimmer: s.from_skimmer, dxcc: s.dx_dxcc_id, refs,
    // Its guesses from the band plan are made without knowing whose licence it is
    mode: s.mode_source === 'BANDPLAN' ? null : s.mode,
    // HOME QTH is the address on the licence, which says little about where a spotted station is
    at: TRUSTED.has(s.dx_location_source) ? there : undefined, grid: s.dx_location_source === 'GRID' ? there : undefined,
    byAt: s.de_location_source === 'HOME QTH' ? place(s.de_latitude, s.de_longitude) : undefined,
  };
}, now, 'the spot list');

export function parseHamqth(text, now) {
  // spotter^kHz^call^comment^HHMM YYYY-MM-DD^LoTW^eQSL^continent^band^country^DXCC, and a comment may hold a ^ too
  const rows = String(text ?? '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('^'));
  if (!rows.length) throw new Error('the cluster list was empty');
  return readAll(rows, (c) => {
    const time = /^(\d\d)(\d\d) (\d{4}-\d\d-\d\d)$/.exec(c.at(-7)?.trim() ?? '');
    return time && c.length >= 11 && { by: c[0], khz: Number(c[1]), call: c[2], comment: c.slice(3, -7).join(' '), t: utc(`${time[3]}T${time[1]}:${time[2]}`), dxcc: c.at(-1) };
  }, now, 'the cluster list');
}

export const parsePota = (raw, now) => readAll(raw, (s) => !s.invalid && ({
  call: s.activator, khz: Number(s.frequency), t: utc(s.spotTime), by: s.spotter, mode: s.mode, comment: s.comments,
  refs: [{ kind: 'pota', ref: s.reference, name: s.name, at: place(s.latitude, s.longitude) }],
}), now, 'the list of parks');

export const parseSota = (raw, now) => readAll(raw, (s) => (s.type === 'TEST' ? { call: s.activatorCallsign, t: 0 } : s.timeStamp && s.summitCode !== 'DEPRECATED' && {
  call: s.activatorCallsign, khz: s.frequency * 1000, t: utc(s.timeStamp), by: s.callsign, mode: s.mode, comment: s.comments, qrt: s.type === 'QRT',
  refs: [{ kind: 'sota', ref: s.summitCode, name: s.summitName, at: place(s.latitude, s.longitude) }],
}), now, 'the list of summits');

export const parseWwff = (raw, now) => readAll(raw, (s) => ({
  call: s.activator, khz: s.frequency_khz, t: s.spot_time * 1000, by: s.spotter, mode: s.mode, comment: s.remarks,
  refs: [{ kind: 'wwff', ref: s.reference, name: s.reference_name, at: place(s.latitude, s.longitude) }],
}), now, 'the list of reserves');

/** Adds new reports to the kept ones: newest first, each only once, nothing over an hour old. */
export function addReports(kept, fresh, now) {
  const all = new Map();
  for (const r of [...fresh, ...(Array.isArray(kept) ? kept : [])]) {
    const id = [r.call, r.khz, r.t, r.by, r.comment].join('|');
    if (now - r.t <= HOUR && !all.has(id)) all.set(id, r);
  }
  return [...all.values()].sort((a, b) => b.t - a.t).slice(0, KEEP);
}

// ── From reports to spots ───────────────────────────────────────────────────

// K1ABC and K1ABC/P are one station; W1AW/0 and W1AW/9 are two
const station = (call) => call.replace(/\/(?:P|M|A|QRPP?|PM|MP|LH)(?=\/|$)/g, '');

/** @returns the Spot[] of src/data/types.ts, newest first */
export function mergeReports(reports, now) {
  const live = reports.filter((r) => now - r.t <= HOUR).sort((a, b) => b.t - a.t || Number(b.qrt ?? 0) - Number(a.qrt ?? 0));
  // A program that posts everything it decodes, under a person's call
  const typed = new Map();
  for (const r of live) if (r.auto && !r.refs) typed.set(r.by, (typed.get(r.by) ?? 0) + 1);

  // Going from new to old, everything after a goodbye is over: an activator goes
  // home, but a special event may have other operators on other bands
  const gone = new Map(), onBand = new Map();
  for (const r of live) {
    const who = station(r.call), band = r.khz ? bandOf(r.khz) ?? `${Math.round(r.khz / 1000)}MHz` : null;
    if (r.qrt) { gone.set(who, [...(gone.get(who) ?? []), r.refs ? null : band]); continue; }
    if (gone.get(who)?.some((b) => b === null || b === band) || (r.auto && !r.refs && typed.get(r.by) > 3)) continue;
    const key = `${who}-${band}`;
    if (!onBand.has(key)) onBand.set(key, []);
    onBand.get(key).push(r);
  }

  const spots = [];
  for (const [key, list] of onBand) {
    const home = lookupCall(list[0].call) ?? (/\/(?:MM|AM)$/.test(list[0].call) ? null : entityByDxcc(list.find((r) => r.dxcc)?.dxcc));
    // Without a stated mode, one that others stated right there beats the band plan
    const groups = new Map(), unsure = [];
    for (const r of list) {
      const mode = r.mode ?? list.find((x) => x.mode && Math.abs(x.khz - r.khz) <= NEAR)?.mode ?? guessMode(r.khz, home?.dxcc);
      if (!mode) { unsure.push(r); continue; }
      const g = groupOf(mode);
      groups.set(g, [...(groups.get(g) ?? []), r]);
    }
    if (unsure.length) {
      const [g, known] = groups.entries().next().value ?? ['any', []];
      groups.set(g, [...known, ...unsure].sort((a, b) => b.t - a.t));
    }
    for (const [group, same] of groups) {
      const kinds = new Set(same.flatMap((r) => r.refs?.map((x) => x.kind) ?? []));
      if (kinds.size > 1) kinds.delete('other'); // the same outing, copied by another site
      for (const kind of kinds.size ? kinds : ['dx']) spots.push(oneSpot(same, kind, home, `${key}-${group}`));
    }
  }
  spots.sort((a, b) => b.t - a.t || a.id.localeCompare(b.id));
  if (spots.length <= MOST) return spots;
  // On a contest weekend the newest 400 are ten minutes of contest. Keep what is rare, and the activators
  const keep = new Set([...spots.filter((s) => s.rank !== null && s.rank <= RARE), ...spots.filter((s) => s.kind !== 'dx').slice(0, 150)].slice(0, 300));
  for (const s of spots) if (keep.size < MOST) keep.add(s);
  return spots.filter((s) => keep.has(s));
}

/** @param list  reports of one station on one band in one kind of mode, newest first */
function oneSpot(list, kind, home, key) {
  const top = list[0], here = list.filter((r) => Math.abs(r.khz - top.khz) <= NEAR), teller = list.find((r) => r.by);
  const others = new Set(list.map((r) => r.by && station(r.by)).filter((by) => by && by !== station(top.call)));

  let mode = here.find((r) => r.mode)?.mode ?? null, modeGuessed = false;
  if (!mode || mode === 'DIGI') {
    const guess = guessMode(top.khz, home?.dxcc);
    if (guess && (!mode || groupOf(guess) === 'digital') && guess !== mode) [mode, modeGuessed] = [guess, true];
  }

  const out = list.map((r) => r.refs?.filter((x) => x.kind === kind && x.ref)).find((r) => r?.length), ref = out?.[0];
  const twin = ref && list.flatMap((r) => r.refs ?? []).filter((x) => x.ref === ref.ref), more = out ? new Set(out.map((x) => x.ref)).size - 1 : 0;
  const name = twin?.find((x) => x.name)?.name, exact = twin?.find((x) => x.at)?.at ?? list.find((r) => r.at)?.at;
  const [lat, lon] = exact ?? (home ? [home.lat, home.lon] : [null, null]);

  const rank = home ? rankOf(home.dxcc) : null, from = teller && (teller.byAt ?? middle(lookupCall(teller.by)));
  // An island programme is a detail when the country itself is rare
  const shown = kind === 'other' && rank !== null && rank <= RARE ? 'dx' : kind;
  return {
    id: `${key}-${shown}`, kind: shown, call: top.call, khz: top.khz, band: bandOf(top.khz), mode, modeGuessed, t: top.t,
    entity: home?.entity ?? null, dxcc: home?.dxcc ?? null, rank, region: exact ? regionOf(lat, lon) : home?.region ?? null, lat, lon, exact: Boolean(exact),
    by: teller?.by ?? null, byLat: from?.[0] ?? null, byLon: from?.[1] ?? null, spotters: Math.max(1, others.size),
    ref: ref?.ref ?? null, refName: name ? `${name}${more ? ` and ${more} more` : ''}` : null,
    comment: (here.find((r) => r.comment && !r.auto) ?? here.find((r) => r.comment))?.comment ?? '',
  };
}

// ── Asking for them ─────────────────────────────────────────────────────────

const FIELDS = 'dx_call,dx_latitude,dx_longitude,dx_location_source,dx_dxcc_id,de_call,de_latitude,de_longitude,de_location_source,'
  + 'mode,mode_source,freq,time,received_time,comment,activities,activity_refs,qrt,from_skimmer,source';
// Everything but the automatic receivers (RBN, APRS)
const SOURCES = 'Cluster,API,POTA,SOTA,WWFF,WWBOTA,GMA,HEMA,ParksNPeaks,ZLOTA,WOTA,LLOTA,Towers,Tiles,PARC,History,PPOTA,UKCOTA,WHOTA,AUSParks,Heritage';

/** @param seen  epoch seconds by its clock of the newest report we have, null at the start */
export function spotholeUrl(seen, now) {
  // It keeps an hour. A second of overlap costs nothing, each report counts once
  const since = Math.max(Math.floor(seen ?? 0) - 1, Math.floor((now - HOUR) / 1000));
  return `https://spothole.app/api/v3/spots?${new URLSearchParams({ received_since: since, limit: 1500, source: SOURCES, fields: FIELDS })}`;
}

let saved = 0;
const main = defineFeed({
  key: 'spots.spothole', source: 'Spothole', everyMs: 75_000, freshMs: FRESH, delayMs: 3_000,
  load: async ({ previous, state, now }) => {
    // It is one person's hobby server: never twice in a minute, and up to ten minutes of peace while it is down
    if (now < state.rest) throw state.why;
    try {
      const raw = await getJson(spotholeUrl(previous?.seen, now), { timeout: 20_000 });
      const reports = addReports(previous?.reports, parseSpothole(raw, now), now);
      if (raw.length || !state.news) state.news = now;
      if (now - state.news > 10 * MIN) throw new Error('nothing new for ten minutes');
      state.fails = 0;
      // Saving every answer would wear out a memory card, and the next request fills the gap anyway
      main.persist = now - saved >= 5 * MIN;
      if (main.persist) saved = now;
      return { seen: raw.reduce((t, s) => Math.max(t, Number(s.received_time) || 0), previous?.seen ?? 0) || null, reports };
    } catch (err) {
      state.fails = (state.fails ?? 0) + 1;
      state.rest = now + Math.min(10, 2 ** (state.fails - 1)) * MIN - 1_000;
      state.why = err;
      throw err;
    }
  },
});
const inTrouble = (now) => main.at === null || main.error !== null || now - main.at > FRESH;

const backup = (key, source, load) => {
  const f = defineFeed({
    key: `spots.${key}`, source: `${source} (standing by)`, everyMs: 2 * MIN, freshMs: FRESH, delayMs: 20_000,
    load: async ({ previous, now }) => {
      const needed = inTrouble(now);
      f.source = needed ? source : `${source} (standing by)`;
      if (needed) return { asked: now, reports: addReports(previous?.reports, await load(now), now) };
      if (previous) throw new NotModified();
      return { asked: null, reports: [] };
    },
  });
  return Object.assign(f, { name: source });
};
const backups = [
  backup('hamqth', 'HamQTH', async (now) => parseHamqth(await getText('https://www.hamqth.com/dxc_csv.php?limit=60'), now)),
  backup('pota', 'POTA', async (now) => parsePota(await getJson('https://api.pota.app/spot/activator'), now)),
  backup('sota', 'SOTA', async (now) => parseSota(await getJson('https://api-db2.sota.org.uk/api/spots/10/all/all'), now)),
  backup('wwff', 'WWFF', async (now) => parseWwff(await getJson('https://spots.wwff.co/static/spots.json'), now)),
];

let made = { key: '', spots: [] };

/** Feed<Spot[]>: the last hour, newest first. */
export function spots(now = Date.now()) {
  const alone = !inTrouble(now), parts = alone ? [main] : [main, ...backups];
  const helping = alone ? [] : backups.filter((f) => f.data?.asked && now - f.data.asked <= FRESH);
  const times = [main.at, ...helping.map((f) => f.data.asked)].filter((t) => t !== null);
  const feed = { data: null, at: times.length ? Math.max(...times) : null, freshMs: FRESH, error: null, source: helping.map((f) => f.name).join(', ') || main.source };
  if (!alone) {
    const broken = backups.find((f) => f.error && !helping.includes(f));
    feed.error = !helping.length ? main.error : broken ? `${broken.name} ${broken.error}` : null;
  }
  if (feed.at === null) return feed;

  const key = [Math.floor(now / 15_000), ...parts.map((f) => f.at)].join();
  if (made.key !== key) made = { key, spots: mergeReports(parts.flatMap((f) => f.data?.reports ?? []), now) };
  return { ...feed, data: made.spots };
}
