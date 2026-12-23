// Contacts to be had without waiting for luck: parks, summits and nets.
import type { BandId, LatLon, RegionId, Spot } from '../../data/types.ts';
import { band } from '../bands.ts';
import { heading, mhz } from '../format.ts';
import {
  clean, cut, list, MIN, modeGroup, placeName, plural, say, SHORT_MAX, spoke, title, type Candidate, type Context,
} from './context.ts';

// ── Parks and summits ───────────────────────────────────────────────────────

interface Hit { s: Spot; place: LatLon; km: number; value: number }

/** 2 = surely within reach, 1 = may be, 0 = no. Region tables are too coarse here: the skip zone decides. */
function reachable(c: Context, id: BandId, s: Spot, place: LatLon, km: number): 0 | 1 | 2 {
  if (!band(id).f2) return km <= 80 ? 1 : 0; // from a hilltop, if at all
  if (s.byLat !== null && s.byLon !== null && c.away({ lat: s.byLat, lon: s.byLon }) <= 400) return 2;
  const level = c.track(place)?.level(id);
  if (level) return level === 'open' ? 2 : level === 'maybe' ? 1 : 0;
  // No forecast: is anything on this band heard from about that far?
  const similar = (c.input.reception?.paths ?? []).some((p) => p.band === id && p.pairs >= 2 && Math.abs(p.km - km) < 250 + km * 0.25);
  return similar ? 2 : 0;
}

export function activators(c: Context): Candidate[] {
  const hits = new Map<string, Hit>();
  for (const s of c.input.spots ?? []) {
    if ((s.kind !== 'pota' && s.kind !== 'sota' && s.kind !== 'wwff') || c.now - s.t > 30 * MIN) continue;
    if (!c.can(s.band) || s.lat === null || s.lon === null || /\bQRT\b/i.test(s.comment)) continue;
    const g = modeGroup(s.mode, s.khz);
    if (g && !c.does(g)) continue;
    const place = { lat: s.lat, lon: s.lon }, km = c.away(place), sure = reachable(c, s.band, s, place, km);
    if (!sure) continue;
    // Another continent is a treat, but only when there is more than a forecast behind it
    const proven = s.region !== null && (c.heard.get(spoke(s.band, s.region))?.pairs ?? 0) >= 2;
    const value = sure * 2 + (km > 4000 ? (proven ? 3 : -2) : 0) + (s.kind === 'sota' ? 1.5 : 0) + (s.exact ? 0.5 : 0)
      + Math.min(1.5, Math.log2(Math.max(1, s.spotters)) / 2) - (c.now - s.t) / (6 * MIN);
    // The same activation on two bands, or in two programmes at once, is one
    const key = s.call.toUpperCase().replace(/\/(P|M|QRP)$/, ''), old = hits.get(key);
    if (!old || value > old.value) hits.set(key, { s, place, km, value });
  }
  if (!hits.size) return [];

  const all = [...hits.values()].sort((a, b) => b.value - a.value || a.s.id.localeCompare(b.s.id)), { s, place, km } = all[0];
  const summits = all.filter((h) => h.s.kind === 'sota').length, parks = all.length - summits;
  const onBand = new Map<BandId, number>();
  for (const h of all) onBand.set(h.s.band!, (onBand.get(h.s.band!) ?? 0) + 1);
  const busiest = [...onBand].sort((a, b) => b[1] - a[1] || band(a[0]).khz - band(b[0]).khz).slice(0, 2).map(([id]) => id);
  const bearing = c.bearing(place), call = clean(s.call).slice(0, 14), park = clean(s.refName || s.ref);
  const mode = s.mode && !s.modeGuessed ? clean(s.mode).slice(0, 8) : '', on = `on ${mhz(s.khz)}${mode && ` ${mode}`}`;
  const count = list([parks ? plural(parks, 'park') : '', summits ? plural(summits, 'summit') : ''].filter(Boolean));
  const where = `${c.km(km)} at ${heading(bearing)}, spotted ${c.age(s.t)}.`, one = all.length === 1;
  return [{
    id: 'activator:here', kind: 'activator', start: null, end: null, proof: 'spotted', tone: 'go', panel: 'activators',
    band: s.band!, khz: s.khz, ...(mode ? { mode } : {}), ...(s.region ? { region: s.region } : {}), bearing, to: place,
    score: 42 + Math.min(8, 2 * Math.log2(all.length)) + (km > 4000 ? 3 : 0),
    title: one ? title(`${call} ${on}`) : title(`${count} within reach`, `${count} in reach`, `${plural(all.length, 'activator')} within reach`),
    short: one ? `${call} ${c.label(s.band!)}` : cut(count, SHORT_MAX),
    detail: one ? say([park && `At ${park}, ${where}`, `A portable station, ${where}`]) : say(`Try ${call} ${on}: ${where}`, `Most are on ${c.labels(busiest)}.`),
  }];
}

