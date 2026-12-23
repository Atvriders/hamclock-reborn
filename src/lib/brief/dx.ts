// Rare and wanted stations: who is on the air, whether they can be reached from
// here now, and if not, when.
import type { BandId, Dxpedition, LatLon, ModeGroup, Spot } from '../../data/types.ts';
import { band, HF_BANDS } from '../bands.ts';
import { dayName, mhz } from '../format.ts';
import { DAY, HOUR } from '../sun.ts';
import {
  capital, clean, list, MIN, modeGroup, ramp, say, SHORT_MAX, spoke, title, type Candidate, type Context, type Opening, type Track,
} from './context.ts';

const FRESH = 15 * MIN;
/** Somebody this close hears what you hear, near enough. */
const NEIGHBOUR_KM = 800;
/** Up to here a country is rare; a little beyond it is still worth a call when it is loud. */
const RARE = 100, UNCOMMON = 150;

// ── The watch list ──────────────────────────────────────────────────────────

const words = (s: string): string[] => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/['’.]/g, '')
  .split(/[^A-Z0-9]+/).filter((w) => w && !/^(THE|AND|OF|IS|ISL|ISLAND|ISLANDS)$/.test(w)).map((w) => (w.length > 4 ? w.replace(/S$/, '') : w));

const SUFFIX = /^(P|M|A|MM|AM|QRP|QRPP|LH|\d)$/;
const isCall = (s: string): boolean => /^[A-Z0-9]{1,3}\d[A-Z0-9]*[A-Z]$/.test(s) && s.length >= 5;

/** Does a call, prefix or country on the operator's list fit this station? Returns the entry. */
export function watched(list: string[], call: string, entity: string | null): string | null {
  const whole = call.toUpperCase(), parts = whole.split('/').filter((p) => !SUFFIX.test(p));
  // In VP8/G4ABC the short part says where
  const where = [...parts].sort((a, b) => a.length - b.length)[0] ?? whole, names = words(entity ?? '');
  return list.find((entry) => {
    const e = entry.trim().toUpperCase();
    if (!e) return false;
    if (e === whole || parts.includes(e)) return true;
    if (/^[A-Z0-9]{1,4}$/.test(e) && !isCall(e) && where.startsWith(e) && (e.length > 1 || /\d/.test(where[1] ?? ''))) return true;
    const wanted = words(e);
    return wanted.length > 0 && wanted.join('').length > 2 && wanted.every((w) => names.includes(w));
  }) ?? null;
}

// ── Names ───────────────────────────────────────────────────────────────────

/** "Republic of the Congo" and "Fed. Rep. of Germany" the way people say it. */
const country = (entity: string | null): string => clean(entity).replace(/^Dem\. Rep\. of the /, 'DR ')
  .replace(/^(Republic|Kingdom|Fed\. Rep\.) of (the )?/, '').replace(/^Korea$/, 'South Korea');
const noIslands = (name: string): string => name.replace(/ (Islands?|Is\.)$/, '');
const callOf = (call: string): string => clean(call).slice(0, 14);
/** K1ABC/P is K1ABC gone out for the day. */
const keyOf = (call: string): string => callOf(call).toUpperCase().replace(/\/(P|M|QRP)$/, '');

/** Call, place and what follows, as much of it as fits. */
const named = (call: string, name: string, end: string, more = ''): string =>
  title(...(name ? [`${call} ${name}${end}${more}`, `${call} ${noIslands(name)}${end}${more}`, `${call} ${noIslands(name)}${end}`] : []), `${call}${end}${more}`, `${call}${end}`);
/** The place, unless the title has it. */
const place = (name: string, head: string): string => (name && !head.includes(noIslands(name)) ? name : '');
const wanted = (rank: number | null): string => (rank !== null && rank <= 200 ? `no. ${rank} on Club Log's most-wanted list` : '');
const sentence = (...parts: string[]): string => { const s = parts.filter(Boolean).join(', '); return s && `${capital(s)}.`; };

// ── Stations on the air ─────────────────────────────────────────────────────

/** Best evidence first. */
type Reach = 'neighbour' | 'heard' | 'open' | 'maybe' | 'unknown' | 'closed';
const ORDER: Reach[] = ['neighbour', 'heard', 'open', 'maybe', 'unknown', 'closed'];
const REACHED: Reach[] = ['neighbour', 'heard', 'open'];

interface Sighting { s: Spot; reach: Reach; track: Track | null; place: LatLon | null; near: number | null }

function sight(c: Context, s: Spot): Sighting {
  const place = s.lat !== null && s.lon !== null ? { lat: s.lat, lon: s.lon } : s.region ? c.anchor(s.region) : null;
  const near = s.byLat !== null && s.byLon !== null ? c.away({ lat: s.byLat, lon: s.byLon }) : null;
  const id = s.band as BandId, f2 = band(id).f2, track = place && f2 ? c.track(place) : null;
  const level = track?.level(id), regionHeard = s.region !== null && (c.heard.get(spoke(id, s.region))?.pairs ?? 0) >= 2;
  const reach: Reach = near !== null && near <= NEIGHBOUR_KM ? 'neighbour'
    : regionHeard ? (level === 'closed' ? 'maybe' : 'heard') // a region is large, and they may sit in its far corner
    : level ?? (f2 ? 'unknown' : 'closed');
  return { s, reach, track, place, near };
}

function station(c: Context, key: string, seen: Sighting[], entry: string | null): Candidate | null {
  const order = (x: Sighting) => -ORDER.indexOf(x.reach) * 10 - (c.now - x.s.t) / (3 * MIN) + Math.min(4, x.s.spotters);
  const { s, reach, track, place: at, near } = [...seen].sort((a, b) => order(b) - order(a) || a.s.id.localeCompare(b.s.id))[0];
  const { rank } = s, call = callOf(s.call), name = country(s.entity), label = c.label(s.band!);
  const mode = s.mode && !s.modeGuessed ? clean(s.mode).slice(0, 8) : '';
  const bearing = at ? c.bearing(at) : undefined, aim = bearing === undefined ? '' : `${capital(c.point(bearing))}: `;
  const base = {
    id: `dx:${key}`, kind: 'dx' as const, panel: 'dx' as const, band: s.band!, khz: s.khz, must: entry !== null, short: `${call} ${label}`,
    title: named(call, name, ` on ${mhz(s.khz)}`, mode && ` ${mode}`),
    ...(s.region ? { region: s.region } : {}), ...(mode ? { mode } : {}), ...(at ? { bearing, to: at } : {}),
  };
  const mine = entry === null ? '' : 'on your watch list';
  const rarity = rank === null ? 0 : 88 - 0.2 * (rank - 1) - (rank > RARE ? 8 : 0);

  if (reach === 'closed') {
    // Not now. The earliest opening on any band it was spotted on
    let next: { x: Sighting; w: Opening } | null = null;
    for (const x of seen) {
      const w = x.track?.stretches(x.s.band!).find((o) => !o.running && o.long >= 30 * MIN);
      if (w && (!next || w.start < next.w.start)) next = { x, w };
    }
    if (!next) {
      return entry === null ? null : {
        ...base, start: null, end: null, proof: 'spotted', tone: 'watch', score: 90,
        detail: say(c.hasForecast && track ? `On your watch list, but ${label} shows no opening from here in the next 24 hours.`
          : `On your watch list, but nothing says ${label} reaches them from here now.`, sentence(place(name, base.title), wanted(rank))),
      };
    }
    if (entry === null && rank! > RARE) return null;
    const { x, w } = next, on = c.label(x.s.band!), head = named(call, name, ` on ${on}`);
    const why = [place(name, head), mine, wanted(rank)];
    return {
      ...base, band: x.s.band!, khz: x.s.khz, title: head, short: `${call} ${on}`, start: w.start, end: w.end, proof: 'forecast', tone: 'watch',
      score: entry !== null ? 91 : rarity - 24 - 6 * ramp(w.start - c.now, 3 * HOUR, 20 * HOUR),
      detail: say(`${aim}${on} should open about ${c.at(w.start)}.`, [sentence(...why, `now on ${mhz(x.s.khz)}`), sentence(...why), sentence(mine, wanted(rank))]),
    };
  }

  if (entry === null && rank! > RARE && !REACHED.includes(reach)) return null;
  const close = near !== null && near <= NEIGHBOUR_KM;
  const how = close ? `heard ${c.roughly(near)} from you` : reach === 'heard' ? `${label} is open that way` : reach === 'open' ? `${label} should be open`
    : reach === 'maybe' ? `${label} is only a maybe` : `no forecast for ${label}`;
  const why = [place(name, base.title), mine, wanted(rank)], spotted = `spotted ${c.age(s.t)}`;
  return {
    ...base, start: null, end: track && track.level(s.band!) !== 'closed' ? track.closes(s.band!) : null, proof: 'spotted', tone: 'go',
    score: entry !== null ? 92 + (REACHED.includes(reach) ? 2 : 0) + (rank !== null && rank <= RARE ? 0.5 : 0)
      : Math.min(89, rarity + (close ? 3 : reach === 'heard' ? 2 : reach === 'maybe' ? -6 : reach === 'unknown' ? -5 : 0)
        - (c.now - s.t) / (5 * MIN) + Math.min(2, Math.log2(Math.max(1, s.spotters)) / 2)),
    detail: say(aim ? `${aim}${how}.` : `${capital(how)}.`, [
      s.spotters > 1 && sentence(...why, `${spotted} by ${s.spotters} stations`), sentence(...why, spotted), sentence(...why), sentence(mine, wanted(rank))]),
  };
}

export function dx(c: Context): Candidate[] {
  const byCall = new Map<string, Sighting[]>();
  for (const s of c.input.spots ?? []) {
    if (c.now - s.t > FRESH || !c.can(s.band)) continue;
    const g = modeGroup(s.mode, s.khz);
    if (g && !c.does(g)) continue;
    const wanted = watched(c.prefs.watch, s.call, s.entity) !== null;
    if (!wanted && (s.kind !== 'dx' || s.rank === null || s.rank > UNCOMMON)) continue;
    const x = sight(c, s);
    if (!wanted && x.place && c.away(x.place) < NEIGHBOUR_KM) continue; // next door isn't DX, however rare
    byCall.set(keyOf(s.call), [...(byCall.get(keyOf(s.call)) ?? []), x]);
  }

  const out: Candidate[] = [], byEntry = new Map<string, Candidate[]>(), byEntity = new Map<string, Candidate>();
  for (const [key, seen] of byCall) {
    const { call, entity } = seen[0].s, entry = watched(c.prefs.watch, call, entity), item = station(c, key, seen, entry);
    if (!item) continue;
    if (entry !== null) byEntry.set(entry, [...(byEntry.get(entry) ?? []), item]);
    else {
      // Two operators on the same island are one opportunity
      const other = byEntity.get(entity ?? key);
      if (!other || better(item, other) < 0) byEntity.set(entity ?? key, item);
    }
  }
  // One place per entry of the list: "Japan" must not fill the screen with Japan
  for (const items of byEntry.values()) out.push(items.sort(better)[0]);
  return [...out, ...[...byEntity.values()].sort(better).slice(0, 5)];
}
const better = (a: Candidate, b: Candidate): number => b.score - a.score || a.id.localeCompare(b.id);

// ── DXpeditions ─────────────────────────────────────────────────────────────

/** Bands and modes in an announcement such as "40 20 17 15 12 10m; SSB FT8"; null when it doesn't say. */
export function announced(notes: string): { bands: BandId[] | null; modes: ModeGroup[] | null } {
  const metres = new Set<number>(), known = HF_BANDS.map((b) => b.metres).concat(6);
  for (const m of notes.matchAll(/\b(\d{1,3})\s?[-–]\s?(\d{1,3})\s?m\b/gi)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (known.includes(a) && known.includes(b)) known.filter((x) => x <= Math.max(a, b) && x >= Math.min(a, b) && x !== 60).forEach((x) => metres.add(x));
  }
  for (const m of notes.matchAll(/\b((?:\d{1,3}[\s,/]+)*)(\d{1,3})\s?m{1,2}\b/gi)) {
    for (const n of `${m[1]} ${m[2]}`.match(/\d+/g) ?? []) if (known.includes(Number(n))) metres.add(Number(n));
  }
  if (/\bHF\b/.test(notes)) HF_BANDS.forEach((b) => metres.add(b.metres));
  const modes: ModeGroup[] = [];
  if (/\b(SSB|phone|voice)\b/i.test(notes)) modes.push('voice');
  if (/\bCW\b/i.test(notes)) modes.push('cw');
  if (/\b(FT[248]|RTTY|PSK\d*|JT\d*|JS8|Q65|MSK\d*|digi\w*)\b/i.test(notes)) modes.push('digital');
  return {
    bands: metres.size ? [...metres].map((m) => `${m}m` as BandId) : null,
    modes: modes.length ? modes : null,
  };
}

const MODE_WORDS: Record<ModeGroup, string> = { voice: 'SSB', cw: 'CW', digital: 'digital modes' };

/** The band and the hours the forecast favours: near the best frequency, long enough to use, now rather than later. */
function chance(track: Track, bands: BandId[]): { band: BandId; w: Opening } | null {
  let best: { band: BandId; w: Opening } | null = null, top = 0;
  for (const id of bands) for (const w of track.stretches(id)) {
    if (w.long < 30 * MIN) continue;
    const v = w.fit * (0.5 + 0.5 * ramp(w.long, 0, 3 * HOUR)) * (w.running ? 1.3 : 1);
    if (v > top) { top = v; best = { band: id, w }; }
  }
  return best;
}

/** Longer than this and it is more a resident than an expedition. */
const LONG = 75 * DAY;

function expedition(c: Context, d: Dxpedition): Candidate | null {
  const entry = watched(c.prefs.watch, d.call, d.entity), said = announced(d.notes);
  const modes = said.modes?.filter(c.does) ?? null;
  const bands = (said.bands ?? HF_BANDS.map((b) => b.id)).filter((id) => band(id).f2 && c.can(id) && (!modes || modes.some((m) => c.fits(id, m))));
  if (!bands.length || modes?.length === 0) return null;

  const call = callOf(d.call), name = country(d.entity), rank = d.rank ?? 260;
  const at = d.lat !== null && d.lon !== null ? { lat: d.lat, lon: d.lon } : d.region ? c.anchor(d.region) : null;
  const track = at && c.track(at), pick = track ? chance(track, bands) : null, bearing = at ? c.bearing(at) : undefined;
  const day = (t: number) => dayName(t, c.prefs.timeMode, c.now);
  const mine = entry === null ? '' : 'on your watch list', how = modes ? ` with ${list(modes.map((m) => MODE_WORDS[m]))}` : '';
  const base = {
    id: `dxpedition:${keyOf(d.call)}`, kind: 'dxpedition' as const, panel: 'dxpeditions' as const, must: entry !== null,
    ...(d.region ? { region: d.region } : {}), ...(at ? { bearing, to: at } : {}),
  };
  if (d.start > c.now) {
    const head = title(name && `${call} ${name} starts`, name && `${call} ${noIslands(name)} starts`, `${call} starts`), why = [place(name, head), mine, wanted(d.rank)];
    return {
      ...base, start: d.start, end: d.end, proof: 'scheduled', tone: 'watch', title: head,
      short: name && `${call} ${noIslands(name)}`.length <= SHORT_MAX ? `${call} ${noIslands(name)}` : `${call} starts`,
      score: entry !== null ? 89 : 56 - 0.14 * Math.min(rank, 260) - (1.5 * (d.start - c.now)) / DAY,
      detail: say(`On the air until ${day(d.end)}${how}.`, [sentence(...why), sentence(mine, wanted(d.rank))],
        pick && `${c.label(pick.band)} suits them best from here.`),
    };
  }

  const last = (c.input.spots ?? []).filter((s) => s.call.toUpperCase() === d.call.toUpperCase() && c.now - s.t <= HOUR).sort((a, b) => b.t - a.t)[0];
  const head = pick ? named(call, name, ` on ${c.label(pick.band)}`) : title(name && `${call} ${name}`, name && `${call} ${noIslands(name)}`, call);
  const news = last ? `last spotted ${c.age(last.t)} on ${mhz(last.khz)}` : pick?.w.running && c.input.spots?.length ? 'not spotted in the last hour' : '', until = `on the air until ${day(d.end)}`;
  const about = [news && sentence(place(name, head), mine, news, wanted(d.rank)), news && sentence(place(name, head), mine, news),
    sentence(place(name, head), mine, `${until}${how}`, wanted(d.rank)), sentence(place(name, head), mine, `${until}${how}`), sentence(mine, until)];
  const score = 72 - 0.18 * Math.min(rank, 260) - (d.end - d.start > LONG ? 8 : 0) + (last ? 3 : c.input.spots?.length ? -5 : 0)
    + (!track ? 0 : !pick ? -25 : pick.w.running ? 3 : pick.w.start - c.now <= 3 * HOUR ? 1 : -2);
  if (!pick) {
    return {
      ...base, start: null, end: d.end, proof: 'scheduled', tone: 'watch', score: entry !== null ? 89 : score, title: head, short: `${call} on the air`,
      detail: say(track && 'No good opening from here in the next 24 hours, by the forecast.', about),
    };
  }
  const { start, end, running } = pick.w;
  return {
    ...base, band: pick.band, start: running ? null : start, end, proof: 'forecast', tone: running ? 'go' : 'watch', score: entry !== null ? 90 : score,
    title: head, short: `${call} ${c.label(pick.band)}`,
    detail: say(`${capital(c.point(bearing!))}: ${running ? `${c.label(pick.band)} is the best band for it now` : `the best band and time for it`}, by forecast.`, about),
  };
}

export function dxpeditions(c: Context, stations: Candidate[]): Candidate[] {
  // Somebody already listed from the same place, with a frequency, beats an announcement
  const calls = new Set(stations.map((i) => i.id)), listed = new Set((c.input.spots ?? []).filter((s) => calls.has(`dx:${keyOf(s.call)}`)).map((s) => s.entity));
  const near = (c.input.dxpeditions ?? []).filter((d) => d.end >= c.now && d.start - c.now <= 7 * DAY && !listed.has(d.entity) && !calls.has(`dx:${keyOf(d.call)}`));
  // Only the likely winners get the full forecast: it is the costly part
  const order = (d: Dxpedition) => (watched(c.prefs.watch, d.call, d.entity) !== null ? -1000 : 0) + (d.rank ?? 260)
    + (d.start > c.now ? 60 : 0) + (d.end - d.start > LONG ? 40 : 0);
  const found = near.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id)).slice(0, 6)
    .map((d) => ({ entity: d.entity, item: expedition(c, d) })).filter((x): x is { entity: string; item: Candidate } => x.item !== null).sort((a, b) => better(a.item, b.item));
  // Several calls from the same place are one opportunity
  return found.filter((x, i) => found.findIndex((y) => y.entity === x.entity) === i).map((x) => x.item);
}
