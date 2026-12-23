// What the operator has chosen, and what the screen is looking at right now.
import { create } from 'zustand';
import type { BandId, LatLon, ModeGroup, PanelId, RegionId } from './types.ts';
import { gridToLatLon, latLonToGrid } from '../lib/geo.ts';
import { guessPlace } from '../lib/guess.ts';
import { DEFAULT_ORDER } from '../layout/solver.ts';

export interface Station extends LatLon {
  /** '' when the operator didn't say */
  call: string;
  grid: string;
}

export interface Settings {
  units: 'metric' | 'imperial';
  timeMode: 'utc' | 'local';
  theme: 'night' | 'day' | 'sun';
  /** multiplies the root font size */
  text: number;
  /** panels in order of importance; the map is always first */
  order: PanelId[];
  hidden: PanelId[];
  /** what the operator can use; empty means everything */
  bands: BandId[];
  modes: ModeGroup[];
  /** callsigns, prefixes or places to look out for */
  watch: string[];
  mapView: 'flat' | 'beam';
}

/** Where the planner is aimed. */
export interface Target extends LatLon { name: string; region: RegionId | null; call?: string }

const US = /^(America|Pacific\/Honolulu|US)\b/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '')
  && /-US\b/.test(typeof navigator === 'undefined' ? '' : navigator.language);

export const DEFAULTS: Settings = {
  units: US ? 'imperial' : 'metric', timeMode: 'utc', theme: 'night', text: 1,
  order: [...DEFAULT_ORDER], hidden: [], bands: [], modes: [], watch: [], mapView: 'flat',
};

// Until the site was called HamHQ its keys began with "hamclock_": still read, so nobody has to set up twice
const NAME = 'hamhq_', OLD = 'hamclock_';
const read = (k: string): string | null => { try { return localStorage.getItem(NAME + k) ?? localStorage.getItem(OLD + k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { if (v === null) localStorage.removeItem(NAME + k); else localStorage.setItem(NAME + k, v); localStorage.removeItem(OLD + k); } catch { /* private window */ }
};

export function loadStation(): Station | null {
  const grid = (read('grid') || '').trim();
  const lat = parseFloat(read('lat') || ''), lon = parseFloat(read('lng') || '');
  const typed = gridToLatLon(grid);
  let at: LatLon | null = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : null;
  // A hand-typed grid used to be saved without moving the station: the grid is what the operator meant
  if (typed && (!at || !latLonToGrid(at.lat, at.lon, 6).toUpperCase().startsWith(grid.toUpperCase().slice(0, 4)))) at = typed;
  if (!at) return null;
  return { ...at, call: (read('callsign') || '').toUpperCase(), grid: typed ? grid : latLonToGrid(at.lat, at.lon, 6) };
}
export function saveStation(s: Station | null) {
  write('callsign', s ? s.call : null);
  write('grid', s ? s.grid : null);
  write('lat', s ? String(s.lat) : null);
  write('lng', s ? String(s.lon) : null);
}

/** Saved settings from any earlier version, with whatever is missing or strange replaced. */
export function cleanSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const one = <T,>(v: unknown, allowed: T[], d: T) => (allowed.includes(v as T) ? (v as T) : d);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const known = (v: unknown) => [...new Set(list(v))].filter((p) => (DEFAULT_ORDER as string[]).includes(p)) as PanelId[];
  const order = known(s.order);
  // A panel added in a newer version appears where it belongs instead of not at all
  DEFAULT_ORDER.forEach((p, i) => { if (!order.includes(p)) order.splice(Math.min(i, order.length), 0, p); });
  return {
    units: one(s.units, ['metric', 'imperial'], DEFAULTS.units),
    timeMode: one(s.timeMode, ['utc', 'local'], DEFAULTS.timeMode),
    theme: one(s.theme, ['night', 'day', 'sun'], DEFAULTS.theme),
    text: typeof s.text === 'number' && s.text >= 0.7 && s.text <= 1.6 ? s.text : 1,
    order, hidden: known(s.hidden),
    bands: list(s.bands).slice(0, 12) as BandId[],
    modes: list(s.modes).filter((m) => ['voice', 'cw', 'digital'].includes(m)) as ModeGroup[],
    watch: list(s.watch).map((w) => w.trim().toUpperCase()).filter(Boolean).slice(0, 50),
    mapView: one(s.mapView, ['flat', 'beam'], 'flat'),
  };
}
const loadSettings = (): Settings => { try { return cleanSettings(JSON.parse(read('settings') || '{}')); } catch { return cleanSettings({}); } };

interface App {
  station: Station | null;
  skipped: boolean;
  settings: Settings;
  /** the moment the screen shows; null = now */
  at: number | null;
  /** band drawn on the map; null = whatever is best */
  band: BandId | null;
  target: Target | null;
  /** panel opened large */
  big: PanelId | null;
  dialog: 'settings' | 'setup' | null;
  setStation(s: Station | null): void;
  skip(): void;
  set(p: Partial<Settings>): void;
  look(at: number | null): void;
  pickBand(b: BandId | null): void;
  aim(t: Target | null): void;
  open(p: PanelId | null): void;
  show(d: App['dialog']): void;
}

export const useApp = create<App>((set, get) => ({
  station: loadStation(),
  skipped: read('setup_skipped') === 'true' || read('setup_skipped') === '1',
  settings: loadSettings(),
  at: null, band: null, target: null, big: null, dialog: null,
  setStation: (station) => { saveStation(station); set({ station, target: null }); },
  skip: () => { write('setup_skipped', 'true'); set({ skipped: true, dialog: null }); },
  set: (p) => { const settings = cleanSettings({ ...get().settings, ...p }); write('settings', JSON.stringify(settings)); set({ settings }); },
  look: (at) => set({ at }),
  pickBand: (band) => set({ band }),
  aim: (target) => set({ target }),
  open: (big) => set({ big }),
  show: (dialog) => set({ dialog }),
}));

/** Until the operator says where they are: the middle of their time zone. */
const guess = guessPlace(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset());
export const NOWHERE: Station = { call: '', ...guess, grid: latLonToGrid(guess.lat, guess.lon, 4) };
export const useStation = (): Station => useApp((s) => s.station) ?? NOWHERE;
export const useSettings = (): Settings => useApp((s) => s.settings);
