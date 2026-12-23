import type { BandId } from '../data/types.ts';
import { useSettings, useApp } from '../data/store.ts';
import { TABLE_BANDS } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import type { Box } from './view.ts';

/** Which band the map shows, and how the world is drawn. */
export function MapBar({ view, free, narrow, band, auto, onBand, readout, zoomed, onReset, live }: {
  view: 'flat' | 'beam'; free: Box; narrow: boolean; band: BandId | null; auto: BandId; onBand: (b: BandId | null) => void; readout: string | null; zoomed: boolean; onReset: () => void; live: boolean;
}) {
  const { bands } = useSettings(), set = useApp((s) => s.set);
  const list = TABLE_BANDS.filter((b) => !bands.length || bands.includes(b));
  return (
    <div className="map-bar" data-view={view} data-narrow={narrow || undefined} style={{ left: free.x, width: free.w, top: free.y, height: free.h }}>
      <div className="chips map-bands" role="group" aria-label="Band on the map">
        <button type="button" aria-pressed={band === null} onClick={() => onBand(null)} data-tip="Follow whichever band reaches the most places">Auto {band === null && <b>{bandInfo(auto).metres}</b>}</button>
        {list.map((b) => <button key={b} type="button" aria-pressed={band === b} onClick={() => onBand(band === b ? null : b)}>{bandInfo(b).metres}</button>)}
      </div>
      <p className="map-key">
        {readout !== null ? <span>{readout}</span> : live ? <>
          <span><i data-k="reach" />{bandInfo(band ?? auto).label} should reach</span> <span><i data-k="heard" />heard in the last 30 min</span> <span><i data-k="dx" />DX spot</span>
        </> : <span><i data-k="reach" />{bandInfo(band ?? auto).label} should reach, forecast for the chosen time</span>}
      </p>
      <div className="chips map-shape" role="group" aria-label="Map shape">
        {zoomed && <button type="button" onClick={onReset}>Whole world</button>}
        <button type="button" aria-pressed={view === 'flat'} onClick={() => set({ mapView: 'flat' })}>Flat</button>
        <button type="button" aria-pressed={view === 'beam'} onClick={() => set({ mapView: 'beam' })} data-tip="Your station in the middle: every direction is the heading to turn to">Beam</button>
      </div>
    </div>
  );
}
