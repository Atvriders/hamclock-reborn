// What the operator has chosen, and what the screen is looking at right now.
import { create } from 'zustand';
import type { BandId, LatLon, ModeGroup, PanelId, RegionId } from './types.ts';
import { gridToLatLon, latLonToGrid } from '../lib/geo.ts';
import { guessPlace } from '../lib/guess.ts';
import { DEFAULT_ORDER } from '../layout/solver.ts';
import { LOG_DAYS, type LogDays } from '../lib/log.ts';
import { SCENES, THEMES, type SceneId, type ThemeId } from '../lib/themes.ts';

export interface Station extends LatLon {
  /** '' when the operator didn't say */
  call: string;
  grid: string;
}

/** The strip across the top that the operator can add. Their own picture is kept apart from it, see `picture`. */
export interface Banner {
  /** what is drawn: nothing, the scene that goes with the colours, a chosen one, or the operator's own picture */
  scene: 'off' | 'theme' | 'plain' | 'own' | SceneId;
  /** the large words; '' = the callsign, or none over the operator's own picture */
  words: string;
  /** a smaller line under them */
  line: string;
  size: 1 | 2 | 3;
  /** the end at which the operator's own picture stands in a drawn scene */
  own: 'no' | 'left' | 'right';
  /** which part of the picture shows when it is the whole banner: 0 = top, 1 = bottom */
  focus: number;
}

export interface Settings {
  units: 'metric' | 'imperial';
  timeMode: 'utc' | 'local';
  /** 'sun' = light by day, dark by night */
  theme: ThemeId | 'sun';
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
  /** the log lies in front of the panel it shares a place with, and on the map */
  logFront: boolean;
  logDays: LogDays;
  banner: Banner;
}

/** Where the planner is aimed. */
export interface Target extends LatLon { name: string; region: RegionId | null; call?: string; /** when it was chosen in the log: which contact */ contact?: string }

const US = /^(America|Pacific\/Honolulu|US)\b/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '')
  && /-US\b/.test(typeof navigator === 'undefined' ? '' : navigator.language);

export const DEFAULTS: Settings = {
  units: US ? 'imperial' : 'metric', timeMode: 'utc', theme: 'night', text: 1,
  order: [...DEFAULT_ORDER], hidden: [], bands: [], modes: [], watch: [], mapView: 'flat',
  logFront: false, logDays: 90, banner: { scene: 'off', words: '', line: '', size: 2, own: 'no', focus: 0.5 },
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

function cleanBanner(raw: unknown): Banner {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Partial<Banner>, d = DEFAULTS.banner;
  const one = <T,>(v: unknown, allowed: readonly T[], or: T) => (allowed.includes(v as T) ? (v as T) : or);
  const words = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, most) : '');
  return {
    scene: one(b.scene, ['off', 'theme', 'plain', 'own', ...SCENES.map((s) => s.id)], d.scene), words: words(b.words, 40), line: words(b.line, 80),
    size: one(b.size, [1, 2, 3], d.size), own: one(b.own, ['no', 'left', 'right'], d.own),
    focus: typeof b.focus === 'number' && b.focus >= 0 && b.focus <= 1 ? b.focus : d.focus,
  };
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
    theme: one(s.theme, ['sun', ...THEMES.map((t) => t.id)], DEFAULTS.theme),
    text: typeof s.text === 'number' && s.text >= 0.7 && s.text <= 1.6 ? s.text : 1,
    // The log is a tab on another panel, so it has no place in the order
    order, hidden: [...known(s.hidden), ...(list(s.hidden).includes('log') ? ['log' as const] : [])],
    bands: list(s.bands).slice(0, 12) as BandId[],
    modes: list(s.modes).filter((m) => ['voice', 'cw', 'digital'].includes(m)) as ModeGroup[],
    watch: list(s.watch).map((w) => w.trim().toUpperCase()).filter(Boolean).slice(0, 50),
    mapView: one(s.mapView, ['flat', 'beam'], 'flat'),
    logFront: s.logFront === true, logDays: one(s.logDays, [...LOG_DAYS], DEFAULTS.logDays), banner: cleanBanner(s.banner),
  };
}
const loadSettings = (): Settings => { try { return cleanSettings(JSON.parse(read('settings') || '{}')); } catch { return cleanSettings({}); } };

interface App {
  station: Station | null;
  skipped: boolean;
  settings: Settings;
  /** opens the operator's logbook at QRZ; '' = none. Kept apart from the settings, and shown nowhere in full. */
  qrzKey: string;
  /** the operator's own picture for the banner, as a data: address */
  picture: string | null;
  /** the moment the screen shows; null = now */
  at: number | null;
  /** band drawn on the map; null = whatever is best */
  band: BandId | null;
  /** the only band shown while the log is on the map, as the log writes it ("70cm"); null = all */
  logBand: string | null;
  target: Target | null;
  /** panel opened large */
  big: PanelId | null;
  /** 'log' is the settings, opened at the key to the logbook */
  dialog: 'settings' | 'setup' | 'log' | null;
  /** says whether this browser could keep it */
  setPicture(p: string | null): boolean;
  setQrzKey(key: string): void;
  setStation(s: Station | null): void;
  skip(): void;
  set(p: Partial<Settings>): void;
  look(at: number | null): void;
  pickBand(b: BandId | null): void;
  pickLogBand(b: string | null): void;
  aim(t: Target | null): void;
  open(p: PanelId | null): void;
  show(d: App['dialog']): void;
}

export const useApp = create<App>((set, get) => ({
  station: loadStation(),
  skipped: read('setup_skipped') === 'true' || read('setup_skipped') === '1',
  settings: loadSettings(),
  qrzKey: read('qrz_key') ?? '',
  picture: read('banner_picture'),
  at: null, band: null, logBand: null, target: null, big: null, dialog: null,
  setQrzKey: (qrzKey) => { write('qrz_key', qrzKey || null); set({ qrzKey }); },
  setPicture: (picture) => { write('banner_picture', picture); set({ picture }); return read('banner_picture') === picture; },
  setStation: (station) => { saveStation(station); set({ station, target: null }); },
  skip: () => { write('setup_skipped', 'true'); set({ skipped: true, dialog: null }); },
  set: (p) => { const settings = cleanSettings({ ...get().settings, ...p }); write('settings', JSON.stringify(settings)); set({ settings }); },
  look: (at) => set({ at }),
  pickBand: (band) => set({ band }),
  pickLogBand: (logBand) => set({ logBand }),
  aim: (target) => set({ target }),
  open: (big) => set({ big }),
  show: (dialog) => set({ dialog }),
}));

/** Until the operator says where they are: the middle of their time zone. */
const guess = guessPlace(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset());
export const NOWHERE: Station = { call: '', ...guess, grid: latLonToGrid(guess.lat, guess.lon, 4) };
export const useStation = (): Station => useApp((s) => s.station) ?? NOWHERE;
export const useSettings = (): Settings => useApp((s) => s.settings);
