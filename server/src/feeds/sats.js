// Amateur satellites that people really work, with fresh orbits.
//
//   sats.tle     AMSAT's file of orbital elements in the classic two lines
//   sats.gp      the same as JSON; the only form that has room for catalogue
//                numbers above 99999, which new satellites get
//   sats.day     AMSAT's status page: who was heard in the last 24 hours
//   sats.week    the same for seven days
//
// Frequencies come from the table below. A satellite is on the list while
// somebody still hears it, so one that has died disappears by itself.
// The status data is CC BY 4.0 and has to be credited to AMSAT.
import { defineFeed, feed, forget, getJson, getText } from './core.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const OLD = 30 * DAY; // by then the predicted times are off by many minutes

const LINEAR = 'LSB up, USB down, inverting';
const PACKET = 'Packet (APRS), 1200 baud, relays what it hears';
const packet96 = (via) => `Packet, 9600 baud, relays what is sent via ${via}`;
const SSTV = 'Slow-scan TV pictures, listen only';

/**
 * Satellite: catalogue number, name, then its modes. A mode is AMSAT's name for
 * it (the part in brackets on the status page), kind, up, down, how to work it.
 * Checked in December 2026 against AMSAT's pages and the SatNOGS database.
 *   moody     on now and then: only listed when somebody has just heard it
 *   switches  one mode at a time, changing by itself: the one heard last is on
 */
const SATS = [
  [25544, 'ISS', {}, ['FM', 'fm', '145.990', '437.800', 'FM repeater, 67 Hz tone'], ['UHF_Digi', 'digital', '437.825', '437.825', PACKET],
    ['VHF_Digi', 'digital', '145.825', '145.825', PACKET], ['SSTV', 'digital', null, '145.800', SSTV]],
  [27607, 'SO-50', {}, ['FM', 'fm', '145.850', '436.795', 'FM, 67 Hz tone. If it is silent, 2 s of 74.4 Hz switches it on for 10 min']],
  [61781, 'AO-123', {}, ['FM', 'fm', '145.850', '435.400', 'FM, 67 Hz tone']],
  [101101, 'SO-131', {}, ['V/u_FM', 'fm', '145.925', '436.888', 'FM, no tone. Data only on Wednesdays']],
  [43017, 'AO-91', {}, ['FM', 'fm', '435.250', '145.960', 'FM, no tone. Works in sunlight only']],
  [43678, 'PO-101', { moody: true }, ['FM', 'fm', '437.500', '145.900', 'FM, 141.3 Hz tone']],
  [40931, 'IO-86', { moody: true }, ['FM', 'fm', '145.880', '435.880', 'FM, 88.5 Hz tone']],
  [40908, 'CAS-3H', { moody: true }, ['FM', 'fm', '144.350', '437.200', 'FM, no tone']],
  [67291, 'RS95S', { moody: true }, ['FM', 'fm', '145.920', '436.950', 'FM, 67 Hz tone. On for tests only'], ['SSTV', 'digital', null, '436.950', SSTV]],

  [44909, 'RS-44', {}, ['V/u', 'linear', '145.935-145.995', '435.610-435.670', LINEAR]],
  [7530, 'AO-7', { switches: true }, ['V/a', 'linear', '145.850-145.950', '29.400-29.500', 'USB up and down. Works in sunlight only'],
    ['U/v', 'linear', '432.125-432.175', '145.925-145.975', `${LINEAR}. Works in sunlight only`]],
  [43803, 'JO-97', {}, ['U/v', 'linear', '435.100-435.120', '145.855-145.875', LINEAR]],
  [39444, 'AO-73', {}, ['U/v', 'linear', '435.130-435.150', '145.950-145.970', LINEAR]],
  [24278, 'FO-29', {}, ['V/u', 'linear', '145.900-146.000', '435.800-435.900', `${LINEAR}. Works in sunlight only`]],
  [44881, 'TO-108', { moody: true }, ['U/v', 'linear', '435.270-435.290', '145.915-145.935', LINEAR]],
  [101102, 'SO-132', { moody: true }, ['A/u_FM', 'linear', '29.472', '436.665', 'USB up on 10 m, FM down']],

  [59112, 'SONATE-2', {}, ['VHF_Digi', 'digital', '145.825', '145.825', PACKET], ['SSTV', 'digital', null, '145.880', SSTV]],
  [60237, 'GRBBeta', {}, ['UHF_Digi', 'digital', '436.785', '436.785', packet96('HA2GRB')], ['VHF_Digi', 'digital', '145.935', '145.935', packet96('HA2GRB')]],
  [62391, 'LASARsat', {}, ['UHF_Digi', 'digital', '436.925', '436.925', packet96('OK0LSR')]],
  [62394, 'CroCube', {}, ['UHF_Digi', 'digital', '436.775', '436.775', packet96('9A0CC')]],
  [69920, 'Marina', {}, ['UHF_Digi', 'digital', '436.680', '436.680', packet96('OM9MAR')], ['VHF_Digi', 'digital', '145.925', '145.925', packet96('OM9MAR')]],
  [26931, 'NO-44', { moody: true }, ['VHF_Digi', 'digital', '145.825', '145.825', PACKET]],
  [57172, 'RS40S', {}, ['SSTV', 'digital', null, '437.625', SSTV]],
  [57189, 'RS38S', { moody: true }, ['SSTV', 'digital', null, '437.825', SSTV]],
  [67290, 'RS18S', { moody: true }, ['SSTV', 'digital', null, '437.350', SSTV]],
  [100470, 'JAMX01', { moody: true }, ['SSTV', 'digital', null, '435.175', SSTV]],
].map(([norad, label, habits, ...modes]) => ({
  norad, label, ...habits, modes: modes.map(([mode, kind, up, down, how]) => ({ status: `${label}_[${mode}]`, kind, up, down, how })),
}));

