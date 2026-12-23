// Keeps the screen's copy of the server's data current, quietly.
//
// Each address has its own rhythm. Failures keep the old data and try again
// sooner; a hidden tab stops asking and catches up the moment it's looked at.
import { create } from 'zustand';
import type { CallsignInfo, Feed, ForecastGrid, LocalWeather, NowBundle, Reception, SatInfo, SpotsBundle } from './types.ts';
import { useApp, NOWHERE } from './store.ts';

interface Data {
  now: NowBundle | null;
  spots: SpotsBundle | null;
  reception: Feed<Reception> | null;
  forecast: Feed<ForecastGrid> | null;
  sats: Feed<SatInfo[]> | null;
  weather: Feed<LocalWeather> | null;
  /** when the server last answered anything, and since when it hasn't */
  lastAnswer: number | null;
  silentSince: number | null;
  /** how far this device's clock is off, ms; 0 unless it is badly wrong */
  clockOff: number;
  /** DXCC number of the operator's own country; null when unknown */
  home: number | null;
}
export const useData = create<Data>(() => ({
  now: null, spots: null, reception: null, forecast: null, sats: null, weather: null,
  lastAnswer: null, silentSince: null, clockOff: 0, home: null,
}));

type Key = 'now' | 'spots' | 'reception' | 'forecast' | 'sats' | 'weather';
const SECOND = 1000, MINUTE = 60 * SECOND;
const EVERY: Record<Key, number> = {
  now: MINUTE, spots: 30 * SECOND, reception: 4 * MINUTE, forecast: 10 * MINUTE, sats: 60 * MINUTE, weather: 15 * MINUTE,
};

/** One decimal, about 10 km: enough for weather and reception, and no closer than that leaves the browser. */
function where(): string {
  const s = useApp.getState().station ?? NOWHERE;
  return `lat=${s.lat.toFixed(1)}&lon=${s.lon.toFixed(1)}`;
}
const url = (k: Key) => `/api/v2/${k}${k === 'reception' || k === 'weather' ? `?${where()}` : ''}`;

/** True time to within a second or two, from the server's Date header. */
function checkClock(res: Response, asked: number) {
  const said = Date.parse(res.headers.get('date') || '');
  if (!Number.isFinite(said)) return;
  const off = said + 500 - (asked + Date.now()) / 2;
  const clockOff = Math.abs(off) > 20 * SECOND ? Math.round(off) : 0;
  if (Math.abs(clockOff - useData.getState().clockOff) > 2 * SECOND) useData.setState({ clockOff });
}
export const trueNow = (): number => Date.now() + useData.getState().clockOff;

const timers = new Map<Key, ReturnType<typeof setTimeout>>();
const fails = new Map<Key, number>();
const due = new Map<Key, number>();

async function ask(k: Key) {
  clearTimeout(timers.get(k));
  const at = url(k), asked = Date.now();
  let ok = false;
  try {
    const res = await fetch(at, { signal: AbortSignal.timeout(20 * SECOND) });
    checkClock(res, asked);
    if (!res.ok) throw new Error(String(res.status));
    const body = await res.json();
    if (at === url(k)) useData.setState({ [k]: body } as Partial<Data>);
    ok = true;
  } catch { /* keep what we have */ }
  fails.set(k, ok ? 0 : (fails.get(k) ?? 0) + 1);
  useData.setState((s) => (ok ? { lastAnswer: Date.now(), silentSince: null } : { silentSince: s.silentSince ?? asked }));
  // A feed that has no data yet (fresh server) is worth asking for again soon
  const body = useData.getState()[k] as { data?: unknown } | null;
  const empty = ok && body && 'data' in body && body.data === null;
  const n = fails.get(k)!;
  plan(k, n ? Math.min(EVERY[k], 5 * SECOND * 2 ** Math.min(n, 5)) : empty ? Math.min(EVERY[k], 15 * SECOND) : EVERY[k]);
}
function plan(k: Key, wait: number) {
  due.set(k, Date.now() + wait);
  clearTimeout(timers.get(k));
  if (document.visibilityState !== 'hidden') timers.set(k, setTimeout(() => ask(k), wait));
}

/** The operator's country, from their callsign. Asked once per callsign, and again later if that failed. */
async function askHome(wait = 30 * SECOND) {
  const call = myCall();
  if (!call) return;
  try {
    const res = await fetch(`/api/v2/country?call=${encodeURIComponent(call)}`, { signal: AbortSignal.timeout(20 * SECOND) });
    if (!res.ok) throw new Error(String(res.status));
    const { dxcc } = await res.json();
    if (call === myCall()) useData.setState({ home: typeof dxcc === 'number' ? dxcc : null });
  } catch {
    setTimeout(() => { if (call === myCall()) void askHome(Math.min(60 * MINUTE, wait * 2)); }, wait);
  }
}
const myCall = (): string => useApp.getState().station?.call ?? '';

let started = false;
export function startData() {
  if (started) return;
  started = true;
  const keys = Object.keys(EVERY) as Key[];
  keys.forEach((k) => void ask(k));
  document.addEventListener('visibilitychange', () => {
    for (const k of keys) {
      clearTimeout(timers.get(k));
      if (document.visibilityState !== 'hidden') plan(k, Math.max(0, (due.get(k) ?? 0) - Date.now()));
    }
  });
  window.addEventListener('online', () => keys.forEach((k) => (fails.get(k) ? plan(k, 0) : undefined)));
  let place = where(), call = myCall();
  void askHome();
  useApp.subscribe(() => {
    if (myCall() !== call) { call = myCall(); useData.setState({ home: null }); void askHome(); }
    if (where() === place) return;
    place = where();
    useData.setState({ reception: null, weather: null });
    void ask('reception'); void ask('weather');
  });
}

export async function lookupCallsign(call: string): Promise<CallsignInfo | null> {
  try {
    const res = await fetch(`/api/callsign/${encodeURIComponent(call)}`, { signal: AbortSignal.timeout(15 * SECOND) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/** Is this good enough to call current? */
export const isFresh = (f: Pick<Feed<unknown>, 'at' | 'freshMs' | 'data'> | null | undefined, now = Date.now()): boolean =>
  !!f && f.data !== null && f.at !== null && now - f.at <= f.freshMs;
