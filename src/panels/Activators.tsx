import { useMemo, useState } from 'react';
import type { Grade, LatLon, ModeGroup, Reception, Spot } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { TABLE_BANDS, useForecast, useTable, type Level, type RegionRow } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { ago, distance, heading, mhz, time, type Units } from '../lib/format.ts';
import { bearingDeg, distanceKm } from '../lib/geo.ts';
import { openness, type Forecast } from '../lib/prop.ts';
import { gradeOf } from '../lib/reception.ts';
import { HOUR } from '../lib/sun.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { Reach } from '../ui/marks.tsx';
import './activators.css';

export const about = 'Spots of the last hour from Parks on the Air, Summits on the Air and World Wide Flora and Fauna, collected by Spothole. The ones most likely to reach you are on top: a bright square means that part of the country is being heard around you on this band, a darker one is the forecast, an empty one means probably not. Somebody who has changed bands is listed only where they were spotted last.';

type Kind = 'pota' | 'sota' | 'wwff';
const KINDS: [Kind, string, string][] = [['pota', 'Parks', 'Parks on the Air'], ['sota', 'Summits', 'Summits on the Air'], ['wwff', 'Reserves', 'World Wide Flora and Fauna']];
/** Nobody runs two stations from one picnic table, but a club may: this close together both are still on. */
const TOGETHER = 10 * 60_000;
/** Somebody this close hears what you hear, near enough. */
const NEIGHBOUR_KM = 400;
/** Beyond this a whole region looks the same from here; nearer, the skip zone decides. */
const FAR_KM = 3500;

const plain = (call: string) => call.toUpperCase().replace(/\/(P|M|QRP)$/, '');
const groupOf = (mode: string | null): ModeGroup | null => (!mode ? null : mode === 'CW' ? 'cw' : /^(SSB|AM|FM|DV)$/.test(mode) ? 'voice' : 'digital');
const GRADE: Record<Grade, string> = { voice: 'strong enough for voice', cw: 'strong enough for CW', digital: 'strong enough for digital modes only' };
const is = (x: Item, k: Kind) => x.s.kind === k || x.also.some((s) => s.kind === k);
const covers = (g: Grade, m: ModeGroup | null) => !m || m === 'digital' || g === 'voice' || (g === 'cw' && m === 'cw');

interface Chance {
  level: Level;
  /** for sorting: 3 heard and strong enough for this mode, 2 should reach, 1 might, 0 probably not */
  worth: 0 | 1 | 2 | 3;
  why: string;
}
/** `also`: the same place in another programme's list, e.g. a park that is a flora and fauna reserve as well */
interface Item extends Chance { s: Spot; to: LatLon | null; earlier: Spot[]; also: Spot[] }

/** Does this one get through, and what says so? Measured reports first, then the forecast for exactly this path. */
function chance(s: Spot, to: LatLon | null, here: LatLon, f: Forecast | null, r: Reception | null, regions: Map<string, RegionRow>, t: number, live: boolean, units: Units): Chance {
  if (!to || !s.band) return { level: 0, worth: 0, why: 'Nobody said where they are' };
  const b = bandInfo(s.band), km = distanceKm(here, to), group = groupOf(s.mode);
  if (live && s.by && plain(s.by) !== plain(s.call) && s.byLat !== null && s.byLon !== null) {
    const near = distanceKm(here, { lat: s.byLat, lon: s.byLon });
    if (near <= NEIGHBOUR_KM) return { level: 3, worth: 3, why: `Heard by ${s.by}, only ${distance(near, units)} from you` };
  }
  const path = f && b.f2 && t <= f.to + HOUR ? f.path(here, to, t) : null, open = path ? openness(s.band, path) : null;
  if (live) {
    // The measured squares are 5 by 10 degrees: does one of them hold the place, or nearly?
    const square = (r?.paths ?? []).filter((p) => p.band === s.band && Math.abs(p.lat - to.lat) <= 3.5 && Math.abs(((p.lon - to.lon + 540) % 360) - 180) <= 7
      && (p.pairs >= 2 || open !== 'closed')).sort((a, c) => c.snr - a.snr)[0];
    const region = km > FAR_KM && s.region ? regions.get(s.region)?.cells[TABLE_BANDS.indexOf(s.band)] : undefined;
    const grade = square ? gradeOf(square.snr) : region && region.level >= 3 ? region.heard!.grade : null;
    if (grade) return { level: grade === 'voice' ? 4 : 3, worth: covers(grade, group) ? 3 : 2, why: `Signals from there are being heard around you on ${b.label}, ${GRADE[grade]}` };
  }
  if (!b.f2) return km <= 80 ? { level: 1, worth: 1, why: 'Close enough to try directly' } : { level: 0, worth: 0, why: `Too far for ${b.label}, unless the band opens` };
  if (!open) return { level: 0, worth: 0, why: 'No forecast for this moment' };
  if (open === 'open') return { level: 2, worth: 2, why: `${b.label} should reach there, by the forecast` };
  return open === 'maybe' ? { level: 1, worth: 1, why: `${b.label} might reach there, by the forecast` } : { level: 0, worth: 0, why: `${b.label} is probably closed from here` };
}

