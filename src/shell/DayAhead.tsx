import { useMemo } from 'react';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { bandLabel, bestStretches, useBrief, useForecast, useTarget } from '../data/derive.ts';
import { time } from '../lib/format.ts';
import { HOUR } from '../lib/sun.ts';

interface Axis { from: number; msPerPx: number; x0: number; width: number; horizon: number; em: number; phone: boolean }

/** What the next day brings, drawn on the same axis as the sky. */
export function DayAhead(a: Axis) {
  const now = useNow(5 * 60_000), here = useStation(), { timeMode, bands } = useSettings();
  const forecast = useForecast(), target = useTarget(), brief = useBrief();
  const look = useApp((s) => s.look), open = useApp((s) => s.open);
  const x = (t: number) => (t - a.from) / a.msPerPx;

  const stretches = useMemo(
    () => (forecast ? bestStretches(forecast, here.lat, here.lon, target.lat, target.lon, now, bands.join()) : []),
    [forecast, here.lat, here.lon, target.lat, target.lon, now, bands],
  );

  // Things with a time go up in the sky, nothing on top of anything else: two rows, or one when
  // the sky is so low that the second would cover sunset
  const flags = useMemo(() => {
    const rows = a.horizon > a.em * 5.2 ? [-Infinity, -Infinity] : [-Infinity], out: { id: string; x: number; row: number; text: string; title: string; t: number; panel?: string; warn: boolean }[] = [];
    const upcoming = brief.filter((b) => b.start !== null && b.start > now + 10 * 60_000 && b.start < now + 23.5 * HOUR)
      .slice(0, 8).sort((p, q) => p.start! - q.start!);
    for (const b of upcoming) {
      const text = b.short || b.title, left = x(b.start!), need = (text.length * 0.4 + 1.3) * a.em;
      if (left + need > a.width) continue;
      const row = rows.findIndex((end) => left > end);
      if (row < 0) continue;
      rows[row] = left + need + a.em * 0.4;
      out.push({ id: b.id, x: left, row, text, title: b.title, t: b.start!, panel: b.panel, warn: b.tone === 'warn' });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brief, now, a.from, a.msPerPx, a.width, a.em, a.horizon]);

  return (
    <>
      {flags.map((f) => (
        <button key={f.id} type="button" className="flag" data-warn={f.warn || undefined}
          style={{ left: f.x, top: a.em * (0.55 + f.row * 1.65), height: a.horizon - a.em * (0.55 + f.row * 1.65) }}
          onClick={() => look(f.t)} onDoubleClick={() => f.panel && open(f.panel as never)}
          data-tip={`${f.title}, ${time(f.t, timeMode)}\nClick to look at that time`}>
          <span>{f.text}</span>
        </button>
      ))}
      <div className="lane" style={{ top: a.horizon + a.em * (a.phone ? 2.55 : 1.35) }}>
        <span className="lane-name" style={a.phone ? { left: a.x0, top: '-1.4rem' } : { width: a.x0 - a.em * 1.1 }}>Best band to {target.name}</span>
        {stretches.map((s) => {
          const l = Math.max(a.x0, x(s.start)), r = Math.min(a.width, x(s.end)), label = s.band ? bandLabel(s.band) : 'closed';
          return (
            <span key={s.start} className="lane-bit" data-sure={(s.band && s.sure) || undefined} data-none={!s.band || undefined}
              style={{ left: l, width: Math.max(0, r - l - 2) }}
              data-tip={s.band
                ? `${label} ${s.sure ? 'should be open' : 'might open'} to ${target.name}, ${time(s.start, timeMode)} to ${time(s.end, timeMode)} (forecast)`
                : `No band looks open to ${target.name}, ${time(s.start, timeMode)} to ${time(s.end, timeMode)} (forecast)`}>
              {r - l > a.em * (0.7 + 0.48 * label.length) && label}
            </span>
          );
        })}
      </div>
    </>
  );
}
