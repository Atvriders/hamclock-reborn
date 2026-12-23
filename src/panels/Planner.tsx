import { useMemo, useRef } from 'react';
import type { BandId, Openness } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow, useViewTime } from '../data/clock.ts';
import { bandLabel, bestStretches, useForecast, useTarget } from '../data/derive.ts';
import { HF_BANDS } from '../lib/bands.ts';
import { distance, fullHours, heading, time } from '../lib/format.ts';
import { bearingDeg, distanceKm } from '../lib/geo.ts';
import { bandStates } from '../lib/prop.ts';
import { skyStrip } from '../lib/sky.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';

const STEP = HOUR / 4;
interface Run { state: Openness; start: number; end: number }

/** One place, every band, the next 24 hours: when to be at the radio. */
export function Planner({ big }: PanelProps) {
  const feed = useData((s) => s.forecast), reception = useData((s) => s.reception?.data ?? null);
  const forecast = useForecast(), here = useStation(), target = useTarget(), { timeMode, units, bands } = useSettings();
  const from = Math.floor(useNow(5 * 60_000) / STEP) * STEP, { t, live } = useViewTime(60_000);
  const look = useApp((s) => s.look), aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand), picked = useApp((s) => s.band);
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box);

  const km = distanceKm(here, target), deg = bearingDeg(here, target);
  const all = HF_BANDS.filter((b) => !bands.length || bands.includes(b.id));
  const runs = useMemo(() => {
    if (!forecast) return null;
    const out = new Map<BandId, Run[]>(all.map((b) => [b.id, []]));
    for (let x = from; x < from + DAY; x += STEP) {
      const s = bandStates(forecast.path(here, target, x));
      for (const [id, list] of out) {
        const last = list[list.length - 1], state = s[id];
        if (last && last.state === state) last.end = x + STEP; else list.push({ state, start: x, end: x + STEP });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forecast, here.lat, here.lon, target.lat, target.lon, from, bands]);

  // What really got through in each hour of the past day, drawn at the same hour of the coming one
  const heard = useMemo(() => {
    const out = new Map<string, number[]>();
    for (const p of reception?.past ?? []) {
      if (p.region !== target.region || p.pairs < 2) continue;
      let at = p.t; while (at < from - HOUR / 2) at += DAY;
      if (at < from + DAY) (out.get(p.band) ?? out.set(p.band, []).get(p.band)!).push(at + HOUR / 2);
    }
    return out;
  }, [reception, target.region, from]);

  // Leave out bands that never open when there isn't room for all of them
  const em = rem(), top = 2.6, need = 1.25, room = Math.max(3, Math.floor((h / em - top - 1.2) / need));
  const shown = all.length <= room || !runs ? all : [...all]
    .sort((a, b) => use(runs.get(b.id)!) - use(runs.get(a.id)!)).slice(0, room).sort((a, b) => b.metres - a.metres);

  const plan = forecast ? bestStretches(forecast, here.lat, here.lon, target.lat, target.lon, from, bands.join()) : [];
  const first = plan.find((s) => s.band && s.end > from + 5 * 60_000), next = plan.find((s) => s.band && first && s.start >= first.end && s.band !== first.band);
  const pct = (x: number) => `${((x - from) / DAY) * 100}%`;
  const every = w / em < 34 && !big ? 4 : 2;

  return (
    <Body feeds={[feed]} note={<>{distance(km, units)} at <b>{heading(deg)}</b>, long path {heading((deg + 180) % 360)}</>}>
      <p className="planner-line">
        <b>{target.name}</b>
        {first && <> {bandLabel(first.band!)} {first.start <= from ? `until ${time(first.end, timeMode)}` : `from ${time(first.start, timeMode)}`}{!first.sure && ', if you are lucky'}</>}
        {next && <>, then {bandLabel(next.band!)}{next.start > first!.end + STEP ? ` from ${time(next.start, timeMode)}` : ''}</>}
        {!first && ' No band looks open in the next 24 hours'}
        {target.chosen && <button type="button" className="link" onClick={() => aim(null)}>Clear</button>}
      </p>
      <div ref={box} className="planner">
        <div className="planner-sky" style={{ background: skyStrip(from, here.lat, here.lon) }} data-tip="Your sky" />
        <div className="planner-sky" style={{ background: skyStrip(from, target.lat, target.lon) }} data-tip={`Their sky (${target.name})`} />
        <div className="planner-rows">
          {shown.map((b) => (
            <div key={b.id} className="planner-row" data-on={picked === b.id || undefined}>
              <button type="button" onClick={() => pick(picked === b.id ? null : b.id)}>{b.metres}</button>
              <div className="planner-track">
                {runs?.get(b.id)!.filter((r) => r.state !== 'closed').map((r) => (
                  <i key={r.start} data-state={r.state} style={{ left: pct(r.start), width: `calc(${pct(r.end - r.start + from)} - 1px)` }}
                    data-tip={`${b.label}: ${r.state === 'best' ? 'the best choice' : r.state === 'open' ? 'open' : 'on the edge'}, ${time(r.start, timeMode)} to ${time(r.end, timeMode)} (forecast)`} />
                ))}
                {heard.get(b.id)?.map((x) => <u key={x} style={{ left: pct(x) }} data-tip={`${b.label} was heard to ${target.name} at this hour yesterday`} />)}
              </div>
            </div>
          ))}
          <div className="planner-now" data-live={live || undefined} style={{ left: `calc(2.2rem + (100% - 2.2rem) * ${Math.max(0, Math.min(1, (t - from) / DAY))})` }} />
        </div>
        <div className="planner-hours">
          {fullHours(from, from + DAY - 1, timeMode).filter((x) => x.hour % every === 0).map((x) => (
            <button type="button" key={x.t} style={{ left: pct(x.t) }} onClick={() => look(x.t)} aria-label={`Look at ${time(x.t, timeMode)}`}>{String(x.hour).padStart(2, '0')}</button>
          ))}
        </div>
      </div>
    </Body>
  );
}

const use = (r: Run[]) => r.reduce((s, x) => s + (x.end - x.start) * ({ best: 3, open: 2, maybe: 0.4, closed: 0 } as const)[x.state], 0);