/** "Woodland Trails State Wildlife Area" is Woodland Trails to everybody who has been there. */
const GENERIC = /\s+(?:(?:state|national|provincial|prefectural|regional|county|city|district|municipal|quasi|metropolitan|conservation|nature|natural|marine|wildlife|recreation(?:al)?|historic(?:al)?|scenic|management|public|protected|forest|and|&)\s+)*(?:parks?|parkway|reserves?|reservation|preserve|area|forest|refuge|site|seashore|lakeshore|monument|trail|wma|sp|np)$/i;
const shortName = (name: string): string => { const s = name.replace(GENERIC, ''); return s.length > 2 ? s : name; };

export function Activators({ big }: PanelProps) {
  const feed = useData((s) => s.spots)?.spots, reception = useData((s) => s.reception?.data ?? null), here = useStation(), now = useNow(30_000);
  const { bands, units, timeMode } = useSettings(), { rows, live, t } = useTable(), forecast = useForecast();
  const aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand);
  const [kind, setKind] = useState<Kind | null>(null);

  const all = useMemo(() => {
    const regions = new Map<string, RegionRow>(rows.map((r) => [r.region, r])), byCall = new Map<string, Spot[]>();
    for (const s of feed?.data ?? []) if (KINDS.some(([k]) => k === s.kind)) byCall.set(plain(s.call), [...(byCall.get(plain(s.call)) ?? []), s]);
    const out: Item[] = [];
    for (const mine of byCall.values()) {
      const last = Math.max(...mine.map((s) => s.t)), current = mine.filter((s) => last - s.t <= TOGETHER);
      for (const s of current) {
        if (bands.length && !(s.band && bands.includes(s.band))) continue;
        const twin = out.find((x) => plain(x.s.call) === plain(s.call) && Math.abs(x.s.khz - s.khz) < 1);
        if (twin) { if (twin.s.ref !== s.ref) twin.also.push(s); continue; }
        const to = s.lat !== null && s.lon !== null ? { lat: s.lat, lon: s.lon } : null;
        out.push({ s, to, also: [], earlier: mine.filter((x) => !current.includes(x)), ...chance(s, to, here, forecast, reception, regions, t, live, units) });
      }
    }
    return out.sort((a, b) => b.worth - a.worth || b.s.t - a.s.t);
  }, [feed, rows, reception, forecast, bands, here, t, live, units]);

  const list = big && kind ? all.filter((x) => is(x, kind)) : all, good = list.filter((x) => x.worth >= 2).length;
  return (
    <Body feeds={[feed]} className="activators-body" empty={!!feed?.data && !all.length && (bands.length ? 'Nobody is out on your bands right now.' : 'Nobody is on the air from a park or summit right now.')}
      note={<><b>{good}</b> of {list.length} in reach{live ? '' : ` at ${time(t, timeMode)}`}</>}>
      {big && (
        <div className="chips activators-kinds">
          <button type="button" aria-pressed={!kind} onClick={() => setKind(null)}>All {all.length}</button>
          {KINDS.map(([k, word, full]) => { const n = all.filter((x) => is(x, k)).length; return n > 0 && <button key={k} type="button" aria-pressed={kind === k} data-tip={full} onClick={() => setKind(kind === k ? null : k)}>{word} {n}</button>; })}
        </div>
      )}
      <Rows big={big} items={list} height={1.62} id={(x) => x.s.id} className="dx activators" render={({ s, to, level, why, earlier, also }) => (
        <button type="button" className="dx-row" onClick={() => { if (to) aim({ ...to, name: s.call, call: s.call, region: s.region }); if (s.band && TABLE_BANDS.includes(s.band)) pick(s.band); }}
          data-tip={[`${s.call}, ${mhz(s.khz)} MHz${s.mode ? ` ${s.mode}` : ''}`, [s.ref, s.refName].filter(Boolean).join(' '), also.length ? `Also ${also.map((x) => x.ref).join(', ')}` : '', to && `${distance(distanceKm(here, to), units)} at ${heading(bearingDeg(here, to))}${s.entity ? `, ${s.entity}` : ''}`, why,
            s.modeGuessed && s.mode ? 'Mode guessed from the frequency' : '', s.by && plain(s.by) !== plain(s.call) ? `Spotted by ${s.by}${s.spotters > 1 ? ` and ${s.spotters - 1} more` : ''}` : 'Spotted by themselves',
            earlier.length ? `Before that on ${earlier.map((x) => mhz(x.khz)).join(', ')}` : '', s.comment].filter(Boolean).join('\n')}>
          <Reach level={level} />
          <span className="dx-freq">{(s.khz / 1000).toFixed(3)}</span>
          <b className="dx-call">{s.call}</b>
          <span className="dx-place activators-place"><span>{[s.ref ?? KINDS.find(([k]) => k === s.kind)?.[1], ...(big ? also.map((x) => x.ref) : [])].join(', ')}</span>{s.refName && <i>{big ? s.refName : shortName(s.refName)}</i>}</span>
          <span className="dx-mode" data-guess={s.modeGuessed || undefined}>{s.mode ?? ''}</span>
          <span className="dx-dir">{to ? `${Math.round(bearingDeg(here, to))}°` : ''}</span>
          <span className="dx-age">{ago(now - s.t).replace(' min', 'm').replace(/ h.*/, 'h')}</span>
        </button>
      )} />
    </Body>
  );
}