// ── Orbits ──────────────────────────────────────────────────────────────────

/** The last digit of an element line: all its digits added up, a minus counting as one. */
const checksum = (line) => [...line.slice(0, 68)].reduce((n, c) => n + (c === '-' ? 1 : c >= '0' && c <= '9' ? Number(c) : 0), 0) % 10;
const sound = (line, first) => line?.length === 69 && line.startsWith(first) && checksum(line) === Number(line[68]);

// Five columns hold numbers up to 99999; above that the first digit becomes a
// letter: A = 10, B = 11 … without I and O ("Alpha-5")
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const shortNumber = (n) => (n < 100_000 ? String(n).padStart(5, '0') : `${LETTERS[Math.floor(n / 10_000) - 10]}${String(n % 10_000).padStart(4, '0')}`);
const longNumber = (s) => (/^[A-Z]/.test(s) ? (LETTERS.indexOf(s[0]) + 10) * 10_000 + Number(s.slice(1)) : Number(s));

/** "26356.29474323" to epoch ms. Two-digit years from 57 on are the last century. */
const epochOf = (line1) => {
  const yy = Number(line1.slice(18, 20));
  return Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (Number(line1.slice(20, 32)) - 1) * DAY;
};

/** Name and two lines each, over and over -> { norad: { name, line1, line2, epoch } } */
export function parseTle(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trimEnd()), out = {};
  for (let i = 1; i < lines.length - 1; i++) {
    const [name, line1, line2] = lines.slice(i - 1, i + 2);
    if (!sound(line1, '1 ') || !sound(line2, '2 ') || line1.slice(2, 7) !== line2.slice(2, 7)) continue;
    const norad = longNumber(line1.slice(2, 7)), epoch = epochOf(line1);
    if (norad > 0 && Number.isFinite(epoch)) out[norad] = { name: name.replace(/^0 /, '').trim().slice(0, 40), line1, line2, epoch };
  }
  if (Object.keys(out).length < 20) throw new Error('the list of orbits was incomplete');
  return out;
}

