// Which country a callsign belongs to, the way DX awards count countries.
//
// The rules come from the "Big CTY" country file at country-files.com. A copy
// ships with the program (shared/cty.json, made by parseCty below), so lookups
// work on the first start and without a network; a weekly refresh brings in new
// special calls. Club Log's most-wanted list says how rare each country is.
//
// To renew the shipped copy from a downloaded cty.csv:
//   node -e "import('./server/src/feeds/dxcc.js').then(async (m) => { const fs = await import('node:fs');
//     fs.writeFileSync('server/src/shared/cty.json', m.ctyJson(m.parseCty(fs.readFileSync('cty.csv', 'utf8')))); })"
import { readFileSync } from 'node:fs';
import { defineFeed, feedData, getJson, getText } from './core.js';
import { regionOf } from '../shared/regions.js';

const CTY_URL = 'https://www.country-files.com/bigcty/cty.csv';
const WANTED_URL = 'https://clublog.org/mostwanted.php?api=1';
const DAY = 86_400_000;

// ── The country file ────────────────────────────────────────────────────────

// prefix, "=" for one exact call, then overrides: (CQ) [ITU] <lat/lon> {continent} ~UTC offset~
const ALIAS = /^(=?)([A-Z0-9/]+)(?:\((\d+)\))?(?:\[(\d+)\])?(?:<(-?[\d.]+)\/(-?[\d.]+)>)?(?:\{([A-Z]{2})\})?(?:~[-\d.]+~)?$/;

/**
 * cty.csv to { version, entities: [prefix, name, dxcc, continent, cq, itu, lat, lon, calls] }.
 * `calls` maps the overrides "cq,itu,continent,lat,lon" ('' = none) to
 * "prefix prefix=CALL CALL". Exact calls the rules below already place
 * correctly are left out: that is most of them, and a third of the size.
 */
export function parseCty(text) {
  const entities = [];
  let version = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const [prefix, name, dxcc, cont, cq, itu, lat, west, , aliases] = line.split(',');
    if (!aliases || !/^\*?[A-Z0-9/a-z]+$/.test(prefix) || ![dxcc, cq, itu, lat, west].every((v) => Number.isFinite(Number.parseFloat(v)))) continue;
    const calls = {};
    for (const word of aliases.replace(/;\s*$/, '').trim().split(/\s+/)) {
      const m = ALIAS.exec(word);
      if (!m) continue;
      const [, exact, call, q, z, la, lo, c] = m;
      if (/^VER\d{8}$/.test(call)) { version = call.slice(3); continue; } // a date stamp dressed up as a call
      // The file counts longitude positive to the west
      const key = [q, z, c, la, lo && -lo].map((v) => v ?? '').join(',').replace(/,+$/, '');
      (calls[key] ??= [[], []])[exact ? 1 : 0].push(call);
    }
    entities.push([prefix, name.trim(), Number(dxcc), cont, Number(cq), Number(itu), Number(lat), -west || 0,
      Object.fromEntries(Object.entries(calls).map(([k, [p, x]]) => [k, `${p.join(' ')}=${x.join(' ')}`]))]);
  }
  if (entities.length < 300) throw new Error('the country list was incomplete');

  const full = buildIndex({ entities });
  for (const e of entities) {
    for (const [key, words] of Object.entries(e[8])) {
      const [p, x] = words.split('=');
      const needed = x.split(' ').filter((call) => {
        const said = full.exact.get(call), worked = call && locate(call, full, true);
        if (!call || said.e.listed !== e[1]) return false; // nothing, or a part of this country lists it too
        return !worked || worked.g.e !== said.e || worked.g.cq !== said.cq || worked.g.itu !== said.itu || Boolean(said.at);
      });
      if (p || needed.length) e[8][key] = needed.length ? `${p}=${needed.join(' ')}` : p; else delete e[8][key];
    }
  }
  return { version, entities };
}

/** The compact list as text, one country per line so that changes can be read. */
export const ctyJson = ({ version, entities }) =>
  `{ "version": ${JSON.stringify(version)}, "entities": [\n${entities.map((e) => JSON.stringify(e)).join(',\n')}\n] }\n`;

