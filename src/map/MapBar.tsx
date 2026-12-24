import type { ReactNode } from 'react';
import type { BandId, ModeGroup } from '../data/types.ts';
import { useSettings, useApp } from '../data/store.ts';
import { TABLE_BANDS } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { bandName } from '../lib/log.ts';
import { ModeMark } from '../ui/marks.tsx';
import type { Box } from './view.ts';

/** What stands along the lower edge of the map: which band it shows, what the signs mean, and how the world is drawn. */
export function MapBar({ view, free, narrow, bands, signs, readout, zoomed, onReset }: {
  view: 'flat' | 'beam'; free: Box; narrow: boolean; bands: ReactNode; signs: ReactNode; readout: string | null; zoomed: boolean; onReset: () => void;
}) {
  const set = useApp((s) => s.set);
  return (
    <div className="map-bar" data-view={view} data-narrow={narrow || undefined} style={{ left: free.x, width: free.w, top: free.y, height: free.h }}>
      {bands}
      <p className="map-key">{readout !== null ? <span>{readout}</span> : signs}</p>
      <div className="chips map-shape" role="group" aria-label="Map shape">
        {zoomed && <button type="button" onClick={onReset}>Whole world</button>}
        <button type="button" aria-pressed={view === 'flat'} onClick={() => set({ mapView: 'flat' })}>Flat</button>
        <button type="button" aria-pressed={view === 'beam'} onClick={() => set({ mapView: 'beam' })} data-tip="Your station in the middle: every direction is the heading to turn to">Beam</button>
      </div>
    </div>
  );
}

/** Which band's reach is drawn. */
export function ReachBands({ band, auto, onBand }: { band: BandId | null; auto: BandId; onBand: (b: BandId | null) => void }) {
  const { bands } = useSettings(), list = TABLE_BANDS.filter((b) => !bands.length || bands.includes(b));
  return (
    <div className="chips map-bands" role="group" aria-label="Band on the map">
      <button type="button" aria-pressed={band === null} onClick={() => onBand(null)} data-tip="Follow whichever band reaches the most places">Auto {band === null && <b>{bandInfo(auto).metres}</b>}</button>
      {list.map((b) => <button key={b} type="button" aria-pressed={band === b} onClick={() => onBand(band === b ? null : b)}>{bandInfo(b).metres}</button>)}
    </div>
  );
}
export const ReachSigns = ({ band, live }: { band: BandId; live: boolean }) => (live ? <>
  <span><i data-k="reach" />{bandInfo(band).label} should reach</span> <span><i data-k="heard" />heard in the last 30 min</span> <span><i data-k="dx" />DX spot</span>
</> : <span><i data-k="reach" />{bandInfo(band).label} should reach, forecast for the chosen time</span>);

/** Which band's contacts are drawn: only those there are in the log. */
export function LogBands({ bands }: { bands: string[] }) {
  const band = useApp((s) => s.logBand), pick = useApp((s) => s.pickLogBand);
  if (bands.length < 2 && !band) return null;
  return (
    <div className="chips map-bands" role="group" aria-label="Contacts on the map">
      <button type="button" aria-pressed={band === null} onClick={() => pick(null)}>All</button>
      {bands.map((b) => <button key={b} type="button" aria-pressed={band === b} onClick={() => pick(band === b ? null : b)}>{b.endsWith('m') && !/[cm]m$/.test(b) ? b.slice(0, -1) : bandName(b)}</button>)}
    </div>
  );
}
const MODES: [ModeGroup, string][] = [['voice', 'Voice'], ['cw', 'CW'], ['digital', 'Digital']];
export const LogSigns = ({ groups }: { groups: Set<ModeGroup | null> }) => <>{MODES.filter(([m]) => groups.has(m)).map(([m, name]) => <span key={m} className="mode-name"><ModeMark group={m} />{name}</span>)}</>;
