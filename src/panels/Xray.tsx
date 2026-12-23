// Is there, or was there, a radio blackout? The last day of the sun's X-rays, and
// what they did to HF.
import { useMemo, useRef } from 'react';
import type { SpaceWeather } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { dayName, span, time, when, xrayClass, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR, sunElevation } from '../lib/sun.ts';
import { Chart } from '../ui/Chart.tsx';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './xray.css';

export const about = 'X-rays from the sun, measured by NOAA\'s GOES satellites, every five minutes at their strongest. Each line is ten times the one below it. A flare of class M or X makes the lower ionosphere swallow HF on the sunlit side of the Earth within minutes, the low bands first and longest; paths in the dark go on. The chances are NOAA\'s forecast for each UTC day.';

const MIN = 60_000, C = 1e-6, M = 1e-5, X = 1e-4;
const UNIT: Record<string, number> = { A: 1e-8, B: 1e-7, C, M, X };
/** "M2.4" in W/m². */
const fluxOf = (cls: string): number => (UNIT[cls[0]] ?? 1e-8) * (Number(cls.slice(1)) || 1);

type Tone = 'good' | 'watch' | 'bad';
/** A reading older than this says nothing about now. */
const CURRENT = 30 * MIN;

export interface Verdict { cls: string | null; tone: Tone | undefined; head: string; more: string }

/** NOAA's words for its R scale, which goes by the same X-rays. */
const size = (flux: number): string =>
  (flux >= 2e-3 ? 'Extreme' : flux >= 1e-3 ? 'Severe' : flux >= X ? 'Strong' : flux >= 5e-5 ? 'Moderate' : 'Minor');

/** What an old hand would say after looking at the curve: first now, then the day. `lit`: was the sun up here then? */
export function verdict(s: SpaceWeather, now: number, lit: (t: number) => boolean, mode: TimeMode): Verdict {
  const live = s.xray && now - s.xray.at <= CURRENT ? s.xray : null, cls = live && xrayClass(live.flux);
  const tone: Tone | undefined = live ? (live.flux >= X ? 'bad' : live.flux >= M ? 'watch' : 'good') : undefined;
  const strong = s.flares.filter((f) => fluxOf(f.cls) >= M * 0.995), fresh = strong.find((f) => now - f.max <= HOUR);
  const side = lit(now) ? 'You are on the sunlit side' : 'You are on the night side: paths in the dark are fine';
  if (live && live.flux >= M) {
    const worst = Math.max(live.flux, fresh ? fluxOf(fresh.cls) : 0);
    return { cls, tone, head: `${size(worst)} blackout in daylight now`, more: `${side}. It clears in ${worst >= X ? 'an hour or two' : 'an hour or less'}, the higher bands first.` };
  }
  if (fresh) return { cls, tone, head: `${size(fluxOf(fresh.cls))} blackout at ${time(fresh.max, mode)}, easing`, more: `${side}. The higher bands recover first.` };
  if (strong.length) {
    const top = strong.reduce((a, b) => (fluxOf(b.cls) > fluxOf(a.cls) ? b : a)), many = strong.length > 1;
    return {
      cls, tone, head: many ? `${strong.length} blackouts since yesterday, over now` : `${size(fluxOf(top.cls))} blackout at ${time(top.max, mode)}, over now`,
      more: `${many ? `The strongest was ${top.cls} at ${time(top.max, mode)}` : `It was an ${top.cls} flare`}, ${lit(top.max) ? 'with the sun up here' : 'in the dark here'}.`,
    };
  }
  if (!live && !s.xrayPast.length) return { cls, tone, head: 'No X-ray readings right now', more: 'NOAA\'s satellite sends nothing at the moment.' };
  return { cls, tone, head: 'No blackout in the last 24 hours', more: live && live.flux >= C ? 'C flares hardly show on HF.' : 'Too weak to disturb HF.' };
}

/** What gets a name on the curve: flares of M and up, the big ones first and none on top of another, or else the day's highest point. */
export function named(s: SpaceWeather, apart: number): { t: number; v: number; label: string }[] {
  const strong = s.flares.filter((f) => fluxOf(f.cls) >= M * 0.995).sort((a, b) => fluxOf(b.cls) - fluxOf(a.cls)), out: { t: number; v: number; label: string }[] = [];
  for (const f of strong) if (out.every((o) => Math.abs(o.t - f.max) >= apart)) out.push({ t: f.max, v: fluxOf(f.cls), label: f.cls });
  if (out.length || !s.xrayPast.length) return out;
  const [t, v] = s.xrayPast.reduce((a, b) => (b[1] > a[1] ? b : a));
  return [{ t, v, label: xrayClass(v) }];
}

