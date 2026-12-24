// Keeps the operator's own log up to date, but only while somebody looks at it.
//
// The log is QRZ's, and every question costs QRZ something: the chosen time is
// read once, then only what came in since is asked for. Once an hour it is read
// again as a whole, because contacts can be corrected and deleted there.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { Contact, LatLon, LogBook, LogPage } from './types.ts';
import { trueNow } from './api.ts';
import { useApp, type Settings, type Target } from './store.ts';
import { date, distance, heading, mhz, time } from '../lib/format.ts';
import { bearingDeg, distanceKm, regionOf } from '../lib/geo.ts';
import { bandName, join, stretches } from '../lib/log.ts';

interface Log {
  /** newest first */
  contacts: Contact[];
  /** when QRZ last answered; null = never */
  at: number | null;
  /** the first reading is still going on */
  loading: boolean;
  /** why there is nothing new, in a sentence */
  error: string | null;
  /** QRZ turned the key away: no more questions until there is another */
  refused: boolean;
  /** a very large log is read only back to this day, "2024-12-25" */
  since: string | null;
  /** contacts that came in while somebody was looking */
  fresh: string[];
  book: LogBook | null;
}
const EMPTY: Log = { contacts: [], at: null, loading: false, error: null, refused: false, since: null, fresh: [], book: null };
export const useLog = create<Log>(() => EMPTY);

const SECOND = 1000, MINUTE = 60 * SECOND;
const EVERY = 2 * MINUTE, WHOLE = 60 * MINUTE;
/** With this many contacts on the screen it is not worth reading another year. */
const ENOUGH = 5000;

export class Refusal extends Error {
  readonly status: number;
  /** how long the server wants to be left alone, ms */
  readonly wait: number;
  constructor(message: string, status: number, wait = 0) { super(message); this.status = status; this.wait = wait; }
}

