// The operator's own contacts: which days to ask QRZ for, putting the pages
// together, finding and counting.
import type { Contact, ModeGroup } from '../data/types.ts';

const DAY = 86_400_000;
/** How far back the log on the screen can go. */
export const LOG_DAYS = [30, 90, 365, 3650] as const;
export type LogDays = typeof LOG_DAYS[number];

const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);

/**
 * The time to ask for in stretches of at most a year, newest first: then the newest
 * contacts are on the screen at once, and a very large log can be left off between
 * two stretches without a hole in it. The first one ends tomorrow, so that a clock
 * a little ahead doesn't lose the latest contact.
 */
export function stretches(now: number, days: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [], start = now - days * DAY;
  for (let to = now + DAY; to > start;) {
    const from = Math.max(start, to - 365 * DAY);
    out.push({ from: dayOf(from), to: dayOf(to) });
    to = from - DAY;
  }
  return out;
}

/** Puts pages together: newest first, every contact once, as it was read last. The same list again when nothing changed. */
export function join(had: Contact[], more: Contact[]): Contact[] {
  const all = new Map(had.map((c) => [c.id, c]));
  let same = true;
  for (const c of more) {
    if (same && JSON.stringify(all.get(c.id)) !== JSON.stringify(c)) same = false;
    all.set(c.id, c);
  }
  return same ? had : [...all.values()].sort((a, b) => b.t - a.t || b.id.localeCompare(a.id, 'en', { numeric: true }));
}

export interface Tally { contacts: number; stations: number; countries: number; bands: number; confirmed: number }
export function tally(list: Contact[]): Tally {
  const kinds = (of: (c: Contact) => string | null) => new Set(list.map(of).filter(Boolean)).size;
  return { contacts: list.length, stations: kinds((c) => c.call), countries: kinds((c) => c.entity), bands: kinds((c) => c.band), confirmed: list.filter((c) => c.confirmed).length };
}

export interface BandCount { band: string; all: number; groups: [ModeGroup | null, number][] }
const GROUPS: (ModeGroup | null)[] = ['voice', 'cw', 'digital', null];
/** How many contacts on each band, and in what kind of mode, longest wave first. */
export function byBand(list: Contact[]): BandCount[] {
  return bandsIn(list, 99).map((band) => {
    const here = list.filter((c) => c.band === band);
    return { band, all: here.length, groups: GROUPS.map((g) => [g, here.filter((c) => c.group === g).length] as [ModeGroup | null, number]).filter(([, n]) => n) };
  });
}

const simple = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Contacts in which every word typed turns up: "germany ft8", "dl1", "jose 20m". */
export function find(list: Contact[], typed: string): Contact[] {
  const words = simple(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => {
    const text = simple([c.call, c.entity, c.name, c.qth, c.band, c.mode].filter(Boolean).join(' '));
    return words.every((w) => text.includes(w));
  });
}

export interface Place { c: Contact; lat: number; lon: number; group: ModeGroup | null }
/** What goes on the map: the newest contact for every place and kind of mode, the newest places last, so that they lie on top. */
export function places(list: Contact[], most = 1500): Place[] {
  const out = new Map<string, Place>();
  for (const c of list) {
    if (c.lat === null || c.lon === null) continue;
    const k = `${c.lat.toFixed(1)}/${c.lon.toFixed(1)}/${c.group}`;
    if (!out.has(k)) out.set(k, { c, lat: c.lat, lon: c.lon, group: c.group });
    if (out.size >= most) break;
  }
  return [...out.values()].reverse();
}

/** "20m" is "20 m", "70cm" is "70 cm" */
export const bandName = (band: string | null): string => (band ?? '').replace(/^([\d.]+)([a-z]+)$/, '$1 $2');

/** Wavelength in metres, for putting bands in order: "70cm" is 0.7. */
export const wavelength = (band: string): number => { const m = /^([\d.]+)(m|cm|mm)$/.exec(band); return m ? Number(m[1]) * { m: 1, cm: 0.01, mm: 0.001 }[m[2] as 'm' | 'cm' | 'mm'] : 0; };
/** The bands in a log, longest wave first; when there are too many, the ones used most. */
export function bandsIn(list: Contact[], most = 12): string[] {
  const n = new Map<string, number>();
  for (const c of list) if (c.band) n.set(c.band, (n.get(c.band) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, most).map(([b]) => b).sort((a, b) => wavelength(b) - wavelength(a));
}
