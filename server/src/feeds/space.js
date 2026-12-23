// Space weather: NOAA's Space Weather Prediction Center for nearly everything,
// N0NBH's band ratings, and NASA's pictures of the sun.
//
// One feed per upstream file, so a slow or broken one can't blank the others.
// space() puts the pieces together when somebody asks, and that is also when
// anything tied to the clock is worked out ("today", "the last 24 hours", "the
// present three hours"), so it stays right between polls and when a source is down.
//
// NOAA has renamed fields and reshaped these files without notice. Fields are
// looked up by name in either shape, and what can't be read becomes null: the one
// mistake this file must not make is to turn a blank into a quiet sun.
import { setTimeout as after } from 'node:timers/promises';
import { defineFeed, feed, forget, getBuffer, getJson, getText, keep, kept, NotModified, plainError } from './core.js';
import { BANDS } from '../shared/regions.js';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const dayOf = (t) => t - (t % DAY); // midnight UTC
const slotOf = (t) => t - (t % (5 * MIN));

// ── Reading what they send ──────────────────────────────────────────────────

const none = (what) => { throw new Error(`answer had no ${what}`); };

/** A number or null. Number(null) and Number('') are 0, which is how a blank becomes "all quiet". */
const num = (v) => {
  const given = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '');
  return given && Number.isFinite(Number(v)) ? Number(v) : null;
};

/** The number if it can be true. Gaps are written as -1, -999, -99999 and so on. */
const sane = (v, lo, hi) => { const n = num(v); return n !== null && n >= lo && n <= hi ? n : null; };

/** "2026-12-22T21:00:00": always UTC, with or without the Z, sometimes with a space for the T. */
const utc = (s) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T _](\d\d):(\d\d)(?::(\d\d))?)?/.exec(s);
  return m && Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0);
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026 Dec 22 0538 UTC", the way NOAA's bulletins write it. */
const telex = (s) => {
  const m = /(\d{4}) +([a-z]{3}) +(\d{1,2})(?: +(\d\d)(\d\d))?/i.exec(s);
  const month = m ? MONTHS.findIndex((name) => name.slice(0, 3).toLowerCase() === m[2].toLowerCase()) : -1;
  return month < 0 ? null : Date.UTC(m[1], month, m[3], m[4] ?? 0, m[5] ?? 0);
};

/** Text for the screen: no control characters, single spaces, a sensible length. */
const clean = (s, max = 300) => String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max);

/**
 * Rows as objects with lower-case keys, from a list of objects or from a header
 * row followed by lists. NOAA has used both for the same file.
 */
export function rows(raw) {
  let list = Array.isArray(raw) ? raw : [raw];
  if (Array.isArray(list[0])) {
    const [names, ...lines] = list;
    list = lines.filter(Array.isArray).map((line) => Object.fromEntries(names.map((name, i) => [name, line[i]])));
  }
  return list.filter((r) => r && typeof r === 'object')
    .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v])));
}

/** The latest of some { value, at } that has both, whatever order they come in; null if none has. */
const newest = (list) => list.filter((r) => r && r.value !== null && r.at !== null)
  .reduce((a, b) => (a && a.at >= b.at ? a : b), null);

/**
 * Fetch and parse, or learn that nothing has changed. After an answer we
 * couldn't use, the next one must come in full: a "not modified" would count
 * the old data as confirmed.
 */
async function read(get, url, parse) {
  try {
    return parse(await get(url, { conditional: true }));
  } catch (err) {
    if (!(err instanceof NotModified)) forget(url);
    throw err;
  }
}

// ── The Earth's magnetic field ──────────────────────────────────────────────

/** NOAA's running estimate of the planetary K, one row a minute. */
export function parseKp(raw) {
  return newest(rows(raw).map((r) => ({ value: sane(r.estimated_kp ?? r.kp_index, 0, 9), at: utc(r.time_tag) }))) ?? none('Kp values');
}

/** Three-hour values in order of time, one per period, bad rows left out. */
const periods = (list) => {
  const good = list.filter((p) => p.t !== null && p.kp !== null);
  return [...new Map(good.map((p) => [p.t, p])).values()].sort((a, b) => a.t - b.t);
};

/** Observed three-hour Kp, oldest first. */
export function parseKpPast(raw) {
  const past = periods(rows(raw).map((r) => ({ t: utc(r.time_tag), kp: sane(r.kp, 0, 9) })));
  return past.length ? past : none('Kp values');
}

// The lowest Kp of storm levels G1 to G5
const STORM = [4.6, 5.6, 6.6, 7.6, 8.9];

/** Three-hour Kp still to come, oldest first. The file starts with a week of observed values. */
export function parseKpNext(raw) {
  const next = periods(rows(raw).filter((r) => !/^observed$/i.test(r.observed)).map((r) => {
    const kp = sane(r.kp, 0, 9);
    return { t: utc(r.time_tag), kp, g: Number(/G([1-5])/.exec(r.noaa_scale)?.[1] ?? STORM.filter((k) => kp >= k).length) };
  }));
  return next.length ? next : none('Kp forecast');
}

// ap for every third of a Kp step, 0o to 9o: the standard conversion
const AP = [0, 2, 3, 4, 5, 6, 7, 9, 12, 15, 18, 22, 27, 32, 39, 48, 56, 67, 80, 94, 111, 132, 154, 179, 207, 236, 300, 400];