async function ask<T>(path: 'log' | 'logbook', body: object, stop?: AbortSignal): Promise<T> {
  const off = new AbortController(), late = setTimeout(() => off.abort(), 40 * SECOND), end = () => off.abort();
  stop?.addEventListener('abort', end);
  try {
    const res = await fetch(`/api/v2/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: off.signal });
    const answer = await res.json().catch(() => null);
    if (!res.ok || !answer) throw new Refusal(typeof answer?.error === 'string' ? answer.error : 'The server didn’t answer.', res.status, (Number(res.headers.get('retry-after')) || 0) * SECOND);
    return answer as T;
  } catch (err) {
    throw err instanceof Refusal ? err : new Refusal('The server didn’t answer.', 0);
  } finally { clearTimeout(late); stop?.removeEventListener('abort', end); }
}

/** Tries a key. What comes back is what QRZ says about that logbook. */
export const askBook = (key: string): Promise<LogBook> => ask<LogBook>('logbook', { key });

/** Whose log is on the screen, QRZ's highest number in it, and when it was last read as a whole (0 = not yet, or not to the end). */
const START = { of: '', highest: 0, whole: 0, due: 0, fails: 0 };
let state = { ...START };

export function forgetLog() { state = { ...START }; useLog.setState(EMPTY); }

const highest = (n: number | null) => { state.highest = Math.max(state.highest, n ?? 0); };

/** Every contact of the chosen time. The first time they appear as they come; later the old list stays until the new one is complete. */
async function readAll(key: string, days: number, stop: AbortSignal) {
  const first = !state.whole, spans = stretches(trueNow(), days), all: Contact[] = [];
  let read = 0;
  while (read < spans.length && all.length < ENOUGH) {
    const span = spans[read++];
    for (let after = 0; ;) {
      const page = await ask<LogPage>('log', { key, ...span, after }, stop);
      if (stop.aborted) return;
      highest(page.last); all.push(...page.contacts);
      if (first) useLog.setState((s) => ({ contacts: join(s.contacts, page.contacts), at: trueNow() }));
      if (!page.more || page.last === null) break;
      after = page.last + 1;
    }
  }
  state.whole = trueNow();
  const whole = join([], all), since = read < spans.length ? spans[read - 1].from : null;
  // The same contacts as before stay the same list, so that nothing is drawn again
  useLog.setState((s) => ({ contacts: whole.length === s.contacts.length && join(s.contacts, whole) === s.contacts ? s.contacts : whole, at: trueNow(), since }));
  askBook(key).then((book) => { if (!stop.aborted) useLog.setState({ book }); }, () => { /* only a line in the large view */ });
}

/** What QRZ got since the last question. It is asked for from the newest known contact on, which is therefore always in the answer. */
async function readNew(key: string, days: number, stop: AbortSignal) {
  const spans = stretches(trueNow(), days), span = { from: spans[spans.length - 1].from, to: spans[0].to };
  for (let after = state.highest; ;) {
    const page = await ask<LogPage>('log', { key, ...span, after }, stop);
    if (stop.aborted) return;
    highest(page.last);
    useLog.setState((s) => {
      const known = new Set(s.contacts.map((c) => c.id)), fresh = page.contacts.filter((c) => !known.has(c.id)).map((c) => c.id);
      return { contacts: join(s.contacts, page.contacts), at: trueNow(), ...(fresh.length && { fresh }) };
    });
    if (!page.more || page.last === null) return;
    after = page.last + 1;
  }
}

async function round(key: string, days: number, stop: AbortSignal) {
  const whole = !state.highest || trueNow() - state.whole > WHOLE;
  if (!state.whole) useLog.setState({ loading: true });
  try {
    await (whole ? readAll : readNew)(key, days, stop);
    if (stop.aborted) return;
    // An empty log has no newest contact to go on from, so asking means reading all of it again
    state.fails = 0; state.due = Date.now() + (state.highest ? EVERY : 5 * EVERY);
    useLog.setState({ error: null, refused: false });
  } catch (err) {
    if (stop.aborted) return;
    const no = err as Refusal, refused = no.status === 401 || no.status === 403;
    state.fails += 1;
    state.due = Date.now() + Math.max(Math.min(no.wait, WHOLE), Math.min(15 * MINUTE, 30 * SECOND * 2 ** state.fails));
    useLog.setState({ error: no.message, refused });
  } finally { if (!stop.aborted) useLog.setState({ loading: false }); }
}

/** Follows the log until the returned function is called. */
function follow(key: string, days: number): () => void {
  const off = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (state.of !== `${key}/${days}`) { forgetLog(); state.of = `${key}/${days}`; }
  let busy = false;
  const next = () => {
    clearTimeout(timer);
    if (off.signal.aborted || busy || document.hidden) return;
    timer = setTimeout(() => { busy = true; void round(key, days, off.signal).then(() => { busy = false; next(); }); }, Math.max(0, state.due - Date.now()));
  };
  document.addEventListener('visibilitychange', next);
  next();
  return () => { off.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', next); useLog.setState({ loading: false, fresh: [] }); };
}

/** The one place that asks: while the log is `on` the screen, and as long as QRZ takes the key. */
export function useLogFeed(on: boolean) {
  const key = useApp((s) => s.qrzKey), days = useApp((s) => s.settings.logDays), refused = useLog((s) => s.refused);
  useEffect(() => (on && key && !refused ? follow(key, days) : undefined), [on, key, days, refused]);
}

/** The contacts the map and the list show: all, or those on the band chosen on the map. */
export function useShownLog(): Contact[] {
  const all = useLog((s) => s.contacts), band = useApp((s) => s.logBand);
  return useMemo(() => (band ? all.filter((c) => c.band === band) : all), [all, band]);
}

/** What to aim the screen at when a contact is chosen; null when nobody knows where it was. */
export const aimAt = (c: Contact): Target | null =>
  (c.lat === null || c.lon === null ? null : { lat: c.lat, lon: c.lon, name: c.call, call: c.call, region: regionOf(c.lat, c.lon), contact: c.id });

/** Everything the log says about a contact, for the tooltip. */
export function describeContact(c: Contact, here: LatLon, s: Pick<Settings, 'units' | 'timeMode'>, now: number): string {
  const to = c.lat !== null && c.lon !== null ? { lat: c.lat, lon: c.lon } : null;
  return [
    [c.call, c.name, c.qth].filter(Boolean).join(', '),
    [c.entity, [bandName(c.band), c.mode].filter(Boolean).join(' '), c.khz ? `${mhz(c.khz)} MHz` : null].filter(Boolean).join(', '),
    `${date(c.t, s.timeMode, now)}, ${time(c.t, s.timeMode)}`,
    [c.sent && `sent ${c.sent}`, c.rcvd && `received ${c.rcvd}`].filter(Boolean).join(', '),
    to && `${c.exact ? '' : 'about '}${distance(distanceKm(here, to), s.units)} at ${heading(bearingDeg(here, to))}`,
    c.confirmed && 'Confirmed',
  ].filter(Boolean).join('\n');
}
