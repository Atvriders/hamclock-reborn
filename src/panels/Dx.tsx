import { useMemo } from 'react';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { TABLE_BANDS, useDx, useTable } from '../data/derive.ts';
import { watched } from '../lib/brief/dx.ts';
import { ago, distance, heading, mhz } from '../lib/format.ts';
import { bearingDeg, distanceKm } from '../lib/geo.ts';
import { shortPlace } from '../lib/places.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { Reach } from '../ui/marks.tsx';

const RARE = 100;
const REACH = ['Probably closed from here', 'Might reach', 'Should reach, by the forecast', 'That part of the world is being heard here on this band', 'Heard here with voice strength'];

export function Dx({ big }: PanelProps) {
  const bundle = useData((s) => s.spots), feed = bundle?.spots, dx = useDx(), here = useStation(), now = useNow(30_000);
  const { watch, bands, units } = useSettings(), { rows } = useTable();
  const picked = useApp((s) => s.band), aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand);

  const list = useMemo(() => {
    const at = new Map(rows.map((r) => [r.region, r]));
    return (dx ?? []).filter((s) => (!bands.length || (s.band && bands.includes(s.band))) && (!picked || s.band === picked))
      .map((s) => {
        const to = s.lat !== null && s.lon !== null ? { lat: s.lat, lon: s.lon } : null;
        const level = s.region && s.band ? at.get(s.region)?.cells[TABLE_BANDS.indexOf(s.band)]?.level ?? null : null;
        const want = watched(watch, s.call, s.entity) !== null, rare = s.rank !== null && s.rank <= RARE;
        // Wanted ones, then rare ones while they're fresh, then whoever should reach you; within each by the clock
        const place = want ? 4 : rare && now - s.t < 1_800_000 ? 3 : (level ?? 0) >= 2 ? 2 : level === 0 ? 0 : 1;
        return { s, to, level, want, rare, place };
      })
      .sort((a, b) => b.place - a.place || b.s.t - a.s.t);
  }, [dx, rows, bands, picked, watch, now]);

  return (
    <Body feeds={[feed]} className={big ? 'dx-large' : ''} empty={!!feed?.data && !list.length && (picked ? 'No DX spots on this band in the last hour.' : 'No DX spots in the last hour.')}
      note={<><b>{list.filter((x) => (x.level ?? 0) >= 2).length}</b> of {list.length} in reach</>}>
      {big && <div className="heads dx-row dx-heads"><span className="dx-freq">MHz</span><span className="dx-call">Station</span><span className="dx-place">Place</span><span className="dx-said">What the spot says</span><span className="dx-by">Spotted by</span><span className="dx-mode">Mode</span><span className="dx-km">Distance</span><span className="dx-dir">Heading</span><span className="dx-age">Age</span></div>}
      <Rows big={big} items={list} height={1.62} id={(x) => x.s.id} className={`dx${big ? ' dx-big' : ''}`} render={({ s, to, level, want, rare }) => (
        <button type="button" className="dx-row" data-want={want || undefined} data-rare={rare || undefined}
          onClick={() => { if (to) aim({ ...to, name: s.call, call: s.call, region: s.region }); if (s.band && TABLE_BANDS.includes(s.band)) pick(s.band); }}
          data-tip={[`${s.call}${s.entity ? `, ${s.entity}` : ''}, ${mhz(s.khz)} MHz`, rare || (s.rank && s.rank <= 200) ? `No. ${s.rank} on Club Log's most-wanted list` : '',
            to ? `${distance(distanceKm(here, to), units)} at ${heading(bearingDeg(here, to))}` : '', level !== null ? REACH[level] : '',
            s.modeGuessed && s.mode ? 'Mode guessed from the frequency' : '', s.by ? `Spotted by ${s.by}${s.spotters > 1 ? ` and ${s.spotters - 1} more` : ''}` : '', s.comment].filter(Boolean).join('\n')}>
          <Reach level={level ?? 0} />
          <span className="dx-freq" data-long={s.khz >= 100_000 || undefined}>{(s.khz / 1000).toFixed(s.khz >= 1_000_000 ? 1 : 3)}</span>
          <b className="dx-call">{s.call}</b>
          <span className="dx-place">{shortPlace(s.entity)}</span>
          {rare && <span className="dx-rank">no. {s.rank}</span>}
          {big && <><span className="dx-said">{s.comment}</span><span className="dx-by">{s.by}{s.spotters > 1 && ` and ${s.spotters - 1} more`}</span></>}
          <span className="dx-mode" data-guess={s.modeGuessed || undefined}>{s.mode ?? ''}</span>
          {big && <span className="dx-km">{to && distance(distanceKm(here, to), units)}</span>}
          <span className="dx-dir">{to ? `${Math.round(bearingDeg(here, to))}°` : ''}</span>
          <span className="dx-age">{ago(now - s.t).replace(' min', 'm').replace(/ h.*/, 'h')}</span>
        </button>
      )} />
    </Body>
  );
}