// The file's own names are partly abbreviations; these read better on a screen
const NAMES = {
  'Sov Mil Order of Malta': 'Sovereign Order of Malta', 'Vienna Intl Ctr': 'Vienna International Centre',
  'Timor - Leste': 'Timor-Leste', 'Dem. Rep. of the Congo': 'DR Congo', 'Republic of the Congo': 'Congo',
  'Kingdom of Eswatini': 'Eswatini', 'Fed. Rep. of Germany': 'Germany', 'Republic of Korea': 'South Korea',
  'DPR of Korea': 'North Korea', 'Slovak Republic': 'Slovakia', 'Republic of Kosovo': 'Kosovo',
  'Republic of South Sudan': 'South Sudan', 'Brunei Darussalam': 'Brunei', 'UK Base Areas on Cyprus': 'UK Bases on Cyprus',
  'Amsterdam & St. Paul Is.': 'Amsterdam & St. Paul Islands', 'Andaman & Nicobar Is.': 'Andaman & Nicobar Islands',
  'Pr. Edward & Marion Is.': 'Prince Edward & Marion Islands', 'N.Z. Subantarctic Is.': 'New Zealand Subantarctic Islands',
};

function buildIndex(list) {
  const prefixes = new Map(), exact = new Map(), byDxcc = new Map(), entities = [];
  // A star marks parts that only some contests count (Sicily, Shetland): they
  // keep the parent's number and win where a call is listed under both
  const rows = [...list.entities].sort((a, b) => (a[0][0] === '*') - (b[0][0] === '*'));
  for (const [prefix, name, dxcc, cont, cq, itu, lat, lon, calls] of rows) {
    const e = { prefix: prefix.replace('*', ''), name: NAMES[name] ?? name, listed: name, dxcc, cont, cq, itu, lat, lon };
    entities.push(e);
    if (!byDxcc.has(dxcc)) byDxcc.set(dxcc, e);
    for (const [key, words] of Object.entries(calls)) {
      const [q, z, c, la, lo] = key.split(',');
      const g = { e, cq: q ? Number(q) : cq, itu: z ? Number(z) : itu, cont: c || cont, at: la ? [Number(la), Number(lo)] : null };
      const [p, x = ''] = words.split('=');
      for (const w of p.split(' ')) if (w) prefixes.set(w, g);
      for (const w of x.split(' ')) if (w) exact.set(w, g);
    }
  }
  return { prefixes, exact, byDxcc, entities, longest: Math.max(...[...prefixes.keys()].map((p) => p.length)) };
}

const shipped = JSON.parse(readFileSync(new URL('../shared/cty.json', import.meta.url), 'utf8'));
let current = { list: null, index: null };
function index() {
  const fetched = feedData('dxcc.cty');
  // After an update of this program the shipped list can be the newer one
  const list = fetched && (!fetched.version || fetched.version >= shipped.version) ? fetched : shipped;
  if (current.list !== list) current = { list, index: buildIndex(list) };
  return current.index;
}

// ── From a call to a place ──────────────────────────────────────────────────

const CALL = /^(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z]{1,2})\d(?:[A-Z0-9]*[A-Z][A-Z0-9]*|\d{3,})$/;
const US_CALL = /^(?:A[A-L]|[KNW])[A-Z]?\d/;
const CANADIAN_CALL = /^(?:C[F-KYZ]|V[A-GOXY]|X[J-O])\d/;
// Where a call has a district digit, that is the last digit of its prefix
const DISTRICT = /^([BFGIKMNRUW]|[A-Z]{2}|\d[A-Z]{1,2}|[A-Z]\d)(\d)/;
const STATES = {
  0: 'CO IA KS MN MO ND NE SD', 1: 'CT MA ME NH RI VT', 2: 'NJ NY', 3: 'DC DE MD PA', 4: 'AL FL GA KY NC SC TN VA',
  5: 'AR LA MS NM OK TX', 6: 'CA', 7: 'AZ ID MT NV OR UT WA WY', 8: 'MI OH WV', 9: 'IL IN WI',
};
// Endings that say how or why somebody is on the air, not where. Several of
// them are also prefixes (LH Norway, YL Latvia), but nobody means that.
const NOT_A_PLACE = new Set('P M A B H J L N O Q R S T U V X Y Z PM MP LH LT LS HQ FF YL AA AE AG KT 2M 4M 6M'.split(' '));

