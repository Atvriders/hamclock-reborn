import { useMemo } from 'react';
import type { BandId, Dxpedition, LatLon, Openness, Spot } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { TABLE_BANDS, useForecast, useTable } from '../data/derive.ts';
import { band as bandInfo, BANDS, HF_BANDS } from '../lib/bands.ts';
import { ago, dayName, distance, heading, mhz, time, type TimeMode } from '../lib/format.ts';
import { bearingDeg, distanceKm } from '../lib/geo.ts';
import { shortPlace } from '../lib/places.ts';
import { bandStates, bestMhz, openness, type Forecast, type PathForecast } from '../lib/prop.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { Reach } from '../ui/marks.tsx';
import { watched } from '../lib/brief/dx.ts';
import './dxpeditions.css';

export const about = 'Announced operations from the NG3K calendar (ADXO), with the rank on Club Log\'s most-wanted list. Bands and times are the KC2G forecast for the path from your station, on the bands they announced and you can use. Nobody has confirmed them; a frequency with an age is a real spot from the last hour.';

const RARE = 100;
const HALF = HOUR / 2, QUARTER = HOUR / 4;

// ── The best band and time ──────────────────────────────────────────────────

/** Bands named in an announcement such as "40 20 17 15 12 10m" or "160-6m"; null when it doesn't say. */
function bandsIn(notes: string): BandId[] | null {
  const found = new Set<BandId>(), add = (...m: number[]) => BANDS.forEach((b) => b.metres >= Math.min(...m) && b.metres <= Math.max(...m) && (b.id !== '60m' || m.length === 1) && found.add(b.id));
  for (const [, a, b] of notes.matchAll(/\b(\d{1,3})\s?[-–]\s?(\d{1,3})\s?m\b/gi)) add(Number(a), Number(b));
  for (const [, list] of notes.matchAll(/\b((?:\d{1,3}[\s,/]+)*\d{1,3})\s?mm?\b/gi)) for (const m of list.split(/\D+/)) add(Number(m));
  if (/\bHF\b/.test(notes)) add(10, 160);
  return found.size ? [...found] : null;
}

interface Window { band: BandId; start: number; end: number; sure: boolean; /** open already, or until the forecast ends */ on: boolean; on24: boolean; worth: number }
interface Plan { windows: Window[]; first: Window | null; then: Window | null }

/** When equally open, a higher band is quieter and gets more out of a small antenna. 60 m is a last resort. */
const LIKE: Partial<Record<BandId, number>> = { '160m': 0.4, '80m': 0.6, '60m': 0.4, '40m': 0.8, '30m': 0.88, '20m': 0.95 };
const SHORTEST = 45 * 60_000;

/** One path over the next 24 hours, looked at every half hour. The forecast is the costly part, so places are kept. */
class Outlook {
  readonly times: number[];
  readonly paths: PathForecast[];
  private readonly at: (t: number) => PathForecast;
  constructor(f: Forecast, here: LatLon, to: LatLon, readonly from: number) {
    const first = Math.floor(from / HALF) * HALF, last = Math.min(first + DAY, f.to + HALF);
    this.times = []; for (let t = first; t < last; t += HALF) this.times.push(t);
    this.at = (t) => f.path(here, to, t);
    this.paths = this.times.map(this.at);
  }

