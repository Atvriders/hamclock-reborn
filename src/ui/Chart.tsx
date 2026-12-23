// The one time chart every panel uses, so they all read the same way: time runs
// to the right, one value axis, quiet guide lines, and the exact figures under
// the pointer.
import { useId, useMemo, useRef, useState } from 'react';
import { useSettings } from '../data/store.ts';
import { dayName, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { rem, useSize } from './canvas.ts';
import { showTip } from './Tip.tsx';

export interface Series {
  /** [epoch ms, value], oldest first; null breaks the line */
  pts: readonly (readonly [number, number | null])[];
  /** a colour from tokens.css, e.g. "--open-3" */
  color?: string;
  /** fill down to the bottom of the chart */
  area?: boolean;
  /** dashed, for what is forecast and not measured */
  dash?: boolean;
}
export interface ChartProps {
  from: number; to: number;
  lo: number; hi: number;
  /** logarithmic value axis */
  log?: boolean;
  series: Series[];
  /** guide lines with a few words at the left end */
  levels?: { v: number; label?: string; color?: string }[];
  /** shaded stretches of time: night, a weekend, a storm */
  spans?: { from: number; to: number; color: string; opacity?: number }[];
  /** single moments worth a label on top of the curve */
  marks?: { t: number; v: number; label: string; color?: string }[];
  /** the present, drawn as a thin upright line */
  now?: number;
  axis: 'hours' | 'days';
  /** what to say about the moment under the pointer */
  tip?: (t: number) => string | null;
  /** what the chart shows, for people who can't see it */
  label: string;
}

/** Full hours or midnights inside the window, thinned so the names don't touch. */
function ticks(from: number, to: number, axis: 'hours' | 'days', width: number, em: number, mode: TimeMode): { t: number; text: string }[] {
  const shift = mode === 'utc' ? 0 : -new Date(from).getTimezoneOffset() * 60_000;
  const fits = Math.max(2, width / (em * (axis === 'hours' ? 2.6 : 3.2)));
  const unit = axis === 'hours' ? HOUR : DAY;
  const step = ([1, 2, 3, 4, 6, 12, 24].find((n) => (to - from) / (n * unit) <= fits) ?? 24) * unit;
  const out: { t: number; text: string }[] = [];
  for (let t = Math.ceil((from + shift) / step) * step - shift; t < to; t += step) {
    const d = new Date(t + shift);
    out.push({ t, text: axis === 'hours' ? String(d.getUTCHours()).padStart(2, '0') : dayName(t + HOUR, mode, 0).replace(/^\w+ /, '') });
  }
  return out;
}

export function Chart(p: ChartProps) {
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box), { timeMode } = useSettings();
  const [at, setAt] = useState<number | null>(null), clip = useId();
  // A named peak needs its name above it, also when it touches the upper end of the axis
  const em = w ? rem() : 16, foot = em * 1.15, bottom = Math.max(0, h - foot), top = em * (p.marks?.length ? 1.1 : 0.3);
  const f = p.log ? Math.log10 : (v: number) => v, lo = f(p.lo), hi = f(p.hi);
  const x = (t: number) => ((t - p.from) / (p.to - p.from)) * w;
  const y = (v: number) => bottom - ((Math.max(lo, Math.min(hi, f(v))) - lo) / (hi - lo)) * (bottom - top);

  const paths = useMemo(() => p.series.map((s) => {
    let line = '', area = '', start: number | null = null, last = 0;
    const close = () => { if (start !== null) area += `L${last.toFixed(1)} ${bottom}L${start.toFixed(1)} ${bottom}Z`; start = null; };
    for (const [t, v] of s.pts) {
      if (v === null || !Number.isFinite(v)) { close(); continue; }
      const px = x(t), at = `${px.toFixed(1)} ${y(v).toFixed(1)}`;
      if (start === null) { line += `M${at}`; area += `M${at}`; start = px; } else { line += `L${at}`; area += `L${at}`; }
      last = px;
    }
    close();
    return { line, area };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.series, p.from, p.to, p.lo, p.hi, p.log, w, h]);

  const point = (clientX: number, clientY: number) => {
    const r = box.current!.getBoundingClientRect(), t = p.from + ((clientX - r.left) / r.width) * (p.to - p.from);
    const text = t >= p.from && t <= p.to ? p.tip?.(t) ?? null : null;
    setAt(text ? t : null); showTip(text, clientX, clientY);
  };
  return (
    <div ref={box} className="chart" role="img" aria-label={p.label}
      onPointerMove={p.tip && ((e) => { e.stopPropagation(); point(e.clientX, e.clientY); })} onPointerLeave={() => { setAt(null); showTip(null); }}>
      {w > 0 && h > foot && (
        <svg width={w} height={h}>
          <clipPath id={clip}><rect width={w} height={bottom} /></clipPath>
          <g clipPath={`url(#${clip})`}>
            {p.spans?.map((s, i) => <rect key={i} x={x(s.from)} width={Math.max(0, x(s.to) - x(s.from))} height={bottom} style={{ fill: `var(${s.color})`, opacity: s.opacity ?? 0.5 }} />)}
            {p.levels?.map((l) => <line key={l.v} className="chart-level" x2={w} y1={y(l.v)} y2={y(l.v)} style={l.color ? { stroke: `var(${l.color})` } : undefined} />)}
            {p.series.map((s, i) => s.area && <path key={i} className="chart-area" d={paths[i].area} style={{ fill: `var(${s.color ?? '--open-3'})` }} />)}
            {p.series.map((s, i) => <path key={i} className="chart-line" data-dash={s.dash || undefined} d={paths[i].line} style={{ stroke: `var(${s.color ?? '--open-3'})` }} />)}
            {p.now !== undefined && <line className="chart-now" x1={x(p.now)} x2={x(p.now)} y2={bottom} />}
            {at !== null && <line className="chart-at" x1={x(at)} x2={x(at)} y2={bottom} />}
          </g>
          <line className="chart-floor" x2={w} y1={bottom} y2={bottom} />
          {p.levels?.map((l) => l.label && <text key={l.v} className="chart-word" x={2} y={y(l.v) - 3}>{l.label}</text>)}
          {p.marks?.map((m) => {
            const px = x(m.t), side = px > w - em * 2.5 ? 'end' : px < em * 2 ? 'start' : 'middle';
            return <text key={m.t} className="chart-mark" x={px} y={Math.max(em * 0.75, y(m.v) - em * 0.35)} textAnchor={side} style={m.color ? { fill: `var(${m.color})` } : undefined}>{m.label}</text>;
          })}
          {ticks(p.from, p.to, p.axis, w, em, timeMode).map((k) => {
            const px = x(k.t), half = em * 0.17 * Math.max(3.5, k.text.length);
            return px > half && px < w - half && <text key={k.t} className="chart-tick" x={px} y={h - em * 0.12} textAnchor="middle">{k.text}</text>;
          })}
        </svg>
      )}
    </div>
  );
}

/** The measured value nearest a moment, or null when there is none within `within` ms. */
export function nearest<T extends { t: number }>(list: readonly T[], t: number, within: number): T | null {
  let best: T | null = null;
  for (const p of list) if (Math.abs(p.t - t) <= within && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  return best;
}