/** "k1abc-9 " and "K1ABC-#" -> "K1ABC"; '' when it is far too long for a call (thousands of slashes would keep the last pattern busy). */
export function bareCall(call) {
  const c = String(call ?? '').trim();
  return c.length > 40 ? '' : c.toUpperCase().replace(/-.*$/, '').replace(/^\/+|\/+$/g, '');
}

/** Has the shape of a callsign, with or without /P, VP9/ and the like. */
export function looksLikeCall(call) {
  const c = bareCall(call), parts = c.split('/');
  return c.length <= 20 && parts.length <= 4 && parts.every((p) => /^[A-Z0-9]+$/.test(p)) && parts.some((p) => p.length <= 14 && CALL.test(p));
}

function byPrefix(word, ix) {
  // Of the calls that start with KG4 only those with two letters are Guantanamo
  if (/^KG4/.test(word) && !/^KG4([A-Z]{2})?$/.test(word)) return byPrefix('W4', ix);
  for (let n = Math.min(word.length, ix.longest); n > 0; n--) {
    const g = ix.prefixes.get(word.slice(0, n));
    if (g) return g;
  }
  return null;
}

/** How much a word looks like a bare prefix: 0 = it is one, 9 = not at all. */
function prefixLike(word, ix) {
  if (/^[A-Z]{3}/.test(word)) return 9; // /ANT, /JOTA, /NYC
  // American prefixes come with a digit and, but for two islands, without a letter behind it
  if (/^(?:A[A-L]|[KNW][A-Z])$/.test(word) || (US_CALL.test(word) && /[A-Z]$/.test(word) && !/H[578][KS]$/.test(word))) return 9;
  if (ix.prefixes.has(word)) return 0;
  const m = /^(.+?)(\d?)([A-Z]?)$/.exec(word);
  for (const [stem, score] of [[m[1] + m[2], 2], [m[1], m[3] ? 3 : 1]]) if (stem !== word && ix.prefixes.has(stem)) return score;
  return 9;
}

/** @returns {{ g, word: string, listed: boolean } | null} the matching rule and the word that decided it */
function locate(call, ix, unlisted = false) {
  const parts = call.split('/');
  // Ships and aircraft are nowhere in particular. In front, MM is Scotland.
  if (parts.length > 1 && parts.slice(1).some((p) => p === 'MM' || p === 'AM')) return null;
  const own = !unlisted && ix.exact.get(call);
  if (own) return { g: own, word: call, listed: true };
  if (!looksLikeCall(call)) return null;

  const home = (word) => {
    const g = !(unlisted && word === call) && ix.exact.get(word);
    if (g) return { g, word, listed: true };
    const p = byPrefix(word, ix);
    return p && { g: p, word, listed: false };
  };
  const words = parts.filter((p, i) => i === 0 || !NOT_A_PLACE.has(p) || (p === 'Z' && parts.length === 2));
  if (words.length === 1) return home(words[0]);

  // The home call is the one that looks least like a prefix
  const rated = words.map((w, i) => ({ w, i, call: CALL.test(w), score: prefixLike(w, ix) }));
  const calls = rated.filter((r) => r.call), base = [...calls].sort((a, b) => b.score - a.score || b.w.length - a.w.length || a.i - b.i)[0];
  if (!base) return null;
  // Two complete calls: a guest at somebody else's station, W5FKX/BY1RX
  const at = (calls.length > 1 && calls.every((r) => r.score === 9) && home(calls.at(-1).w)) || home(base.w);
  for (const { w, i } of rated.filter((r) => r !== base).sort((a, b) => a.score - b.score)) {
    const argentine = at?.g.e.dxcc === 100 && !/\d/.test(w); // LU1ABC/D is a province
    if (argentine) return w === 'Z' ? { g: byPrefix('LU1Z', ix) ?? at.g, word: 'LU1Z', listed: false } : at;
    if (w === 'Z') continue;
    const state = /^(\d)([A-Z]{2})$/.exec(w);
    const digit = /^\d$/.test(w) ? w : state && US_CALL.test(base.w) && STATES[state[1]].includes(state[2]) ? state[1] : null;
    if (digit) {
      // The new district replaces the old one, and with it the letters that told
      // the old region. Some countries use several prefixes for one numbering.
      const land = at?.g.e.dxcc, own = DISTRICT.exec(base.w)?.[1];
      const stem = US_CALL.test(base.w) ? 'W' : CANADIAN_CALL.test(base.w) ? 'VE' : [54, 15, 126].includes(land) ? 'UA'
        : [339, 192, 177].includes(land) ? 'JA' : land === 248 && digit === '9' ? 'IT' : own;
      const g = stem && byPrefix(stem + digit, ix);
      if (g) return { g, word: stem + digit, listed: false };
    } else if (prefixLike(w, ix) < 9 && !(i > 0 && /^[A-Z]$/.test(w) && !/[FGIKW]/.test(w))) {
      const word = /^R[AN]?2$/.test(w) ? 'UA2' : w, g = byPrefix(word, ix);
      if (g) return { g, word, listed: false };
    }
  }
  return at;
}