  plan(bands: BandId[]): Plan {
    const { times, paths, from } = this, all: Window[] = [], end = times.length;
    for (const id of bands) {
      const f = bandInfo(id).khz / 1000, state = paths.map((p) => openness(id, p));
      for (const want of ['open', 'maybe'] as const) for (let i = 0; i < end; i++) {
        const ok = (k: number) => state[k] === want || (want === 'maybe' && state[k] === 'open');
        if (!ok(i)) continue;
        let j = i, fit = 0;
        // A single half hour of "maybe" inside an opening is a flicker, not the end of it
        for (; j < end && (ok(j) || (ok(j + 1) && state[j] === 'maybe')); j++) fit += Math.exp(-((Math.log(f / bestMhz(paths[j])) / 0.35) ** 2)) / 2;
        // Between two samples lies one more quarter hour, the finest step the planner shows
        const edge = (t: number) => (want === 'open' ? openness(id, this.at(t)) === 'open' : openness(id, this.at(t)) !== 'closed');
        const start = i && edge(times[i] - QUARTER) ? times[i] - QUARTER : times[i], stop = j < end && !edge(times[j] - QUARTER) ? times[j] - QUARTER : times[j - 1] + HALF;
        const w = { band: id, start, end: stop, sure: want === 'open', on: start <= from, on24: j >= end, worth: (LIKE[id] ?? 1) * (1 - Math.exp(-fit / 2)) * (want === 'open' ? 1 : 0.3) };
        if (stop - Math.max(start, from) >= SHORTEST) all.push(w);
        i = j;
      }
    }
    const best = [...all].sort((a, b) => b.worth - a.worth), later = best.find((w) => !w.on) ?? null, now = best.find((w) => w.on && w.sure && w.worth > 0.4) ?? null;
    // What works now comes first; what is clearly better later on is worth a word as well
    if (now) return { windows: all, first: now, then: later && later.worth > now.worth * 1.15 && later.band !== now.band ? later : null };
    return { windows: all, first: best[0] ?? null, then: null };
  }

  states(): Record<string, Openness>[] { return this.paths.map(bandStates); }
}

const range = (w: Window, mode: TimeMode) => (w.on && w.on24 ? 'at any hour' : w.on ? `until ${time(w.end, mode)}` : w.on24 ? `from ${time(w.start, mode)}` : `${time(w.start, mode).replace('Z', '')} to ${time(w.end, mode)}`);
const say = (w: Window, mode: TimeMode) => `${bandInfo(w.band).label}${w.on || w.on24 ? '' : ','} ${range(w, mode)}`;

// ── The list ────────────────────────────────────────────────────────────────

const plain = (call: string) => call.toUpperCase().replace(/\/(P|M|QRP)$/, '');
/** Announced as days, so read as days, whatever clock the operator uses. */
const day = (t: number) => dayName(t, 'utc', 0).replace(/^\w+ /, '');
function dates(d: Dxpedition, now: number): string {
  const days = Math.floor(d.start / DAY) - Math.floor(now / DAY), left = dayName(d.end, 'utc', now);
  if (days > 0) return days === 1 ? 'tomorrow' : days < 14 ? `in ${days} days` : `from ${day(d.start)}`;
  if (left === 'today') return 'last day';
  return d.end - now > 200 * DAY ? `until ${day(d.end).replace(/^\d+ /, '')} ${new Date(d.end).getUTCFullYear()}` : `until ${left === 'tomorrow' ? left : day(d.end)}`;
}

interface Item { d: Dxpedition; to: LatLon | null; on: boolean; gold: boolean; spot: Spot | null }