/**
 * Planetary A of the newest day that has all eight periods: the mean of their
 * ap, which gives the figures in NOAA's own daily table. Dated at noon, so the
 * day reads the same in nearly every time zone.
 */
export function dailyA(past) {
  const days = new Map();
  for (const { t, kp } of past) days.set(dayOf(t), [...(days.get(dayOf(t)) ?? []), AP[Math.round(kp * 3)]]);
  const full = [...days].filter(([, ap]) => ap.length === 8);
  return newest(full.map(([day, ap]) => ({ value: Math.round(ap.reduce((a, b) => a + b) / 8), at: day + DAY / 2 })));
}

// ── Solar wind ──────────────────────────────────────────────────────────────

const latest = (raw, what) => {
  const list = rows(raw).map((r) => ({ ...r, at: utc(r.time_tag ?? r.timestamp) })).filter((r) => r.at !== null);
  return list.sort((a, b) => b.at - a.at)[0] ?? none(what);
};

/** A field by any name it has had. Blank means the instrument is out; no known name at all means the file has changed. */
const field = (row, what, ...names) => row[names.find((name) => name in row) ?? none(what)];

export function parseWind(raw) {
  const row = latest(raw, 'wind speed');
  return { at: row.at, speed: sane(field(row, 'wind speed', 'proton_speed', 'windspeed', 'speed'), 100, 3000) };
}

export function parseMagnet(raw) {
  const row = latest(raw, 'magnetic field');
  return { at: row.at, bz: sane(field(row, 'Bz', 'bz_gsm', 'bz'), -200, 200), bt: sane(field(row, 'Bt', 'bt'), 0, 200) };
}

/**
 * These files hold only the latest value and the full record is 1.7 MB, so we
 * write down our own: one sample per five minutes, for a day.
 */
export function keepSample(past, at, value) {
  if (value === null) return past;
  return [...past.filter(([t]) => t !== slotOf(at) && t > at - DAY), [slotOf(at), value]].sort((a, b) => a[0] - b[0]);
}

// ── X-rays and flares ───────────────────────────────────────────────────────

const CLASSES = { X: 1e-4, M: 1e-5, C: 1e-6, B: 1e-7, A: 1e-8 };
const classFlux = (cls) => CLASSES[cls[0]] * Number(cls.slice(1));

/** "M2.4". NOAA cuts the second decimal off rather than rounding, and so do we. */
export function flareClass(flux) {
  const letter = Object.keys(CLASSES).find((c) => flux >= CLASSES[c]) ?? 'A';
  return `${letter}${(Math.floor((flux / CLASSES[letter]) * 10 + 1e-9) / 10).toFixed(1)}`;
}

const inOrder = (peaks) => [...peaks].sort((a, b) => a[0] - b[0]);

/** The long channel, 0.1-0.8 nm: its newest value, and the strongest of every five minutes. */
export function parseXrays(raw) {
  const peaks = new Map();
  let last = null;
  for (const r of Array.isArray(raw) ? raw : []) {
    if (r?.energy !== '0.1-0.8nm') continue;
    const at = utc(r.time_tag), flux = sane(r.flux, 1.01e-9, 1); // NOAA writes 1e-9 when nothing was measured
    if (at === null || flux === null) continue;
    const brief = Number(flux.toPrecision(3)), slot = slotOf(at);
    peaks.set(slot, Math.max(peaks.get(slot) ?? 0, brief));
    if (!last || at > last.at) last = { flux: brief, cls: flareClass(flux), at };
  }
  return last ? { last, past: inOrder(peaks) } : none('X-ray values');
}

/** Adds a newer stretch to what we have. Both may hold part of the same five minutes. */
export function joinXrays(old, fresh) {
  const peaks = new Map(old?.past);
  for (const [t, flux] of fresh.past) peaks.set(t, Math.max(peaks.get(t) ?? 0, flux));
  return { last: fresh.last, past: inOrder(peaks).filter(([t]) => t > fresh.last.at - DAY) };
}

/** All flares of the week. One that is still going on has no end yet. */
export function parseFlares(raw) {
  if (!Array.isArray(raw)) none('flare list');
  const list = raw.map((r) => ({
    begin: utc(r?.begin_time), max: utc(r?.max_time), end: utc(r?.end_time), cls: /^[ABCMX]\d+(\.\d+)?$/.exec(r?.max_class)?.[0],
  })).filter((f) => f.begin !== null && f.max !== null && f.cls);
  return raw.length && !list.length ? none('readable flares') : list; // a week without any does happen
}

/** Flares that peaked in the last 24 hours, newest first: C-class and up, and the day's largest whatever its size. */
export function recentFlares(list, now) {
  const day = list.filter((f) => f.max > now - DAY).sort((a, b) => b.max - a.max);
  const largest = day.reduce((a, b) => (a && classFlux(a.cls) >= classFlux(b.cls) ? a : b), null);
  return day.filter((f) => f === largest || classFlux(f.cls) >= CLASSES.C);
}

// ── The sun's daily figures ─────────────────────────────────────────────────