// One point in the middle of a continent-sized country turns the antenna the
// wrong way, so these are split up: by district digit (index 0-9) …
const BY_DISTRICT = {
  291: [[41.5, -96.5], [43, -71.8], [42, -74.8], [40.3, -76.8], [34.5, -81.9], [32.5, -95.5], [36.5, -119.5], [43.5, -116], [40.8, -82.8], [41, -89]],
  1: [, [45, -63], [47.5, -72.5], [44.5, -79.5], [50.5, -98], [51.5, -106], [52.5, -114], [50, -121.5], [64, -118], [46.5, -66.3]],
  150: [, [-35.3, 149.1], [-33.3, 150.3], [-37.4, 145], [-26, 151.5], [-34.5, 138.7], [-32, 116.5], [-42.3, 147], [-13.5, 131.5]],
  318: [[41, 87.5], [39.9, 116.4], [44, 125.5], [39, 114.5], [33.5, 119], [27.5, 118.5], [32.5, 114.5], [25.5, 111.5], [28, 105.2], [35.5, 106.5]],
  54: [, [60.5, 33], [55.7, 37.6], [54.5, 38.5], [54, 48.5], [55.7, 37.6], [45.5, 41], [46.5, 41.5], [55, 56], [55, 56]],
};
// … and by CQ or ITU zone where the digit doesn't say enough
const BY_ZONE = {
  291: ['cq', { 3: [39, -117], 4: [37.5, -94.5], 5: [37.5, -79] }],
  15: ['cq', { 16: [54, 56], 17: [56.5, 66], 18: [54.5, 92], 19: [50.5, 131], 23: [51.7, 94.5] }],
  108: ['itu', { 12: [-5.5, -63], 13: [-8, -41], 15: [-21.5, -47.5] }],
  13: ['itu', { 67: [-70, 5], 69: [-68, 72], 70: [-70, 118], 71: [-77, 168], 72: [-75, -110], 73: [-66, -62], 74: [-89.9, 0] }],
};
const PROVINCES = { VO1: [48.5, -55], VO2: [53.5, -61], VY0: [65, -85], VY1: [62, -135.5], VY2: [46.3, -63.2] };

function middle({ g, word, listed }) {
  if (g.at) return g.at;
  const district = DISTRICT.exec(word)?.[2], [kind, zones] = BY_ZONE[g.e.dxcc] ?? [];
  const parts = BY_DISTRICT[g.e.dxcc];
  // A listed American call often has a prefix from elsewhere (a KH6 in Ohio)
  return (g.e.dxcc === 1 && PROVINCES[word.slice(0, 3)]) || (parts && district && !(zones && listed) && parts[district])
    || zones?.[g[kind]] || [g.e.lat, g.e.lon];
}

const shape = (g, [lat, lon]) => ({
  entity: g.e.name, dxcc: g.e.dxcc, lat, lon, region: regionOf(lat, lon), cont: g.cont, cq: g.cq, itu: g.itu,
});
const whole = (e) => shape({ e, cont: e.cont, cq: e.cq, itu: e.itu }, [e.lat, e.lon]);