export function Xray({ big }: PanelProps) {
  const feed = useData((s) => s.now?.space), s = feed?.data ?? null, now = useNow(MIN), here = useStation();
  const { timeMode } = useSettings(), box = useRef<HTMLDivElement>(null), { w, h } = useSize(box), em = rem(), room = h / em;
  const say = useMemo(() => s && verdict(s, now, (t) => sunElevation(t, here.lat, here.lon) > -5, timeMode), [s, now, here, timeMode]);
  if (!s || !say) return <Body feeds={[feed]}>{null}</Body>;

  // Low panels have the words beside the curve, so that the scale stays readable
  const tall = big || room > 9, m = s.chance.m[0], x = s.chance.x[0], past = s.xrayPast;
  const top = Math.max(0, ...past.map((p) => p[1])), least = Math.min(1, ...past.map((p) => p[1]));
  const at = (t: number) => {
    let best: readonly [number, number] | null = null;
    for (const p of past) if (Math.abs(p[0] - t) <= 10 * MIN && (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t))) best = p;
    const f = s.flares.find((k) => t >= k.begin && t <= (k.end ?? k.max + 20 * MIN));
    return best && [`${when(best[0], timeMode, now)}: ${xrayClass(best[1])}`, f && `${f.cls} flare, strongest at ${time(f.max, timeMode)}`].filter(Boolean).join('\n');
  };
  return (
    <Body feeds={[feed]} className="xray" note={!tall && m !== undefined && x !== undefined ? `today: M flare ${m}%, X ${x}%` : null}>
      <div ref={box} className="xray-in" data-tall={tall || undefined}>
        <div className="xray-head" data-tone={say.tone} data-tip={tall ? undefined : say.more}>
          <b>{say.cls ?? '–'}</b>
          <p><strong>{say.head}</strong>{(tall || room > 6.4) && <span>{say.more}</span>}</p>
        </div>
        <Chart label={`X-rays of the last 24 hours. ${say.head}. ${say.more}`} from={now - DAY} to={now} lo={least < 5e-8 ? 1e-8 : 1e-7} hi={Math.max(1e-3, top * 3)} log axis="hours"
          series={[{ pts: past, color: '--gold', area: true }]}
          levels={[{ v: C, label: tall ? 'C: hardly noticed' : 'C' }, { v: M, label: tall ? 'M: daylight paths fade' : 'M', color: '--gold' }, { v: X, label: tall ? 'X: blackout in daylight' : 'X', color: '--coral' }]}
          marks={named(s, (3 * em * DAY) / Math.max(w, 1))} tip={at} />
        {tall && s.chance.m.length > 0 && <Chances s={s} now={now} />}
      </div>
      {big && <More s={s} now={now} />}
    </Body>
  );
}

/** Today and the next two days, UTC. */
function Chances({ s, now }: { s: SpaceWeather; now: number }) {
  const { timeMode } = useSettings(), today = now - (now % DAY) + DAY / 2;
  return (
    <div className="xray-chances">
      <span>Chance of a flare<small>forecast</small></span>
      {s.chance.m.map((m, i) => (
        <span key={i} data-tip={`${dayName(today + i * DAY, timeMode, now)}: M flare ${m}%, X flare ${s.chance.x[i] ?? '–'}%, proton storm ${s.chance.proton[i] ?? '–'}%`}>
          <small>{dayName(today + i * DAY, timeMode, now).split(' ')[0]}</small>
          <i>M <b data-high={m >= 40 || undefined}>{m}%</b></i> <i>X <b data-high={(s.chance.x[i] ?? 0) >= 10 || undefined}>{s.chance.x[i] ?? '–'}%</b></i>
        </span>
      ))}
    </div>
  );
}

const EFFECTS = [
  ['A, B', 'quiet', 'nothing'],
  ['C', 'small', 'hardly noticed'],
  ['M1', 'R1, minor', 'low bands weaken in daylight for minutes'],
  ['M5', 'R2, moderate', 'daylight paths gone for tens of minutes'],
  ['X1', 'R3, strong', 'most of HF gone in daylight for an hour'],
  ['X10', 'R4, severe', 'no HF in daylight for an hour or two'],
] as const;

function More({ s, now }: { s: SpaceWeather; now: number }) {
  const { timeMode } = useSettings();
  return (
    <div className="columns">
      <section>
        <h3>Flares of the last 24 hours</h3>
        {s.flares.length ? (
          <table className="table">
            <thead><tr><th>Class</th><th>Began</th><th>Strongest</th><th>Lasted</th></tr></thead>
            <tbody>{s.flares.map((f) => <tr key={f.begin}><th>{f.cls}</th><td>{when(f.begin, timeMode, now)}</td><td>{time(f.max, timeMode)}</td><td>{f.end ? span(f.end - f.begin) : 'still going'}</td></tr>)}</tbody>
          </table>
        ) : <p className="fine">None that NOAA lists.</p>}
      </section>
      <section>
        <h3>What a class means on HF</h3>
        <table className="table xray-effects">
          <tbody>{EFFECTS.map(([cls, name, does]) => <tr key={cls}><th>{cls}</th><td>{name}</td><td>{does}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}