const fixed = (v, digits, width) => v.toFixed(digits).padStart(width);
/** 0.00010208 -> " 10208-3": sign, five digits after an unwritten point, power of ten */
function powered(v) {
  if (!v) return ' 00000-0';
  let power = Math.floor(Math.log10(Math.abs(v))) + 1, digits = Math.round(Math.abs(v) * 10 ** (5 - power));
  if (digits === 100_000) { digits = 10_000; power += 1; }
  return `${v < 0 ? '-' : ' '}${digits}${power > 0 ? '+' : '-'}${Math.abs(power)}`;
}

/** One record of orbital elements in the newer JSON form, written as the classic two lines; null if incomplete. */
export function linesFrom(o) {
  const need = [o?.NORAD_CAT_ID, o?.INCLINATION, o?.RA_OF_ASC_NODE, o?.ECCENTRICITY, o?.ARG_OF_PERICENTER, o?.MEAN_ANOMALY, o?.MEAN_MOTION];
  const at = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d(?:\.\d+)?)/.exec(o?.EPOCH ?? '');
  if (!at || !need.every(Number.isFinite) || !(need[0] > 0 && need[0] < 340_000)) return null;
  const midnight = Date.UTC(at[1], at[2] - 1, at[3]);
  const day = (midnight - Date.UTC(at[1], 0, 1)) / DAY + 1 + (at[4] * 3600 + at[5] * 60 + Number(at[6])) / 86_400;
  const number = shortNumber(o.NORAD_CAT_ID), launch = /^\d\d(\d\d)-(\d{3})([A-Z]{1,3})$/.exec(o.OBJECT_ID ?? '');
  const drag = o.MEAN_MOTION_DOT ?? 0;
  const line1 = [`1 ${number}${o.CLASSIFICATION_TYPE ?? 'U'}`, (launch ? launch.slice(1).join('') : '').padEnd(8), at[1].slice(2) + day.toFixed(8).padStart(12, '0'),
    `${drag < 0 ? '-' : ' '}${Math.abs(drag).toFixed(8).slice(1)}`, powered(o.MEAN_MOTION_DDOT), powered(o.BSTAR), '0', String((o.ELEMENT_SET_NO ?? 999) % 10_000).padStart(4)].join(' ');
  const line2 = [`2 ${number}`, fixed(o.INCLINATION, 4, 8), fixed(o.RA_OF_ASC_NODE, 4, 8), o.ECCENTRICITY.toFixed(7).slice(2),
    fixed(o.ARG_OF_PERICENTER, 4, 8), fixed(o.MEAN_ANOMALY, 4, 8), fixed(o.MEAN_MOTION, 8, 11) + String((o.REV_AT_EPOCH ?? 0) % 100_000).padStart(5)].join(' ');
  const [a, b] = [line1, line2].map((l) => l + checksum(l));
  return a.length === 69 && b.length === 69 ? { line1: a, line2: b } : null;
}

/** AMSAT's JSON bulletin, in the same form as parseTle() */
export function parseBulletin(raw) {
  if (!Array.isArray(raw)) throw new Error('the list of orbits had an unknown form');
  const out = {};
  for (const o of raw) {
    const lines = linesFrom(o);
    if (lines) out[o.NORAD_CAT_ID] = { name: String(o.AMSAT_NAME ?? o.OBJECT_NAME ?? '').trim().slice(0, 40), ...lines, epoch: epochOf(lines.line1) };
  }
  if (Object.keys(out).length < 20) throw new Error('the list of orbits was incomplete');
  return out;
}

// ── Who is heard ────────────────────────────────────────────────────────────

/** AMSAT's summary of reports -> { "RS-44_[V/u]": { heard: 43, last: epoch ms } } */
export function parseActivity(raw) {
  if (!Array.isArray(raw?.data)) throw new Error('the satellite reports had an unknown form');
  const out = {};
  for (const r of raw.data) {
    const heard = Number(r?.report_count), last = Date.parse(r?.latest_observation_time);
    if (typeof r?.name === 'string' && r.report === 'Heard' && heard > 0) out[r.name] = { heard, last: Number.isFinite(last) ? last : 0 };
  }
  if (!Object.keys(out).length) throw new Error('nobody reported any satellite, which cannot be right');
  return out;
}