// ── Nets ────────────────────────────────────────────────────────────────────

// NetLogger's nets are American; the district in the net control's call says roughly from where
const DISTRICTS: RegionId[] = ['nac', 'nae', 'nae', 'nae', 'nae', 'nac', 'naw', 'naw', 'nae', 'nac'];
function runFrom(control: string): RegionId[] {
  const m = /\b(?:A[A-L]|[KNW][A-Z]?)(\d)[A-Z]{1,3}\b/i.exec(control);
  return m ? [DISTRICTS[Number(m[1])]] : ['nac', 'nae', 'naw'];
}

/** Does a band carry to a region now? Measured if possible, else by forecast. */
function carries(c: Context, id: BandId, region: RegionId): 'heard' | 'forecast' | null {
  if ((c.heard.get(spoke(id, region))?.pairs ?? 0) >= 3) return 'heard';
  if (region === c.home) return c.ring().filter((t) => t.level(id) === 'open').length >= 2 ? 'forecast' : null;
  return c.track(c.anchor(region))?.level(id) === 'open' ? 'forecast' : null;
}

const WELL_ATTENDED = 8;
/** Hawaii still checks into nets on the mainland; Europe doesn't. */
const CHECK_IN_KM = 6500;

export function nets(c: Context): Candidate[] {
  const out: Candidate[] = [];
  for (const n of c.input.nets ?? []) {
    if (n.listeners < WELL_ATTENDED || !c.can(n.band) || !band(n.band).f2) continue;
    const g = modeGroup(n.mode, n.khz);
    if (g && !c.does(g)) continue;
    const from = runFrom(n.control).map((r) => ({ r, how: carries(c, n.band as BandId, r) })).find((x) => x.how);
    if (!from || (from.r !== c.home && c.away(c.anchor(from.r)) > CHECK_IN_KM)) continue;
    const name = clean(n.name), mode = clean(n.mode).slice(0, 8), label = c.label(n.band), on = `on ${mhz(n.khz)}`, near = from.r === c.home;
    const head = title(`${name} ${on}`, name), full = head.includes(on);
    const carry = `${label} ${from.how === 'heard' ? 'carries' : 'should carry'} ${near ? 'well at short range' : `to ${placeName(from.r)}`} now.`;
    out.push({
      id: `net:${n.id}`, kind: 'net', start: null, end: null,
      proof: from.how === 'heard' ? 'spotted' : 'forecast', tone: 'go', panel: 'nets', band: n.band, khz: n.khz, ...(mode ? { mode } : {}),
      region: from.r, title: head, short: cut(name, SHORT_MAX),
      score: 32 + Math.min(10, 3 * Math.log2(n.listeners / WELL_ATTENDED)) - (near || c.away(c.anchor(from.r)) < 5000 ? 0 : 8),
      detail: say(`${full ? 'Check in' : `Check in ${on}`}${mode && ` ${full ? `on ${mode}` : mode}`}: ${n.listeners} stations are logged in.`, carry),
    });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 1);
}
