import { useMemo, useRef } from 'react';
import type { BandId } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings } from '../data/store.ts';
import { TABLE_BANDS, useTable, type Cell, type RegionRow } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { distance, heading, time } from '../lib/format.ts';
import { region } from '../lib/geo.ts';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';

const LETTER = { voice: 'V', cw: 'C', digital: 'D' } as const;
const GRADE = { voice: 'strong enough for voice', cw: 'strong enough for CW', digital: 'digital modes only' } as const;

/** Every band to every part of the world, on one card. */
export function Bands({ big }: PanelProps) {
  const { rows, live, t } = useTable(), { bands, units, timeMode } = useSettings();
  const reception = useData((s) => s.reception), forecast = useData((s) => s.forecast);
  const picked = useApp((s) => s.band), pick = useApp((s) => s.pickBand), aim = useApp((s) => s.aim), target = useApp((s) => s.target?.region ?? null);
  const box = useRef<HTMLDivElement>(null), { h } = useSize(box);
  const list = TABLE_BANDS.filter((b) => !bands.length || bands.includes(b));
  const room = Math.max(3, Math.floor((h / rem() - 1.35) / 1.12)), key = big || h / rem() > 16;
  const shown = useMemo(() => {
    // The best of them if they don't all fit, but always in the same order, so eyes learn the places
    const keep = new Set([...rows].sort((a, b) => b.score - a.score).slice(0, key ? room - 2 : room).map((r) => r.region));
    return rows.filter((r) => keep.has(r.region)).sort((a, b) => a.bearing - b.bearing);
  }, [rows, room, key]);

  return (
    <Body feeds={[forecast, reception]} note={live ? 'by heading' : `at ${time(t, timeMode)}`}>
      <div ref={box} className="matrix" style={{ '--n': list.length } as React.CSSProperties}>
        <div className="matrix-head">
          <span />
          {list.map((b) => <button key={b} type="button" aria-pressed={picked === b} onClick={() => pick(picked === b ? null : b)} data-tip={`Show ${bandInfo(b).label} on the map`}>{bandInfo(b).metres}</button>)}
        </div>
        {shown.map((r) => (
          <div key={r.region} className="matrix-row" data-chosen={target === r.region || undefined}>
            <button type="button" className="matrix-name" onClick={() => aim({ name: r.name, region: r.region, ...region(r.region).anchor })}
              data-tip={`${r.name}\n${distance(r.km, units)} at ${heading(r.bearing)}\nClick to plan for this region`}>
              <span>{r.short}</span><small>{Math.round(r.bearing)}°</small>
            </button>
            {r.cells.filter((c) => list.includes(c.band)).map((c) => (
              <span key={c.band} className="cell" data-level={c.level} data-before={c.before ? 1 : undefined} data-tip={tell(r, c, live)}>
                {live && c.heard && c.level >= 3 ? LETTER[c.heard.grade] : ''}
              </span>
            ))}
          </div>
        ))}
        {key && (
          <p className="matrix-key">
            <span><i data-level="4">V</i><i data-level="3">C</i><i data-level="3">D</i> heard now: voice, CW or digital strength</span>
            <span><i data-level="2" /> forecast open</span><span><i data-level="1" /> maybe</span><span><i data-level="0" data-before="1" /> heard at this hour yesterday</span>
          </p>
        )}
      </div>
    </Body>
  );
}

function tell(r: RegionRow, c: Cell, live: boolean): string {
  const f = { best: 'Forecast: open, the best choice for this path', open: 'Forecast: open', maybe: 'Forecast: on the edge', closed: 'Forecast: closed' } as const;
  return [
    `${bandInfo(c.band as BandId).label} to ${r.name}`,
    live && (c.heard ? `Heard now: ${c.heard.pairs} ${c.heard.pairs === 1 ? 'pair' : 'pairs'} of stations, ${GRADE[c.heard.grade]}` : 'Not heard in the last 30 minutes'),
    c.forecast ? f[c.forecast] : c.band === '6m' ? 'No forecast for 6 m: it opens by surprise' : 'No forecast for this time',
    c.before && `Yesterday at this hour: ${c.before.pairs} ${c.before.pairs === 1 ? 'pair' : 'pairs'}, ${GRADE[c.before.grade]}`,
  ].filter(Boolean).join('\n');
}
