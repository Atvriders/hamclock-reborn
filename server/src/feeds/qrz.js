// The operator's own logbook at QRZ.com, read for one visitor at a time.
//
// QRZ gives every logbook a key. Whoever has it can also add contacts and delete
// them for good, so this file knows only the two questions that change nothing,
// and nothing a browser sends has a say in which is asked. The key comes with
// every request and goes to QRZ. It is not kept, not logged, and in no message.
//
// QRZ's own rules: https://www.qrz.com/docs/logbook/QRZLogbookAPI.html
import { postForm } from './core.js';
import { entityByDxcc, lookupCall } from './dxcc.js';
import { cleanComment, gridPoint } from './spots.js';
import { bandOf } from '../shared/regions.js';

const API = 'https://logbook.qrz.com/api';
/** contacts at a time, as QRZ recommends */
export const PAGE = 250;

/** There is no log to show, and why, in words for the operator. `status` is the browser's HTTP status. */
export class NoLog extends Error {
  constructor(message, status) { super(message); this.name = 'NoLog'; this.status = status; }
}

// ── What QRZ sends ──────────────────────────────────────────────────────────

const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
const decoded = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };

/** "RESULT=OK&COUNT=1&ADIF=&lt;call:4&gt;…" as an object. Signs inside a value are escaped, so a new pair starts at "&NAME=". */
export function parseReply(text) {
  const out = {};
  for (const pair of String(text ?? '').trim().split(/&(?=[A-Z][A-Z_]*=)/)) {
    const m = /^([A-Z][A-Z_]*)=([^]*)$/.exec(pair);
    if (m) out[m[1]] = plain(/%(3C|3D|26)/i.test(m[2]) && !/[<=]|&lt;/.test(m[2]) ? decoded(m[2]) : m[2]).trim();
  }
  return out;
}

const TAG = /<([a-z0-9_]+)(?::(\d+)(?::[^>]*)?)?>/gi;
const endsAt = (text, at) => /^\s*(?:<[a-z0-9_]+(?::\d+(?::[^>]*)?)?>|$)/i.test(text.slice(at, at + 80));

/** Some programs count a field's length in characters and some in bytes: the right end is where the next field begins. */
function endOf(text, from, length) {
  if (endsAt(text, from + length)) return from + length;
  let to = from, bytes = 0;
  while (bytes < length && to < text.length) {
    const c = text.codePointAt(to);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    to += c > 0xffff ? 2 : 1;
  }
  return endsAt(text, to) ? to : from + length;
}

/** ADIF, the format logs are exchanged in, as one object per record with its names in small letters. */
export function parseAdif(text) {
  const all = String(text ?? ''), head = /<eoh>/i.exec(all), out = [];
  let record = {};
  TAG.lastIndex = head ? head.index + 5 : 0;
  for (let m; (m = TAG.exec(all));) {
    const name = m[1].toLowerCase();
    if (name === 'eor') { if (Object.keys(record).length) out.push(record); record = {}; continue; }
    if (m[2] === undefined) continue;
    const from = TAG.lastIndex, to = endOf(all, from, Number(m[2]));
    record[name] = all.slice(from, to);
    TAG.lastIndex = Math.max(from, to);
  }
  return out;
}

// ── One contact ─────────────────────────────────────────────────────────────

const VOICE = /^(SSB|AM|FM|NFM|PHONE|DIGITALVOICE|DV|C4FM|DMR|D-?STAR|FUSION|FREEDV|M17|P25|NXDN)$/;

function modeOf(r) {
  const main = (r.mode ?? '').trim().toUpperCase(), sub = (r.submode ?? '').trim().toUpperCase(), side = /^[UL]SB$/;
  const mode = side.test(sub || main) ? 'SSB' : sub || main;
  if (!mode) return { mode: null, group: null };
  const is = (test) => test.test(mode) || test.test(main);
  return { mode: cleanComment(mode, 12) || null, group: is(VOICE) || is(side) ? 'voice' : is(/^P?CW\b/) ? 'cw' : 'digital' };
}

/** "N040 44.123" or "40.7354" in degrees */
function degrees(text, max) {
  const m = /^\s*([NSEW])\s*(\d{1,3})\s+(\d{1,2}(?:\.\d+)?)\s*$/i.exec(text ?? '');
  const n = m ? (/[SW]/i.test(m[1]) ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60) : /^\s*-?\d{1,3}(\.\d+)?\s*$/.test(text ?? '') ? Number(text) : NaN;
  return Math.abs(n) <= max ? Math.round(n * 1e4) / 1e4 : null;
}