/** 10.7 cm flux, measured three times a day. The file is newest first, but it's the dates that count. */
export function parseFlux(raw, now) {
  const list = rows(raw).filter((r) => (num(r.frequency) ?? 2800) === 2800)
    .map((r) => ({ value: sane(r.flux, 50, 1000), at: utc(r.time_tag) })).filter((r) => r.at <= now);
  return newest(list) ?? none('flux values');
}

/** NOAA's table of the last 30 days: the newest sunspot number and, as a second source, the flux of 20:00 UTC. */
export function parseDaily(text) {
  const days = [...text.matchAll(/^(\d{4}) (\d\d) (\d\d) +(\S+) +(\S+)/gm)]
    .map(([, y, m, d, flux, ssn]) => ({ day: Date.UTC(y, m - 1, d), flux, ssn }));
  const ssn = newest(days.map((r) => ({ value: sane(r.ssn, 0, 1000), at: r.day + DAY / 2 })));
  const flux = newest(days.map((r) => ({ value: sane(r.flux, 50, 1000), at: r.day + 20 * HOUR })));
  return ssn || flux ? { ssn, flux } : none('daily figures');
}

/**
 * Percent chance of flares and proton storms, day by day. A row is issued at
 * 22:00 UTC on its `date` for the three days after it, so "1_day" is the day
 * after that date. Where rows overlap, the later one counts.
 */
export function parseChances(raw) {
  const days = new Map();
  const issues = rows(raw).map((r) => ({ ...r, issued: utc(r.date) })).filter((r) => r.issued !== null).sort((a, b) => a.issued - b.issued);
  for (const r of issues) for (const n of [1, 2, 3]) {
    const [m, x, proton] = ['m_class', 'x_class', '10mev_protons'].map((name) => sane(r[`${name}_${n}_day`], 0, 100));
    const day = r.issued + n * DAY;
    if (m !== null && x !== null && proton !== null) days.set(day, { day, m, x, proton });
  }
  return days.size ? [...days.values()].sort((a, b) => a.day - b.day) : none('flare chances');
}

/** Today and the two days after it, up to the first day without a forecast. */
export function chancesFrom(days, now) {
  const known = [];
  for (let day = dayOf(now); known.length < 3; day += DAY) {
    const found = days.find((d) => d.day === day);
    if (!found) break;
    known.push(found);
  }
  return { m: known.map((d) => d.m), x: known.map((d) => d.x), proton: known.map((d) => d.proton) };
}

/** The 27-day outlook, issued once a week. */
export function parseOutlook(text) {
  const days = [...text.matchAll(/^(\d{4} [a-z]{3} \d\d) +(\d+) +(\d+) +(\d+)[ \r]*$/gim)]
    .map(([, date, sfi, ap, kp]) => ({ day: telex(date), sfi: Number(sfi), ap: Number(ap), kp: Number(kp) })).filter((d) => d.day !== null);
  return days.length ? days : none('outlook table');
}

// ── What it does here ───────────────────────────────────────────────────────

/** NOAA's R, S and G scales at present, key "0". The other keys are yesterday and the forecast. */
export function parseScales(raw) {
  const now = raw?.['0'], [r, s, g] = ['R', 'S', 'G'].map((k) => sane(now?.[k]?.Scale, 0, 5));
  if (r === null && s === null && g === null) none('scales');
  return { r, s, g, at: utc(`${now.DateStamp} ${now.TimeStamp}`) };
}

/**
 * Power of the aurora over each hemisphere in GW, from the table's last usable
 * line. `at` is when the solar wind behind it was measured; the figure itself
 * is for about 80 minutes later. The table starts afresh at midnight UTC.
 */
export function parsePower(text) {
  const lines = [...text.matchAll(/^(\d{4}-\d\d-\d\d_\d\d:\d\d)\s+\S+\s+(\S+)\s+(\S+)/gm)]
    .map(([, at, north, south]) => ({ north: sane(north, 1, 2000), south: sane(south, 1, 2000), at: utc(at) }));
  return lines.filter((r) => r.north !== null && r.south !== null).at(-1) ?? none('aurora power');
}

/** Highest frequency absorbed anywhere, from D-RAP's world table. On a quiet day every cell is 0.0. */
export function parseAbsorption(text) {
  const cells = [...text.matchAll(/^ *-?\d+ *\|(.*)$/gm)].flatMap(([, line]) => line.trim().split(/\s+/))
    .map((v) => sane(v, 0, 100)).filter((v) => v !== null);
  if (!cells.length) none('absorption table');
  return { mhz: cells.reduce((a, b) => Math.max(a, b)), at: utc(/valid at *: *([\d-]+ [\d:]+)/i.exec(text)?.[1]) };
}

const D_LAT = 2, D_LON = 4, ROWS = 180 / D_LAT + 1, COLS = 360 / D_LON;

/** OVATION's 65,160 points, thinned to the highest chance around each grid point. `at` is the time the map is for. */
export function parseAurora(raw) {
  const at = utc(raw?.['Forecast Time']) ?? none('aurora map');
  const pct = Buffer.alloc(ROWS * COLS);
  for (const point of Array.isArray(raw.coordinates) ? raw.coordinates : []) {
    const lon = sane(point?.[0], -180, 360), lat = sane(point?.[1], -90, 90), chance = sane(point?.[2], 0, 100);
    if (lon === null || lat === null || chance === null) continue;
    const cell = Math.round((lat + 90) / D_LAT) * COLS + (Math.round((lon + 180) / D_LON) % COLS);
    pct[cell] = Math.max(pct[cell], Math.round(chance));
  }
  // There is always some aurora near the poles; none anywhere means the model had nothing to work with
  if (!pct.some((v) => v > 0)) none('aurora map');
  return { at, lat0: -90, lon0: -180, dLat: D_LAT, dLon: D_LON, rows: ROWS, cols: COLS, pct: pct.toString('base64') };
}

