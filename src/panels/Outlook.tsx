// Which days of the next four weeks are worth planning for: a calm field first,
// then plenty of flux.
//
// NOAA writes the 27-day outlook once a week. For the next three days there is a
// forecast in 3-hour steps that is renewed twice a day, so that one counts there.
import { useMemo, useRef } from 'react';
import type { OutlookDay, SpaceWeather } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { dayName, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Chart, nearest } from '../ui/Chart.tsx';
import { Body, Say, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './outlook.css';

export const about = 'NOAA\'s 27-day outlook of the sun\'s radio flux and the magnetic field, written once a week; for the next three days the newer 3-hour Kp forecast takes its place. The sun turns once in about 27 days, so the later part is mostly what the last turn brought: good for choosing a week, not an hour. Low Kp comes first in picking the best days, then high flux.';

export interface Day {
  /** midnight UTC, as NOAA counts its days */
  t: number;
  flux: number;
  /** the highest 3-hour value expected that day */
  kp: number;
  ap: number | null;
  /** a storm by NOAA's scale, G1 and up */
  storm: number;
  /** Kp comes from the newer 3-hour forecast */
  fresh: boolean;
}

/** The weekly outlook, with the days the 3-hour forecast covers taken from there. */
export function planDays(weekly: readonly OutlookDay[], next: SpaceWeather['kpNext'], now: number): Day[] {
  return weekly.filter((d) => d.day + DAY > now).map((d) => {
    const hours = next.filter((k) => k.t >= d.day && k.t < d.day + DAY && k.t + 3 * HOUR > now);
    const top = Math.max(0, ...hours.map((k) => k.kp)), storm = Math.max(0, ...hours.map((k) => k.g));
    // The forecast breaks off within its last day: the outlook stands there, unless those few hours are already worse
    const fresh = hours.some((k) => k.t + 3 * HOUR >= d.day + DAY), kp = fresh ? top : Math.max(d.kp, top);
    return { t: d.day, flux: d.sfi, kp, ap: fresh ? null : d.ap, storm: fresh ? storm : Math.max(storm, kp >= 5 ? Math.min(5, Math.round(kp) - 4) : 0), fresh };
  });
}

export interface Run { from: number; to: number; days: number; flux: number; kp: number }

/**
 * The days to plan for: at least two in a row, as calm as they come, and among
 * those the ones with the most flux. Below Kp 2 nobody hears a difference.
 */
export function bestRun(days: readonly Day[]): Run | null {
  for (let kp = 2; kp <= 9; kp++) {
    const calm: Day[][] = [];
    for (const d of days) {
      if (Math.round(d.kp) > kp) continue;
      const last = calm[calm.length - 1];
      if (last && d.t - last[last.length - 1].t === DAY) last.push(d); else calm.push([d]);
    }
    const runs = calm.filter((s) => s.length >= 2).map((s): Run => {
      // The two best days next to each other, and their neighbours as long as the flux holds
      let a = 0;
      for (let i = 1; i + 1 < s.length; i++) if (s[i].flux + s[i + 1].flux > s[a].flux + s[a + 1].flux) a = i;
      const enough = 0.93 * (s[a].flux + s[a + 1].flux) / 2;
      let b = a + 1;
      while (a > 0 && s[a - 1].flux >= enough) a--;
      while (b + 1 < s.length && s[b + 1].flux >= enough) b++;
      const part = s.slice(a, b + 1);
      return { from: part[0].t, to: part[part.length - 1].t, days: part.length, flux: part.reduce((n, d) => n + d.flux, 0) / part.length, kp };
    });
    // Another day is worth a little flux
    const worth = (r: Run) => r.flux + 2 * Math.min(5, r.days - 2);
    if (runs.length) return runs.reduce((x, y) => (worth(y) > worth(x) ? y : x));
  }
  return null;
}

const MONTHS: Record<string, string> = {
  Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June',
  Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December',
};
const list = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`);
/** The date a UTC day has for the reader, taken in the middle of it. */
const dateOf = (t: number, mode: TimeMode) => { const [, d, m] = dayName(t + DAY / 2, mode, 0).split(' '); return { d, month: MONTHS[m] ?? m }; };

/** "3 to 6 January", "30 December to 2 January", "today to 26 December". */
export function dates(from: number, to: number, mode: TimeMode, now: number): string {
  const near = (t: number) => { const n = dayName(t + DAY / 2, mode, now); return n.includes(' ') ? null : n; };
  const a = dateOf(from, mode), b = dateOf(to, mode), end = near(to) ?? `${b.d} ${b.month}`;
  if (from === to) return end;
  return `${near(from) ?? (a.month === b.month ? a.d : `${a.d} ${a.month}`)} ${to - from > DAY ? 'to' : 'and'} ${end}`;
}

/** "24, 26 and 31 December, 10 and 11 January" */
function roughDays(days: readonly Day[], mode: TimeMode): string {
  const months = new Map<string, string[]>(), bad = days.filter((d) => d.kp >= 4);
  for (let i = 0; i < bad.length; i++) {
    let j = i;
    while (j + 1 < bad.length && bad[j + 1].t - bad[j].t === DAY && dateOf(bad[j + 1].t, mode).month === dateOf(bad[i].t, mode).month) j++;
    const { d, month } = dateOf(bad[i].t, mode), long = j - i >= 2;
    months.set(month, [...(months.get(month) ?? []), long ? `${d} to ${dateOf(bad[j].t, mode).d}` : d]);
    if (long) i = j;
  }
  return [...months].map(([m, d]) => `${list(d)} ${m}`).join(', ');
}

const CALM = ['', '', 'quiet', 'fairly quiet', 'unsettled'];
const calmWord = (kp: number) => CALM[Math.max(2, kp)] ?? 'stormy';
const near5 = (v: number) => Math.round(v / 5) * 5;
const kpText = (kp: number) => kp.toFixed(1).replace('.0', '');
const toneOf = (d: Day) => (d.storm || d.kp >= 5 ? 'bad' : d.kp >= 4 ? 'watch' : 'good');
const isWeekend = (t: number) => { const d = new Date(t).getUTCDay(); return d === 0 || d === 6; };

/** The weekend with the calmest field, then the most flux: that is when most people have time. */
function bestWeekend(days: readonly Day[]): Run | null {
  const pairs = days.flatMap((d, i) => (new Date(d.t).getUTCDay() === 6 && days[i + 1]?.t === d.t + DAY ? [[d, days[i + 1]]] : []))
    .map(([a, b]): Run => ({ from: a.t, to: b.t, days: 2, flux: (a.flux + b.flux) / 2, kp: Math.max(2, Math.round(Math.max(a.kp, b.kp))) }));
  return pairs.sort((x, y) => x.kp - y.kp || y.flux - x.flux)[0] ?? null;
}

export function Outlook({ big }: PanelProps) {
  const feed = useData((s) => s.now?.outlook), next = useData((s) => s.now?.space.data?.kpNext ?? null), now = useNow(10 * 60_000);
  const { timeMode } = useSettings(), box = useRef<HTMLDivElement>(null), { h } = useSize(box), room = h / rem();
  const days = useMemo(() => planDays(feed?.data ?? [], next ?? [], now), [feed, next, now]);
  const best = useMemo(() => bestRun(days), [days]), weekend = useMemo(() => bestWeekend(days), [days]);
  const rough = roughDays(days, timeMode);

  return (
    <Body feeds={[feed]} className="outlook" note="forecast" empty={!!feed?.data && days.length < 2 && 'The outlook has run out. NOAA writes a new one every Monday.'}>
      <div ref={box} className="outlook-in">
        <p className="outlook-best">
          {best && best.days >= days.length * 0.8
            ? <>No day stands out: <b>{calmWord(best.kp)}</b> throughout, flux near {near5(best.flux)}</>
            : best ? <>Best: <b>{dates(best.from, best.to, timeMode, now)}</b>, {calmWord(best.kp)} with flux near {near5(best.flux)}</>
              : 'No two quiet days in a row.'}
        </p>
        {(big || room > 9.5) && (
          <Say parts={[weekend ? `Best weekend: ${dates(weekend.from, weekend.to, timeMode, now)}, ${calmWord(weekend.kp)}.` : '', rough ? `Kp 4 or more on ${rough}.` : 'No day with Kp 4 or more.'].filter(Boolean)} />
        )}
        <Plot days={days} best={best} now={now} tall={big || room > 9.5} />
      </div>
      {big && <Table days={days} best={best} now={now} />}
    </Body>
  );
}

/** Kp above, flux below, on the same days. Every day is a column around its midnight, where the chart puts the date. */
function Plot({ days, best, now, tall }: { days: Day[]; best: Run | null; now: number; tall: boolean }) {
  const { timeMode } = useSettings(), first = days[0].t, from = first - DAY / 2, to = days[days.length - 1].t + DAY / 2;
  const left = (t: number) => `${((t - DAY / 2 - from) / (to - from)) * 100}%`, wide = (n: number) => `${((n * DAY) / (to - from)) * 100}%`;
  const flux = useMemo(() => days.map((d) => [d.t, d.flux] as const), [days]);
  const top = days.reduce((a, d) => (d.flux > a.flux ? d : a)), least = Math.min(...days.map((d) => d.flux));
  const lo = Math.floor((least - 5) / 10) * 10, hi = Math.max(lo + 50, Math.ceil((top.flux + 8) / 10) * 10);
  const kpTop = Math.max(6, ...days.map((d) => d.kp + 0.7));
  const say = (d: Day) => [
    `${dayName(d.t + DAY / 2, timeMode, 0)}${dayName(d.t + DAY / 2, timeMode, now).includes(' ') ? '' : `, ${dayName(d.t + DAY / 2, timeMode, now)}`}`,
    `Flux ${d.flux}`, `Kp up to ${kpText(d.kp)}${d.storm ? `, a G${d.storm} storm` : ''}`, d.fresh ? 'Kp from the 3-day forecast' : '',
  ].filter(Boolean).join('\n');
  return (
    <div className="outlook-plot" data-tall={tall || undefined}>
      <div className="outlook-back" aria-hidden>
        {days.filter((d) => isWeekend(d.t)).map((d) => <i key={d.t} style={{ left: left(d.t), width: wide(1) }} />)}
        {best && best.days < days.length * 0.8 && <b style={{ left: left(best.from), width: wide(best.days) }} />}
      </div>
      <span className="outlook-name" data-tip="How disturbed the magnetic field is, 0 to 9. From 5 it is a storm.">Kp</span>
      <div className="outlook-kp" role="img" aria-label={`Highest Kp per day: ${days.map((d) => kpText(d.kp)).join(', ')}`}>
        {days.map((d) => (
          <span key={d.t} data-tone={toneOf(d)} data-tip={say(d)} style={{ left: left(d.t), width: wide(1) }}>
            {d.kp >= 4 && <em>{Math.round(d.kp)}</em>}<i style={{ height: `${(d.kp / kpTop) * 100}%` }} />
          </span>
        ))}
      </div>
      <span className="outlook-name" data-tip="10.7 cm radio flux of the sun. Above about 120 the higher bands wake up.">Flux</span>
      <Chart label={`Solar flux forecast, from ${days[0].flux} now to at most ${top.flux}`} from={from} to={to} lo={lo} hi={hi} axis="days"
        series={[{ pts: flux, color: '--gold' }]} levels={[100, 150, 200].filter((v) => v > lo + 5 && v < hi - 5).map((v) => ({ v, label: String(v) }))}
        marks={[{ t: top.t, v: top.flux, label: String(top.flux) }]} tip={(t) => { const d = nearest(days, t, DAY); return d && say(d); }} />
    </div>
  );
}

function Table({ days, best, now }: { days: Day[]; best: Run | null; now: number }) {
  const { timeMode } = useSettings(), third = Math.ceil(days.length / 3);
  return (
    <div className="columns outlook-tables">
      {[0, 1, 2].map((n) => (
        <table key={n} className="table">
          <thead><tr><th>Day</th><th>Flux</th><th>Kp</th><th>A</th></tr></thead>
          <tbody>
            {days.slice(n * third, (n + 1) * third).map((d) => (
              <tr key={d.t} data-best={(best && d.t >= best.from && d.t <= best.to) || undefined} data-weekend={isWeekend(d.t) || undefined}>
                <th>{dayName(d.t + DAY / 2, timeMode, now)}</th><td>{d.flux}</td><td data-tone={toneOf(d)}>{kpText(d.kp)}</td><td>{d.ap ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}