/** The middle of a state or province, by the number of its country: in North America a call no longer says where somebody lives. In Canada where people live, not where the land is. */
const STATES = {
  291: { AL: [32.8, -86.8], AR: [34.8, -92.4], AZ: [34.3, -111.7], CA: [37.2, -119.3], CO: [39, -105.5], CT: [41.6, -72.7], DC: [38.9, -77], DE: [39, -75.5], FL: [28.5, -82], GA: [32.7, -83.4], IA: [42.1, -93.5], ID: [44.4, -114.6],
    IL: [40, -89.2], IN: [39.9, -86.3], KS: [38.5, -98.4], KY: [37.5, -85.3], LA: [31.1, -92], MA: [42.3, -71.8], MD: [39, -76.8], ME: [45.4, -69.2], MI: [43.9, -84.7], MN: [46.3, -94.3], MO: [38.4, -92.5], MS: [32.7, -89.7], MT: [47, -109.6],
    NC: [35.6, -79.4], ND: [47.5, -100.5], NE: [41.5, -99.8], NH: [43.7, -71.6], NJ: [40.2, -74.7], NM: [34.4, -106.1], NV: [39.3, -116.6], NY: [42.9, -75.5], OH: [40.4, -82.8], OK: [35.6, -97.5], OR: [43.9, -120.6], PA: [40.9, -77.8],
    RI: [41.7, -71.6], SC: [33.9, -80.9], SD: [44.4, -100.2], TN: [35.9, -86.4], TX: [31.5, -99.3], UT: [39.3, -111.7], VA: [37.5, -78.9], VT: [44.1, -72.7], WA: [47.4, -120.4], WI: [44.6, -89.7], WV: [38.6, -80.6], WY: [43, -107.6] },
  1: { AB: [52.5, -114], BC: [50.5, -121], MB: [50.5, -98], NB: [46.5, -66.4], NL: [48.9, -56], NS: [45.1, -63.1], NT: [62.5, -114.4], NU: [63.7, -68.5], ON: [44.5, -79.5], PE: [46.4, -63.2], QC: [46.8, -72], SK: [52, -106], YT: [60.7, -135] },
};

function placeOf(r, call) {
  const lat = degrees(r.lat, 90), lon = degrees(r.lon, 180), typed = lat !== null && lon !== null && (lat || lon) ? [lat, lon] : null;
  const grid = /^\s*([A-R]{2}\d\d(?:[A-X]{2})?)/i.exec(r.gridsquare ?? '')?.[1], square = grid ? gridPoint(grid) : null;
  // The locator is what was logged; coordinates may be the home address of somebody who was elsewhere
  const at = typed && (!square || (Math.abs(typed[0] - square[0]) <= 1.5 && Math.abs(typed[1] - square[1]) <= 3)) ? typed : square;
  const near = lookupCall(call), country = entityByDxcc(r.dxcc) ?? near;
  const middle = near && country && near.dxcc === country.dxcc ? near : country;
  const entity = country?.entity ?? (cleanComment(r.country, 40) || null);
  if (at) return { entity, lat: at[0], lon: at[1], exact: true };
  const state = STATES[country?.dxcc]?.[(r.state ?? '').trim().toUpperCase()];
  return { entity, lat: state?.[0] ?? middle?.lat ?? null, lon: state?.[1] ?? middle?.lon ?? null, exact: false };
}

function timeOf(date, time) {
  const d = /^\s*(\d{4})(\d\d)(\d\d)\s*$/.exec(date ?? ''), c = /^\s*(\d\d)(\d\d)(\d\d)?\s*$/.exec(time || '0000');
  if (!d || !c || c[1] > 23 || c[2] > 59) return null;
  const day = Date.UTC(d[1], d[2] - 1, d[3]);
  // 31 June would quietly become 1 July
  if (new Date(day).getUTCDate() !== Number(d[3]) || Number(d[2]) > 12) return null;
  return day + (c[1] * 60 + Number(c[2])) * 60_000;
}