// ── Watches, warnings and alerts ────────────────────────────────────────────
// NOAA writes these like telegrams. Each becomes one plain sentence.

const LEVELS = ['', 'Minor', 'Moderate', 'Strong', 'Severe', 'Extreme']; // NOAA's words for 1 to 5
const monthOf = (t) => new Date(t).getUTCMonth(), dateOf = (t) => new Date(t).getUTCDate();
const date = (t) => `${dateOf(t)} ${MONTHS[monthOf(t)]}`;
const listed = (list) => (list.length < 2 ? list.join() : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
/** "20 and 21 December", "31 December and 1 January" */
const dates = (days) => listed(days.map((t, i) => (days[i + 1] && monthOf(days[i + 1]) === monthOf(t) ? String(dateOf(t)) : date(t))));

// One function per kind of message. `n` has the message's fields ready to use:
// moment is " at 15:07Z", period " until 12:00Z on 21 December". Besides `text`
// a function can return
//   topic, strength   a newer notice on a topic replaces older ones that aren't stronger
//   from, to          … but only those about the same event
//   until             when it is over

function stormWatch([, category, orMore], n) {
  const year = new Date(n.issued).getUTCFullYear();
  const days = [...n.body.matchAll(/\b([a-z]{3}) +(\d{1,2}) *: *G([1-5])/gi)].map(([, month, day, level]) => {
    const t = telex(`${year} ${month} ${day}`);
    return { level: Number(level), t: t !== null && t < n.issued - 180 * DAY ? telex(`${year + 1} ${month} ${day}`) : t }; // issued in December for January
  }).filter((d) => d.t !== null);
  const name = (level) => `(G${level}${orMore && level === Number(category) ? ' or stronger' : ''})`;
  if (!days.length) return { text: `${LEVELS[category]} geomagnetic storm ${name(Number(category))} expected.`, until: n.issued + 3 * DAY };
  // The strongest first: "Severe geomagnetic storm (G4) expected 20 January, minor (G1) 21 January."
  const [first, ...rest] = [...new Set(days.map((d) => d.level))].sort((a, b) => b - a);
  const on = (level) => dates(days.filter((d) => d.level === level).map((d) => d.t));
  const others = rest.map((level) => `, ${LEVELS[level].toLowerCase()} ${name(level)} ${on(level)}`).join('');
  return { text: `${LEVELS[first]} geomagnetic storm ${name(first)} expected ${on(first)}${others}.`, until: Math.max(...days.map((d) => d.t)) + DAY };
}

function kIndex([, k, orMore], n) {
  const g = Number(k) - 4, storm = `${LEVELS[g]} geomagnetic storm (G${g}`;
  const text = n.kind === 'warning'
    ? (g ? `${storm}, Kp ${k}${orMore ? ' or higher' : ''}) expected${n.period}.` : `Kp 4 expected${n.period}, just below storm level.`)
    : (g ? `${storm}): Kp reached ${k}${n.moment}.` : `Kp reached 4${n.moment}, just below storm level.`);
  return { topic: `Kp ${n.kind}`, strength: g, text };
}

const flareAlert = ([, cls], n) => ({ topic: 'flare', from: n.began, to: n.began, text: `X-ray flare reached ${cls}${n.moment}.` });

function flareSummary([, cls], n) {
  const peak = n.time('Maximum Time'), r = n.scale('R');
  const flare = `${n.get('X-?ray Class') ?? `${cls} or stronger`} flare${peak ? ` peaked at ${n.clock(peak)}` : n.moment}`;
  const effect = r ? `, radio blackout on the daylit side (R${r}, ${LEVELS[r].toLowerCase()})` : '';
  return { topic: 'flare', from: n.began, to: n.ended, text: `${flare}${effect}.` };
}

// 10 MeV protons make the radiation storm (S scale, a step per factor of ten); 100 MeV ones come first and faster
function protons([, mev, pfu], n) {
  const s = mev === '10' ? Math.max(1, Math.min(5, Math.round(Math.log10(Number(pfu.replaceAll(',', '')))))) : 0;
  const storm = s ? `${LEVELS[s]} solar radiation storm (S${s})` : 'Burst of high-energy solar protons';
  const topic = `protons ${mev}`;
  if (n.kind === 'warning') return { topic: `${topic} warning`, text: `${storm} expected${n.period}.` };
  if (n.kind === 'alert') {
    const effect = s ? `HF paths over the poles ${s > 2 ? 'may be blacked out' : 'can fade'}` : 'a radiation storm can follow';
    return { topic, text: `${storm}${n.began ? ` since ${n.clock(n.began)}` : ''}, ${effect}.` };
  }
  const end = n.ended ? ` at ${n.clock(n.ended)}` : '', top = n.scale('S');
  if (!s) return { topic, text: `${storm} ended${end}.` };
  const peak = top ? ` after peaking at S${top} (${LEVELS[top].toLowerCase()})` : '';
  return { topic, text: `Solar radiation storm ${s > 1 ? `fell below S${s}` : 'ended'}${end}${peak}.` };
}

function radioSweep([, type], n) {
  if (type.toUpperCase() === 'IV') return { text: `Type IV solar radio burst${n.moment}, often a sign of a large eruption.` };
  const speed = num(/\d+/.exec(n.get('Estimated? Velocity'))?.[0]);
  return { text: `Type II solar radio burst${n.moment}, a sign of a shock wave moving out${speed ? ` at about ${speed} km/s` : ''}.` };
}

function radioBurst(_, n) {
  const peak = n.time('Maximum Time'), sfu = num(/[\d,]+/.exec(n.get('Peak Flux'))?.[0].replaceAll(',', ''));
  const size = sfu ? ` with ${sfu.toLocaleString('en-US')} sfu` : '';
  return { text: `Solar radio burst on 10 cm${peak ? `, strongest at ${n.clock(peak)}` : n.moment}${size}.` };
}

function shock(_, n) {
  const text = (what) => `Solar wind shock ${what}, a geomagnetic storm can follow.`;
  if (n.kind !== 'warning') return { topic: 'shock', from: n.began, to: n.began, text: text(`reached Earth${n.moment}`) };
  const due = n.from && n.until ? ` between ${n.clock(n.from)} and ${n.clock(n.until)}` : '';
  return { topic: 'shock', from: n.from, to: n.until, text: text(`due at Earth${due}`) };
}

function electrons(_, n) {
  const what = n.goesOn && n.began ? `have been above the alert level since ${date(n.began)}` : `passed the alert level${n.moment}`;
  return { topic: 'electrons', text: `High-energy electrons ${what}, a concern for satellites but not for HF.` };
}

const KINDS = [
  [/storm category G([1-5])( or greater)?/i, stormWatch],
  [/K-index of ([4-9])( or greater)?/i, kIndex],
  [/x-?ray flux exceeded ([A-Z]\d+)/i, flareAlert],
  [/x-?ray event exceeded ([A-Z]\d+)/i, flareSummary],
  [/proton.*?(\d+) *MeV.*?([\d,]+) *pfu/i, protons],
  [/type (II|IV) radio emission/i, radioSweep],
  [/10 *cm radio burst/i, radioBurst],
  [/sudden impulse/i, shock],
  [/electron.*?MeV/i, electrons],
];

/** For something NOAA has not sent before: its own headline, without the capitals. */
function sentence(headline) {
  const shouting = headline === headline.toUpperCase();
  const keep = (w) => /\d|^(NOAA|SWPC|CME|HF|VHF|GPS|UTC|GOES)\b/.test(w) || (!shouting && /[A-Z]/.test(w.slice(1)));
  const text = headline.split(' ').map((w) => (keep(w) ? w : w.toLowerCase())).join(' ').replace(/[.\s]+$/, '').slice(0, 280);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** One message as { id, kind, issued, text, ends, … }. `ends` are the earlier ones it replaces; a cancellation has no text. */
export function readNotice(row) {
  const lines = String(row.message ?? '').split(/[\r\n]+/).map((line) => clean(line)).filter(Boolean);
  const get = (label) => lines.map((line) => new RegExp(`^${label} *: *(.+)$`, 'i').exec(line)?.[1]).find(Boolean) ?? null;
  const time = (label) => telex(get(label));
  const issued = utc(row.issue_datetime) ?? time('Issue Time');
  const rest = lines.filter((line) => !/^(space weather message code|serial number|issue time) *:/i.test(line));
  if (issued === null || !rest.length) return null;

  // "EXTENDED WARNING: Geomagnetic K-index of 4 expected"
  const headline = /^(?:(EXTENDED|CONTINUED|CANCEL(?:LED)?) +)?(WATCH|WARNING|ALERT|SUMMARY) *: *(.+)$/i;
  const [, change = '', kind, title] = rest.map((line) => headline.exec(line)).find(Boolean)
    ?? [null, '', 'summary', rest[0].replace(/^[A-Z ]+: */, '')];
  if (!title) return null;
  const code = clean(get('Space Weather Message Code') ?? row.product_id, 12);
  const others = /^(?:cancel|extension to|continuation of) serial number *: *(.+)$/i;
  const ends = lines.flatMap((line) => others.exec(line)?.[1].match(/\d+/g) ?? []).map((serial) => `${code}-${serial}`);
  const notice = { id: `${code}-${get('Serial Number') ?? issued}`, kind: kind.toLowerCase(), issued, ends };
  if (/^cancel/i.test(change)) return { ...notice, text: null };

  const clock = (t) => `${new Date(t).toISOString().slice(11, 16)}Z${dayOf(t) === dayOf(issued) ? '' : ` on ${date(t)}`}`;
  const began = time('Threshold Reached') ?? time('Begin Time') ?? time('Observed');
  const from = time('Valid From'), until = time('Now Valid Until') ?? time('Valid To');
  const later = from !== null && from > issued + 30 * MIN;
  const n = {
    ...notice, body: lines.join('\n'), get, time, clock, began, from, until,
    ended: time('End Time'), goesOn: /^continued/i.test(change),
    scale: (letter) => Number(new RegExp(`${letter}([1-5])`).exec(get('NOAA Scale'))?.[1] ?? 0),
    moment: began === null ? ` by ${clock(issued)}` : ` at ${clock(began)}`,
    period: until === null ? '' : later ? ` from ${clock(from)} to ${clock(until)}` : ` until ${clock(until)}`,
  };
  for (const [re, tell] of KINDS) {
    const m = re.exec(title);
    if (m) return { ...notice, until, ...tell(m, n) };
  }
  return { ...notice, until, text: sentence(title) };
}

/** Whether newer notice `a` leaves nothing to say for older `b`: same topic and event, at least as strong, not over sooner. */
const replaces = (a, b) => a.topic !== undefined && a.topic === b.topic
  && (a.strength ?? 0) >= (b.strength ?? 0) && (a.until ?? Infinity) >= (b.until ?? 0)
  && (a.from ?? -Infinity) <= (b.to ?? Infinity) && (a.to ?? Infinity) >= (b.from ?? -Infinity);

/** A month of messages, newest first, without the replaced, repeated and cancelled ones. */
export function parseNotices(raw) {
  if (!Array.isArray(raw)) none('alert list');
  const all = rows(raw).map(readNotice).filter(Boolean).sort((a, b) => b.issued - a.issued);
  if (raw.length && !all.length) none('readable alerts');
  const ended = new Set(all.flatMap((n) => n.ends));
  // A storm watch replaces every earlier one, even when it has itself been cancelled since
  const watch = all.find((n) => n.kind === 'watch' && n.text);
  const kept = [];
  for (const n of all) {
    if (!n.text || ended.has(n.id) || (n.kind === 'watch' && n !== watch)) continue;
    if (!kept.some((k) => k.id === n.id || k.text === n.text || replaces(k, n))) kept.push(n);
  }
  return kept.map(({ id, kind, issued, text, until }) => ({ id, kind, issued, text: clean(text), until: until ?? null }));
}

/** Those that still matter: watches and warnings until they run out, the others for 48 hours. */
export function currentNotices(list, now) {
  return list.filter((n) => (n.until === null ? n.issued > now - 48 * HOUR : n.until > now))
    .map(({ id, kind, issued, text }) => ({ id, kind, issued, text }));
}

// ── N0NBH's band ratings ────────────────────────────────────────────────────

const BAND_IDS = BANDS.map((b) => b.id);

/** "80m-40m" stands for 80, 60 and 40 m */
function bandsIn(name) {
  const [first, last = first] = String(name).split('-').map((b) => BAND_IDS.indexOf(b.trim()));
  return first < 0 || last < first ? [] : BAND_IDS.slice(first, last + 1);
}

/** Elements of one name with their attributes. The file is flat, so this is all the XML we need. */
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}\\b([^>]*)>([^<]*)</${name}>`, 'gi'))].map(([, attributes, text]) => ({
  ...Object.fromEntries([...attributes.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map(([, k, v]) => [k.toLowerCase(), clean(v, 40)])),
  text: clean(text, 40),
}));

/** "europe_6m" -> "Europe 6 m", "northern_hemi" -> "Northern Hemisphere" */
const place = (s) => String(s ?? '').replace(/hemi$/, 'hemisphere').replaceAll('_', ' ')
  .replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/(\d)m$/, '$1 m');

export function parseRatings(xml, now) {
  const out = { day: {}, night: {}, noise: null, vhf: [] };
  for (const { name, time, text } of tags(xml, 'band')) {
    const rating = ['Good', 'Fair', 'Poor'].find((r) => r.toLowerCase() === text.toLowerCase());
    const half = /^day$/i.test(time) ? out.day : /^night$/i.test(time) ? out.night : null;
    if (rating && half) for (const id of bandsIn(name)) half[id] = rating;
  }
  if (!Object.keys(out.day).length && !Object.keys(out.night).length) none('band ratings');
  // The page would go on answering if its updates stopped. "21 Oct 2026 1912 GMT"
  const updated = telex(tags(xml, 'updated')[0]?.text.replace(/^(\d+) (\w+) (\d+)/, '$3 $2 $1'));
  if (updated !== null && now - updated > DAY) throw new Error(`not updated since ${date(updated)}`);

  const noise = tags(xml, 'signalnoise')[0]?.text;
  if (/^S\d/i.test(noise)) out.noise = noise;
  out.vhf = tags(xml, 'phenomenon').filter((p) => p.name && p.text)
    .map((p) => ({ name: clean(`${p.name.replace(/^vhf-aurora$/i, 'VHF Aurora')} ${place(p.location)}`), state: p.text }));
  return out;
}

// ── The feeds ───────────────────────────────────────────────────────────────
// Each stays fresh through two missed polls. The delays keep a restart from
// asking for everything in the same second.

const json = (file, parse) => read(getJson, `https://services.swpc.noaa.gov/${file}`, parse);
const table = (file, parse) => read(getText, `https://services.swpc.noaa.gov/${file}`, parse);
const noaa = (name, everyMin, freshMin, delayMs, load) => defineFeed({
  key: `space.${name}`, source: 'NOAA SWPC', everyMs: everyMin * MIN, freshMs: freshMin * MIN, delayMs, load,
});

noaa('kp', 3, 15, 300, () => json('json/planetary_k_index_1m.json', parseKp));
noaa('wind', 4, 20, 600, async ({ previous }) => {
  const now = await json('products/summary/solar-wind-speed.json', parseWind);
  return { ...now, past: keepSample(previous?.past ?? [], now.at, now.speed) };
});
noaa('magnet', 4, 20, 900, async ({ previous }) => {
  const now = await json('products/summary/solar-wind-mag-field.json', parseMagnet);
  return { ...now, past: keepSample(previous?.past ?? [], now.at, now.bz) };
});
noaa('xrays', 5, 20, 1_200, async ({ previous, now }) => {
  // The whole day once, then a file a quarter of the size, as long as it overlaps what we have
  const span = previous && now - previous.last.at < 5 * HOUR ? '6-hour' : '1-day';
  return joinXrays(previous, await json(`json/goes/primary/xrays-${span}.json`, parseXrays));
});
noaa('scales', 5, 20, 1_500, () => json('products/noaa-scales.json', parseScales));
noaa('notices', 5, 20, 2_500, () => json('products/alerts.json', parseNotices));
noaa('flares', 5, 20, 3_000, () => json('json/goes/primary/xray-flares-7-day.json', parseFlares));
noaa('absorption', 5, 20, 3_500, () => table('text/drap_global_frequencies.txt', parseAbsorption));
noaa('power', 5, 20, 4_000, () => table('text/aurora-nowcast-hemi-power.txt', parsePower));
noaa('kpPast', 15, 60, 4_500, () => json('products/noaa-planetary-k-index.json', parseKpPast));
noaa('kpNext', 30, 120, 5_000, () => json('products/noaa-planetary-k-index-forecast.json', parseKpNext));
noaa('flux', 30, 120, 5_500, ({ now }) => json('json/f107_cm_flux.json', (raw) => parseFlux(raw, now)));
noaa('daily', 60, 240, 6_000, () => table('text/daily-solar-indices.txt', parseDaily));
noaa('chances', 60, 240, 6_500, () => json('json/solar_probabilities.json', parseChances));
noaa('outlook', 360, 26 * 60, 7_000, () => table('text/27-day-outlook.txt', parseOutlook));
noaa('aurora', 10, 40, 8_000, () => json('json/ovation_aurora_latest.json', parseAurora));
defineFeed({
  key: 'space.ratings', source: 'N0NBH, HamQSL', everyMs: HOUR, freshMs: 4 * HOUR, delayMs: 9_000,
  load: ({ now }) => read(getText, 'https://www.hamqsl.com/solarxml.php', (xml) => parseRatings(xml, now)),
});

// ── What the screen gets ────────────────────────────────────────────────────

// The feeds behind SpaceWeather, and what to call one that is out of order
const PARTS = {
  kp: 'Kp', kpPast: 'past Kp', kpNext: 'Kp forecast', wind: 'solar wind speed', magnet: 'solar wind field', xrays: 'X-rays', flares: 'flares',
  scales: 'NOAA scales', power: 'aurora power', absorption: 'HF absorption', flux: 'solar flux', daily: 'sunspot number', chances: 'flare chances',
};

/** "X-rays: could not be reached", for parts that are both failing and out of date. */
function trouble(part, now) {
  const reasons = new Map();
  for (const [key, name] of Object.entries(PARTS)) {
    const { at, freshMs, error } = part[key];
    if (error && (at === null || now - at > freshMs)) reasons.set(error, [...(reasons.get(error) ?? []), name]);
  }
  return [...reasons].map(([why, names]) => {
    if (names.length === Object.keys(PARTS).length) return why;
    return `${listed(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names)}: ${why}`;
  }).join('; ') || null;
}

/** Speed and Bz are recorded apart, because either can fail; the screen gets them side by side. */
function windRecord(speeds, bzs, now) {
  const slots = new Map();
  for (const [key, list] of [['speed', speeds], ['bz', bzs]]) {
    for (const [t, v] of list) if (t > now - DAY) slots.set(t, { ...(slots.get(t) ?? { t, speed: null, bz: null }), [key]: v });
  }
  return [...slots.values()].sort((a, b) => a.t - b.t);
}

/** One Feed<SpaceWeather> from its parts, { kp: Feed, wind: Feed, … }. */
export function mergeSpace(part, now) {
  const loaded = Object.keys(PARTS).map((key) => part[key]).filter((f) => f.data !== null);
  const out = { data: null, at: null, freshMs: 15 * MIN, error: trouble(part, now), source: 'NOAA SWPC' };
  if (!loaded.length) return out;

  // Figures that reach the screen without a time of their own are left out once they are old
  const current = ({ data, at, freshMs }) => (data && now - at <= freshMs && (data.at === null || now - data.at <= 2 * HOUR) ? data : null);
  const scales = current(part.scales), daily = part.daily.data, xrays = part.xrays.data;
  const kpPast = (part.kpPast.data ?? []).filter((p) => p.t + 3 * HOUR <= now), last = kpPast.at(-1);

  // Two instruments share one `at`: if one lags behind the other, its value is no longer "now"
  const wind = part.wind.data, magnet = part.magnet.data;
  const at = Math.max(wind?.at ?? 0, magnet?.at ?? 0) || null;
  const inStep = (r) => (r && at - r.at <= 30 * MIN ? r : null);

  out.at = Math.max(...loaded.map((f) => f.at));
  out.data = {
    sfi: newest([part.flux.data, daily?.flux]),
    ssn: daily?.ssn ?? null,
    kp: newest([part.kp.data, last && { value: last.kp, at: last.t + 3 * HOUR }]),
    ap: dailyA(kpPast),
    kpPast: kpPast.filter((p) => p.t >= now - 3 * DAY),
    kpNext: (part.kpNext.data ?? []).filter((p) => p.t + 3 * HOUR > now),
    wind: { speed: inStep(wind)?.speed ?? null, bz: inStep(magnet)?.bz ?? null, bt: inStep(magnet)?.bt ?? null, at },
    windPast: windRecord(wind?.past ?? [], magnet?.past ?? [], now),
    xray: xrays?.last ?? null,
    xrayPast: (xrays?.past ?? []).filter(([t]) => t > now - DAY),
    flares: recentFlares(part.flares.data ?? [], now),
    chance: chancesFrom(part.chances.data ?? [], now),
    scales: { r: scales?.r ?? null, s: scales?.s ?? null, g: scales?.g ?? null },
    auroraPower: part.power.data,
    absorbedMhz: current(part.absorption)?.mhz ?? null,
  };
  return out;
}

export function space(now = Date.now()) {
  return mergeSpace(Object.fromEntries(Object.keys(PARTS).map((key) => [key, feed(`space.${key}`)])), now);
}
export const outlook = (now = Date.now()) => feed('space.outlook', (days) => days.filter((d) => d.day >= dayOf(now)));
export const notices = (now = Date.now()) => feed('space.notices', (list) => currentNotices(list, now));
export const ratings = () => feed('space.ratings');
export const aurora = () => feed('space.aurora');

// ── Pictures of the sun ─────────────────────────────────────────────────────

const SUN = ['0193', '0171', '0304', 'HMIIC', 'HMIB'];
const MAGIC = { 'image/jpeg': 'ffd8ff', 'image/png': '89504e470d0a1a0a' };

/** Goes by the first bytes, not by what the server calls it: we pass this on under our own address. */
export function parsePicture({ buf }) {
  const type = Object.keys(MAGIC).find((t) => buf.toString('hex', 0, 8).startsWith(MAGIC[t]));
  return type ? { buf, type } : none('picture');
}

/** NASA's server is often slow, now and then for half a minute. Whoever asks gets the old picture by then. */
const PATIENCE = 6_000;
/** By then the sun has turned seven degrees: that is no longer the sun of now */
const TOO_OLD = 12 * HOUR;

/**
 * One picture of each kind, renewed after 15 minutes by a single request
 * however many people ask. While the source is down the old one stays, also
 * over a restart, and its `at` (when we fetched it) tells.
 */
export function pictureCache(load, clock = Date.now, shelf = null, patience = PATIENCE) {
  const store = new Map(SUN.map((kind) => [kind, { have: null, looked: null, busy: null, next: 0, failing: false }]));
  async function look(kind, p) {
    const old = await shelf?.get(kind);
    // A clock that jumped can leave a picture from the future
    if (old && old.at <= clock() + MIN) { p.have = old; p.next = old.at + 15 * MIN; }
  }
  async function renew(kind, p) {
    try {
      const got = await load(kind).catch((err) => { if (err instanceof NotModified && p.have) return p.have; throw err; });
      p.have = { ...got, at: clock() };
      p.next = clock() + 15 * MIN;
      p.failing = false;
      await shelf?.put(kind, p.have.buf).catch((e) => console.warn(`[feeds] sun picture ${kind}: could not save (${e.code || e.message})`));
    } catch (err) {
      if (!p.failing) console.warn(`[feeds] sun picture ${kind}: ${plainError(err)}`);
      p.next = clock() + MIN;
      p.failing = true;
    }
  }
  return async (kind) => {
    const p = store.get(kind);
    if (!p) return null;
    await (p.looked ??= look(kind, p));
    if (clock() >= p.next) p.busy ??= renew(kind, p).finally(() => { p.busy = null; });
    const fit = () => p.have && clock() - p.have.at < TOO_OLD;
    await (fit() ? Promise.race([p.busy, after(patience, null, { ref: false })]) : p.busy);
    return fit() ? p.have : null;
  };
}

/**
 * NASA's own picture. When that server fails, the small one from the team
 * behind the camera, which has the sun at the same size in the frame. Of the
 * magnetic instrument (HMI) they have none like it.
 */
export async function loadPicture(kind) {
  try {
    return await read(getBuffer, `https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_${kind}.jpg`, parsePicture);
  } catch (err) {
    if (err instanceof NotModified || !kind.startsWith('0')) throw err;
    return getBuffer(`https://sdowww.lmsal.com/sdomedia/SunInTime/mostrecent/t${kind}.jpg`).then(parsePicture).catch(() => { throw err; });
  }
}

export const sunImage = pictureCache(loadPicture, Date.now, {
  get: async (kind) => { const old = await kept(`sun.${kind}.img`); try { return old && { ...parsePicture(old), at: old.at }; } catch { return null; } },
  put: (kind, buf) => keep(`sun.${kind}.img`, buf),
});
