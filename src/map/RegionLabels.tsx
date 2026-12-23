import type { BandId, LatLon } from '../data/types.ts';
import { useApp } from '../data/store.ts';
import type { RegionRow } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { compass, region } from '../lib/geo.ts';
import type { View } from './view.ts';

/** left, top, right, bottom */
type Edges = [number, number, number, number];
export const overlap = (a: Edges, b: Edges): boolean => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
export interface Placed { row: RegionRow; x: number; y: number; bands: RegionRow['cells']; edges: Edges }

/** Up to four bands worth trying, longest wave first. */
function worth(r: RegionRow) {
  return [...r.cells].filter((c) => c.level >= 2)
    .sort((a, b) => b.level - a.level || Number(b.forecast === 'best') - Number(a.forecast === 'best')).slice(0, 4)
    .sort((a, b) => bandInfo(b.band).metres - bandInfo(a.band).metres);
}

/** Finds every region a place where no name covers another; the busiest gets the best one. */
export function placeNames(view: View, rows: RegionRow[], em: number, here: LatLon): Placed[] {
  const out: Placed[] = [], taken: Edges[] = [];
  const free = view.free, home = view.spot(here.lat, here.lon);
  if (home) taken.push([home[0] - em * 0.8, home[1] - em * 0.8, home[0] + em * 0.8, home[1] + em * 0.8]);
  const bar = em * 3.2;
  // On a small map the Flat/Beam switch sits in the top right corner
  if (free.w < em * 54) taken.push([free.x + free.w - em * 7.5, free.y, free.x + free.w, free.y + em * 2.4]);
  for (const row of [...rows].sort((a, b) => b.score - a.score)) {
    const g = region(row.region), at = view.spot(g.anchor.lat, g.anchor.lon);
    if (!at) continue;
    const bands = worth(row), w = em * Math.max(row.short.length * 0.44 + 0.5, bands.length * 1.68), h = em * (bands.length ? 2.5 : 1.1);
    const tries: [number, number][] = [[0, 0], [0, -1.4], [0, 1.4], [2, 0], [-2, 0], [2.4, -1.5], [-2.4, 1.5], [-2.4, -1.5], [2.4, 1.5], [0, 2.8], [0, -2.8]];
    for (const [dx, dy] of tries) {
      const x = Math.max(free.x + w / 2 + 4, Math.min(free.x + free.w - w / 2 - 4, at[0] + dx * em));
      const y = Math.max(free.y + h / 2 + 4, Math.min(free.y + free.h - bar - h / 2, at[1] + dy * em));
      const edges: Edges = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
      if (taken.some((t) => overlap(t, edges))) continue;
      taken.push(edges); out.push({ row, x, y, bands, edges });
      break;
    }
  }
  return out;
}

/** A weather map for the bands: over each part of the world, the bands that reach it. */
export function RegionLabels({ placed, band, em }: { placed: Placed[]; band: BandId; em: number }) {
  const aim = useApp((s) => s.aim), target = useApp((s) => s.target?.region ?? null);
  return (
    <div className="regions" style={{ fontSize: em }}>
      {placed.map(({ row, x, y, bands }) => (
        <button key={row.region} type="button" className="region" data-chosen={target === row.region || undefined}
          style={{ transform: `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)` }}
          onClick={() => aim({ name: row.name, region: row.region, ...region(row.region).anchor })}
          aria-label={bands.length ? `${row.name}: ${bands.map((c) => bandInfo(c.band).metres).join(', ')} metres` : `${row.name}: nothing open`}
          data-tip={tip(row)}>
          {bands.length > 0 && (
            <span className="region-bands">
              {bands.map((c) => <b key={c.band} data-level={c.level} data-on={c.band === band || undefined}>{bandInfo(c.band).metres}</b>)}
            </span>
          )}
          <span className="region-name">{row.short}</span>
        </button>
      ))}
    </div>
  );
}

function tip(r: RegionRow): string {
  const names = (f: (c: RegionRow['cells'][number]) => boolean) => r.cells.filter(f).map((c) => bandInfo(c.band).metres).join(', ');
  const heard = names((c) => c.level >= 3), open = names((c) => c.level === 2), maybe = names((c) => c.level === 1);
  return [
    `${r.name}, ${Math.round(r.bearing)}° (${compass(r.bearing)})`,
    heard && `Heard now: ${heard} m`,
    open && `Forecast open: ${open} m`,
    maybe && `Maybe: ${maybe} m`,
    !heard && !open && !maybe && 'Nothing open at this time',
    'Click to plan for this region',
  ].filter(Boolean).join('\n');
}