/** Country, zones and the middle of the country (or district) for a call; null if it isn't one or is at sea. */
export function lookupCall(call) {
  const found = locate(bareCall(call), index());
  return found && shape(found.g, middle(found));
}

/** The same for a DXCC (ADIF) number. */
export function entityByDxcc(dxcc) {
  const e = index().byDxcc.get(Number(dxcc));
  return e ? whole(e) : null;
}

// ── Names as people write them ──────────────────────────────────────────────

const SHORT = { n: 'north', s: 'south', e: 'east', w: 'west', c: 'central', northern: 'north', southern: 'south', eastern: 'east',
  western: 'west', saint: 'st', sint: 'st', ste: 'st', mt: 'mount', pr: 'prince', rep: 'republic', dem: 'democratic', cooks: 'cook' };
const FILLER = new Set('and the of i is isl isls island islands ile iles isla islas kingdom state province city'.split(' '));
const FORM = new Set('republic democratic federal peoples union commonwealth sultanate territory group archipelago atoll reef rocks'.split(' '));

/** "St Kitts & Nevis", "Saint Kitts and Nevis Is." -> "st kitts nevis" */
const plain = (name) => String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\(.*?\)/g, (m) => (/keeling|kinshasa|brazzaville/.test(m) ? m : ' ')).replace(/['’`.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').map((w) => SHORT[w] ?? w).filter((w) => !FILLER.has(w)).join(' ');

// Names that don't follow from the list's own, by prefix
const ALSO = {
  '1A': 'smom|sov mil order malta|sovereign mil order malta|sovereign military order malta|knights malta', '3DA': 'swaziland|eswatini', '3W': 'viet nam', '3Y/p': 'peter|peter first', '4O': 'crna gora',
  '4U1I': 'itu geneva|itu headquarters', '4U1U': 'un hq|un headquarters|united nations|un new york', '4W': 'east timor|timor leste',
  '9M2': 'malaysia|peninsular malaysia', '9M6': 'sabah|sarawak', '9Q': 'dr congo|congo dr|drc|zaire|congo kinshasa|democratic republic congo|democratic congo',
  A6: 'uae|emirates', BS7: 'scarborough', BV9P: 'pratas', BY: 'peoples republic china|prc', C5: 'gambia', CE9: 'antarctic', CY9: 'st paul',
  CE0Z: 'juan fernandez', D4: 'cape verde', DL: 'germany', 'E5/s': 'cook|rarotonga', 'E5/n': 'manihiki', E7: 'bosnia|bosnia hercegovina',
  EA9: 'spanish north africa', EI: 'republic ireland|eire', EX: 'kyrgyz republic', F: 'metropolitan france', FJ: 'st barts|st barth', 'FO/a': 'australs',
  'FO/m': 'marquesas', FS: 'french st martin',
  'FT/g': 'glorieuses', FO: 'tahiti', G: 'great britain|united kingdom|uk', HL: 'south korea|korea|korea south', HP: 'republic panama', HV: 'vatican|holy see',
  IS: 'sardegna', 'JD/m': 'marcus|minamitorishima', 'JD/o': 'bonin', K: 'usa|us|united states america|america', KG4: 'guantanamo',
  KH0: 'marianas|north marianas|north mariana|saipan', KH1: 'baker|howland', KH8: 'am samoa', KP2: 'usvi|us virgin', LA: 'norge', OK: 'czechia|czech', OM: 'slovakia|slovak',
  OY: 'faeroe|faeroes|faroes', P2: 'new guinea|png', P5: 'north korea|korea north|dprk', PY0S: 'st peter st paul rocks|st peter st paul', PA: 'holland|netherlands', PJ5: 'saba eustatius|st eustatius|statia', PJ7: 'st maarten|dutch st maarten',
  S9: 'sao tome', SV5: 'rhodes', T30: 'kiribati|gilbert', T31: 'phoenix|british phoenix', T32: 'line', T33: 'ocean', T7: 'san marino',
  TA: 'turkey|turkiye', TN: 'congo|congo brazzaville|congo republic|republic congo', TU: 'ivory coast', UA: 'russia|russian federation', UA9: 'asian russia|siberia',
  V6: 'fsm|federated states micronesia', V8: 'brunei', VK9C: 'cocos keeling|keeling', VP2V: 'bvi|british virgin', VP5: 'turks caicos',
  'VP8': 'malvinas|falklands', 'VP8/h': 'south shetlands', 'VP8/o': 'south orkneys', VU: 'bharat', VU4: 'andamans', VU7: 'laccadive|laccadives',
  XW: 'lao|lao pdr', XX9: 'macau', XZ: 'burma', YV0: 'aves|bird', Z3: 'macedonia', Z6: 'kosovo', Z8: 'south sudan', ZC4: 'cyprus sba|sba cyprus|uk sba cyprus|uk sov base areas|uk sovereign base areas|sovereign base areas cyprus|cyprus uk bases',
  ZL9: 'auckland campbell|new zealand subantarctic|campbell|auckland', ZS8: 'marion|prince edward marion', '3B9': 'rodrigues', '3C0': 'pagalu', '5W': 'west samoa',
};

let names = { index: null, map: null };
function nameMap(ix) {
  if (names.index === ix) return names.map;
  const map = new Map(), halves = new Map();
  const add = (key, e) => { if (key && !map.has(key)) map.set(key, e); };
  for (const e of ix.entities) { add(plain(e.name), e); add(plain(e.listed), e); }
  for (const e of ix.entities) for (const key of ALSO[e.prefix]?.split('|') ?? []) add(plain(key), e);
  // "Andaman" for "Andaman & Nicobar", as long as only one country has that half
  for (const e of ix.entities) {
    for (const half of e.name.split(/&| and /)) if (plain(half) !== plain(e.name)) halves.set(plain(half), halves.has(plain(half)) ? null : e);
  }
  for (const [key, e] of halves) if (e) add(key, e);
  names = { index: ix, map };
  return map;
}

/** A country by the name DX news uses for it ("Falkland Is", "St Kitts & Nevis", "DR Congo"). */
export function entityByName(name) {
  const key = plain(name), map = nameMap(index());
  if (!key) return null;
  if (map.has(key)) return whole(map.get(key));
  // Last try, as long as only one country fits: a known name with nothing but
  // form around it ("Republic of Chad"), or two and more words of a known name
  const words = key.split(' '), found = new Set();
  for (const [known, e] of map) {
    const w = known.split(' '), extra = words.filter((x) => !w.includes(x));
    if (w.every((x) => words.includes(x)) ? extra.every((x) => FORM.has(x)) : !extra.length && words.length > 1) found.add(e);
  }
  return found.size === 1 ? whole([...found][0]) : null;
}

// ── How rare it is ──────────────────────────────────────────────────────────

/** Club Log's { "1": "344", "2": "123", … } (rank to DXCC number) as a list, rarest first. */
export function parseWanted(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the most-wanted list had an unknown form');
  const list = [];
  for (const [rank, dxcc] of Object.entries(raw)) {
    const r = Number(rank), d = Number(dxcc);
    if (Number.isInteger(r) && r > 0 && r < 1000 && Number.isInteger(d) && d > 0) list[r - 1] = d;
  }
  if (list.filter(Boolean).length < 200) throw new Error('the most-wanted list was incomplete');
  return Array.from(list, (d) => d ?? null);
}

let ranks = { list: null, map: new Map() };
/** Most-wanted rank of a DXCC number, 1 = rarest; null when it isn't known. */
export function rankOf(dxcc) {
  const list = feedData('dxcc.wanted');
  if (list !== ranks.list) ranks = { list, map: new Map((list ?? []).map((d, i) => [d, i + 1])) };
  return ranks.map.get(Number(dxcc)) ?? null;
}

defineFeed({
  key: 'dxcc.cty', source: 'country-files.com', everyMs: 7 * DAY, freshMs: 30 * DAY, delayMs: 90_000,
  load: async () => parseCty(await getText(CTY_URL, { timeout: 30_000 })),
  valid: (d) => d.entities?.length >= 300,
});
defineFeed({
  key: 'dxcc.wanted', source: 'Club Log', everyMs: 7 * DAY, freshMs: 30 * DAY, delayMs: 6_000,
  load: async () => parseWanted(await getJson(WANTED_URL)),
});