/** A record as src/data/types.ts has it, or null when it names no station or no day. */
export function contactOf(r) {
  // Some programs write DL1ABC/P with a line instead of the slash, which files can't have in their names
  const call = cleanComment(r.call, 20).toUpperCase().replace(/_/g, '/'), t = timeOf(r.qso_date, r.time_on);
  if (!/^[A-Z0-9/]{2,20}$/.test(call) || t === null) return null;
  const mhz = Number.parseFloat(r.freq), khz = Number.isFinite(mhz) && mhz > 0 ? Math.round(mhz * 1e6) / 1e3 : null;
  const said = (v, max) => cleanComment(v, max) || null, qth = said(r.qth, 40), state = said(r.state, 12);
  const yes = (v) => /^\s*[YV]\s*$/i.test(v ?? '');
  return {
    id: /^\d+$/.test(r.app_qrzlog_logid ?? '') ? r.app_qrzlog_logid : `${call} ${t}`,
    call, t, band: said(r.band, 8)?.toLowerCase() ?? (khz && bandOf(khz)), khz, ...modeOf(r),
    sent: said(r.rst_sent, 8), rcvd: said(r.rst_rcvd, 8), name: said(r.name, 40),
    qth: state && !qth?.toUpperCase().endsWith(state.toUpperCase()) ? [qth, state].filter(Boolean).join(', ') : qth,
    ...placeOf(r, call),
    confirmed: (r.app_qrzlog_status ?? '').trim().toUpperCase() === 'C' || yes(r.lotw_qsl_rcvd) || yes(r.qsl_rcvd),
  };
}

// ── The two questions ───────────────────────────────────────────────────────

const READING = { log: 'FETCH', book: 'STATUS' };

async function ask(question, key, option, post) {
  const { status, text } = await post(API, { KEY: key, ACTION: READING[question], ...(option && { OPTION: option }) });
  const reply = parseReply(text);
  if (reply.RESULT === 'OK') return reply;
  // The reason comes alone, or wrapped in a longer line of the same kind
  const why = reply.REASON ?? '', said = cleanComment((/REASON:([^]*?)(?:EXTENDED:|$)/.exec(why)?.[1] ?? why).split(key).join('your key'), 100);
  if (/invalid api key/i.test(said)) throw new NoLog('QRZ doesn’t know this key.', 401);
  if (/subscri/i.test(said)) throw new NoLog('QRZ opens a logbook to other programs only with a paid subscription, XML or higher.', 403);
  if (reply.RESULT === 'AUTH' || status === 401) throw new NoLog(`QRZ doesn’t let this key read the log${said ? `: ${said}` : '.'}`, 403);
  if (reply.RESULT === 'FAIL' && (reply.COUNT === '0' || !said || /\bno (log|rec|qso|match|result|entr)|not found|none found/i.test(said))) return null;
  throw new NoLog(reply.RESULT ? `QRZ answered: ${said || reply.RESULT}` : `QRZ answered with ${status >= 400 ? `error ${status}` : 'something that is no log'}.`, 502);
}

const count = (v) => { const n = Number(String(v ?? '').replace(/[,\s]/g, '') || NaN); return Number.isInteger(n) && n >= 0 ? n : null; };

/**
 * Contacts made from one day to another, both "2026-12-23", in the order QRZ got them.
 * When there is `more`, ask again with `after` = `last` + 1.
 */
export async function readLog({ key, from, to, after = 0 }, post = postForm) {
  const reply = await ask('log', key, `MAX:${PAGE},AFTERLOGID:${after},BETWEEN:${from} ${to}`, post);
  const records = reply ? parseAdif(reply.ADIF) : [], ids = records.map((r) => count(r.app_qrzlog_logid)).filter((n) => n !== null);
  return {
    contacts: records.map(contactOf).filter(Boolean),
    last: ids.length ? Math.max(...ids) : null,
    more: records.length >= PAGE && ids.length > 0,
    total: reply ? count(reply.COUNT) : 0,
  };
}

/** What QRZ says about the whole logbook; null for whatever it leaves out. */
export async function readBook({ key }, post = postForm) {
  const reply = (await ask('book', key, null, post)) ?? {}, all = { ...parseReply(reply.DATA), ...reply };
  const call = cleanComment(all.CALLSIGN ?? all.CALL ?? all.OWNER, 20).toUpperCase();
  return {
    call: /^(?=.*\d)[A-Z0-9/]{3,20}$/.test(call) ? call : null,
    contacts: count(all.COUNT ?? all.TOTAL), confirmed: count(all.CONFIRMED), countries: count(all.DXCC_COUNT),
  };
}