/**
 * The list for the screen.
 * @param {object[]} orbits  results of parseTle/parseBulletin
 * @param {object|null} day  parseActivity for 24 hours, null if unknown or too old
 * @param {object|null} week the same for 7 days
 */
export function listSats(orbits, day, week, now) {
  const out = [];
  for (const { norad, label, moody, switches, modes } of SATS) {
    const orbit = orbits.map((o) => o?.[norad]).filter((o) => o && Math.abs(now - o.epoch) < OLD).sort((a, b) => b.epoch - a.epoch)[0];
    if (!orbit) continue;
    const rated = modes.map((m) => ({ ...m, day: day?.[m.status], week: week?.[m.status] ?? day?.[m.status] }));
    // A week of silence means it is off. Without that information only the moody ones are in doubt.
    if (!rated.some((m) => m.week) && (week || moody)) continue;
    const worth = (m) => (switches ? [(m.day ?? m.week)?.last ?? 0] : [m.day?.heard ?? 0, m.week?.heard ?? 0]);
    const best = rated.reduce((a, b) => {
      const [x, y] = [worth(a), worth(b)], i = x.findIndex((v, k) => v !== y[k]);
      return i >= 0 && y[i] > x[i] ? b : a;
    });
    const { kind, up, down, how } = best;
    out.push({ name: orbit.name || label, norad, label, kind, line1: orbit.line1, line2: orbit.line2, up, down, how, heard24h: day ? best.day?.heard ?? 0 : null });
  }
  return out;
}

// ── Feeds ───────────────────────────────────────────────────────────────────

async function read(get, url, parse, opts) {
  const raw = await get(url, opts);
  try { return parse(raw); } catch (err) { forget(url); throw err; }
}

defineFeed({
  key: 'sats.tle', source: 'AMSAT', everyMs: 6 * HOUR, freshMs: 3 * DAY, delayMs: 4_000,
  load: () => read(getText, 'https://amsat.org/tle/current/nasabare.txt', parseTle, { conditional: true }),
});
defineFeed({
  key: 'sats.gp', source: 'AMSAT', everyMs: 6 * HOUR, freshMs: 3 * DAY, delayMs: 14_000,
  load: () => read(getJson, 'https://orbdata.amsat.org/gpdata/current/daily-bulletin.json', parseBulletin, { conditional: true }),
});
// AMSAT asks for one summary instead of a question per satellite
for (const [name, hours, every, fresh, delayMs] of [['day', 24, 1, 6, 9_000], ['week', 168, 6, 48, 20_000]]) {
  defineFeed({
    key: `sats.${name}`, source: 'AMSAT', everyMs: every * HOUR, freshMs: fresh * HOUR, delayMs,
    load: () => read(getJson, `https://status.amsat.org/api/v1/summary.php?hours=${hours}`, parseActivity),
  });
}

export function sats(now = Date.now()) {
  const [tle, gp, day, week] = ['tle', 'gp', 'day', 'week'].map((k) => feed(`sats.${k}`));
  const current = (f) => f.at !== null && now - f.at <= f.freshMs;
  const orbits = [tle, gp].filter((f) => f.data);
  // Either list of orbits will do; the reports are a part of their own
  const failing = [[tle, gp].some(current) ? null : tle.error ?? gp.error, current(day) ? null : day.error];
  return {
    data: orbits.length ? listSats(orbits.map((f) => f.data), current(day) ? day.data : null, current(week) ? week.data : null, now) : null,
    at: orbits.length ? Math.max(...[...orbits, day, week].map((f) => f.at ?? 0)) : null,
    freshMs: 12 * HOUR, error: failing.find(Boolean) ?? null, source: 'AMSAT',
  };
}