export function Dxpeditions({ big }: PanelProps) {
  const feed = useData((s) => s.now?.dxpeditions), spots = useData((s) => s.spots?.spots.data ?? null), here = useStation(), forecast = useForecast();
  const { bands, units, timeMode, watch } = useSettings(), { rows, live, t } = useTable(), now = useNow(60_000), from = Math.floor(useNow(5 * 60_000) / QUARTER) * QUARTER;
  const aim = useApp((s) => s.aim);

  const list = useMemo(() => {
    const can = (b: BandId | null) => !bands.length || (b !== null && bands.includes(b));
    return (feed?.data ?? []).filter((d) => d.end > now).map((d): Item => {
      // The same people may use a second call from there; it is in the notes
      const seen = (spots ?? []).filter((s) => can(s.band) && (plain(s.call) === plain(d.call) || (s.dxcc !== null && s.dxcc === d.dxcc && d.notes.toUpperCase().split(/[^A-Z0-9/]+/).includes(plain(s.call)))));
      return {
        d, to: d.lat !== null && d.lon !== null ? { lat: d.lat, lon: d.lon } : null, on: d.start <= now,
        gold: (d.rank !== null && d.rank <= RARE) || watched(watch, d.call, d.entity) !== null, spot: seen.sort((a, b) => b.t - a.t)[0] ?? null,
      };
    }).sort((a, b) => Number(b.on) - Number(a.on) || (a.on ? Number(b.gold) - Number(a.gold) || Number(!!b.spot) - Number(!!a.spot) || (a.d.rank ?? 999) - (b.d.rank ?? 999) : a.d.start - b.d.start));
  }, [feed, spots, bands, watch, now]);

  // Worked out for the rows that are looked at, once per place and forecast
  const outlook = useMemo(() => {
    const kept = new Map<string, Outlook>();
    return (to: LatLon) => {
      const key = `${to.lat},${to.lon}`;
      let o = kept.get(key);
      if (!o && forecast) kept.set(key, o = new Outlook(forecast, here, to, from));
      return o ?? null;
    };
  }, [forecast, here, from]);
  const usable = (d: Dxpedition): BandId[] => {
    const said = bandsIn(d.notes), mine = HF_BANDS.map((b) => b.id).filter((id) => !bands.length || bands.includes(id)), both = said ? mine.filter((id) => said.includes(id)) : mine;
    return both;
  };
  const level = (d: Dxpedition, to: LatLon, id: BandId): number => {
    if (!forecast || !bandInfo(id).f2) return 0;
    const s = openness(id, forecast.path(here, to, t)), cell = live && d.region ? rows.find((r) => r.region === d.region)?.cells[TABLE_BANDS.indexOf(id)] : undefined;
    return s === 'closed' ? 0 : cell && cell.level >= 3 ? cell.level : s === 'open' ? 2 : 1;
  };

  const active = list.filter((x) => x.on).length;
  const row = ({ d, to, on, gold, spot }: Item) => {
    const plan = to ? outlook(to)?.plan(usable(d)) ?? null : null, first = plan?.first ?? null, shown = live ? spot : null;
    const lit = !to || !on ? 0 : shown ? (shown.band ? level(d, to, shown.band) : 0) : first ? level(d, to, first.band) : 0;
    const line = shown ? <>On {mhz(shown.khz)}{shown.mode && !shown.modeGuessed ? ` ${shown.mode}` : ''}{plain(shown.call) !== plain(d.call) && ` as ${shown.call}`}, {ago(now - shown.t) === 'now' ? 'just now' : `${ago(now - shown.t)} ago`}</>
      : !to ? 'Place not announced' : !plan ? d.notes : first ? <>{!first.sure && 'Perhaps '}{say(first, timeMode)}{plan.then && <i>, {bandInfo(plan.then.band).label} from {time(plan.then.start, timeMode)}</i>}</> : 'No opening from here in the next 24 hours';
    return (
      <button type="button" className="dxpeditions-row" data-gold={gold || undefined} data-later={!on || undefined} onClick={() => to && aim({ ...to, name: d.call, call: d.call, region: d.region })}
        data-tip={[`${d.call}, ${d.entity}`, d.rank && `No. ${d.rank} on Club Log's most-wanted list`, to && `${distance(distanceKm(here, to), units)} at ${heading(bearingDeg(here, to))}`,
          plan?.windows.some((w) => w.sure) && `Open by forecast: ${plan.windows.filter((w) => w.sure).map((w) => say(w, timeMode)).join('; ')}`, d.notes].filter(Boolean).join('\n')}>
        <span className="dxpeditions-who"><b>{d.call}</b><span>{shortPlace(d.entity)}</span></span>
        {d.rank && <span className="dxpeditions-rank">no. {d.rank}</span>}
        <span className="dxpeditions-till">{dates(d, now)}</span>
        <span className="dxpeditions-when"><Reach level={lit} /><span>{line}</span></span>
        <span className="dxpeditions-dir">{to && heading(bearingDeg(here, to))}</span>
      </button>
    );
  };

  return (
    <Body feeds={[feed]} empty={!!feed?.data && !list.length && 'No DXpeditions announced for the next four weeks.'} note={active ? `${active} on the air` : 'none on the air'}>
      <Rows big={big} items={list} height={2.3} max={1.3} id={(x) => x.d.id} className="dxpeditions" render={row} />
    </Body>
  );
}
