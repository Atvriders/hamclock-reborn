import { memo, useMemo, useState } from 'react';
import type { Openness } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow, useViewTime } from '../data/clock.ts';
import { bandLabel, useForecast } from '../data/derive.ts';
import { BEACONS, BEACON_BANDS, nextTurn, onAir, type Beacon } from '../lib/beacons.ts';
import { distance, heading, mhz, time } from '../lib/format.ts';
import { bearingDeg, distanceKm } from '../lib/geo.ts';
import { bandStates } from '../lib/prop.ts';
import { HOUR } from '../lib/sun.ts';
import { Reach } from '../ui/marks.tsx';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import './beacons.css';

export const about = 'Eighteen beacons of the NCDXF and the IARU take turns on five frequencies, ten seconds each, all day long. This is their timetable, worked out from the clock: it says whose turn it is, not that the beacon is on the air, because some are silent for months. The squares are the KC2G forecast for the path to you. A clock that is more than two seconds off names the wrong beacon.';

const SLOT = 10_000, N = BEACONS.length;
const LEVEL: Record<Openness, number> = { best: 3, open: 2, maybe: 1, closed: 0 };
const HOPE = ['Probably closed', 'On the edge, might be heard', 'Should be heard', 'Should be heard, the best band for this path'];
/** What the squares can show from a forecast alone. */
const square = (level: number | null) => Math.min(2, level ?? 0);

/** Listed by NCDXF as off the air. It keeps its turn in the timetable, but there's nothing to hear. */
const silent = (b: Beacon): boolean => (b as Beacon & { off?: boolean }).off === true;
/** "New Zealand" is enough where space is short. */
const country = (b: Beacon) => b.place.split(', ').pop()!;

/** From every beacon to here on its five bands: 0 closed, 1 on the edge, 2 open, 3 the best one. */
function useHopes(): { hopes: number[][] | null; t: number; live: boolean } {
  const f = useForecast(), here = useStation(), { t, live } = useViewTime(10 * 60_000);
  const hopes = useMemo(() => (f && t <= f.to + HOUR ? BEACONS.map((b) => {
    const s = bandStates(f.path(here, b, t));
    return BEACON_BANDS.map((x) => LEVEL[s[x.band]]);
  }) : null), [f, here.lat, here.lon, t]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hopes, t, live };
}

/** The band to sit on for three minutes, in a few words. */
function advice(hopes: number[][]): string {
  const count = (min: number) => BEACON_BANDS.map((_, i) => BEACONS.filter((b, n) => !silent(b) && hopes[n][i] >= min).length);
  for (const [min, word] of [[2, 'should'], [1, 'might']] as const) {
    const n = count(min), most = Math.max(...n);
    if (most) return `${bandLabel(BEACON_BANDS[n.indexOf(most)].band)}: ${most} ${word} reach you`;
  }
  return 'none should reach you now';
}

export function Beacons({ big }: PanelProps) {
  const forecast = useData((s) => s.forecast), { hopes, t, live } = useHopes(), { timeMode } = useSettings();
  const note = !hopes ? forecast && 'no forecast' : live ? advice(hopes) : `at ${time(t, timeMode)}`;
  return (
    <Body feeds={[]} className="beacons" note={note}>
      {big ? <Timetable hopes={hopes} /> : live || !hopes ? <Turns hopes={hopes} /> : <Expected hopes={hopes} />}
    </Body>
  );
}

/** Whose turn it is on each frequency. Follows the clock by the second, but its rows change only every ten. */
function Turns({ hopes }: { hopes: number[][] | null }) {
  const now = useNow(1000), slot = Math.floor(now / SLOT);
  const turns = BEACON_BANDS.map((_, i) => onAir(now, i).index);
  // The one to listen to in these ten seconds, if any should get through
  const odds = turns.map((n, i) => (silent(BEACONS[n]) ? 0 : hopes?.[n][i] ?? 0)), top = Math.max(...odds);
  return (
    <div className="beacons-now">
      <div className="beacons-rows">
        {turns.map((n, i) => <Turn key={i} line={i} index={n} hopes={hopes} first={top >= 2 && odds.indexOf(top) === i} />)}
      </div>
      <Seconds key={slot} left={onAir(now, 0).left} />
    </div>
  );
}

const Turn = memo(function Turn({ line, index, hopes, first }: { line: number; index: number; hopes: number[][] | null; first: boolean }) {
  const here = useStation(), { units } = useSettings(), aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand);
  const b = BEACONS[index], { band, khz } = BEACON_BANDS[line], deg = bearingDeg(here, b), off = silent(b), level = hopes?.[index][line] ?? null;
  return (
    <button type="button" className="beacons-row" data-level={off ? 0 : level ?? undefined} data-first={first || undefined} data-off={off || undefined}
      onClick={() => { aim({ lat: b.lat, lon: b.lon, name: b.place, call: b.call, region: null }); pick(band); }}
      data-tip={[`${b.call}, ${b.place}`, `${distance(distanceKm(here, b), units)} at ${heading(deg)}`, off ? 'Listed as off the air' : level === null ? 'No forecast' : `${HOPE[level]} on ${bandLabel(band)}, by the forecast`].join('\n')}>
      <Reach level={off ? 0 : square(level)} />
      <span className="beacons-freq">{mhz(khz)}</span>
      <b className="beacons-call">{b.call}</b>
      <span className="beacons-place">{off ? 'off the air' : <><i>{b.place}</i><i>{country(b)}</i></>}</span>
      <span className="beacons-dir">{heading(deg)}</span>
      <span className="beacons-next">
        then {[1, 2, 3, 4].map((k) => {
          const n = (index + k) % N, x = BEACONS[n];
          return <span key={k} data-off={silent(x) || undefined}><Reach level={silent(x) ? 0 : square(hopes?.[n][line] ?? null)} />{x.call}</span>;
        })}
      </span>
    </button>
  );
});

/** The ten seconds running out. The bar runs by itself from wherever the clock stood when it appeared. */
function Seconds({ left }: { left: number }) {
  const [from] = useState(left);
  return <div className="beacons-clock" role="img" aria-label="Time left in this turn" data-tip="Then the next beacon in line takes over"><i style={{ animationDelay: `${from - 10}s` }} /></div>;
}

/** For another hour of the day: who should be heard then, band by band. */
function Expected({ hopes }: { hopes: number[][] }) {
  return (
    <div className="beacons-now">
      <div className="beacons-rows">
        {BEACON_BANDS.map((b, i) => {
          const who = BEACONS.map((x, n) => ({ x, level: silent(x) ? 0 : hopes[n][i] })), sure = who.filter((w) => w.level >= 2), edge = who.filter((w) => w.level === 1);
          const names = (sure.length ? sure : edge).map((w) => w.x.call);
          return (
            <div key={b.band} className="beacons-row beacons-then" data-level={sure.length ? 2 : edge.length ? 1 : 0} data-tip={names.length ? `${sure.length ? 'Should' : 'Might'} be heard on ${mhz(b.khz)}: ${names.join(', ')}` : undefined}>
              <Reach level={sure.length ? 2 : edge.length ? 1 : 0} /><span className="beacons-freq">{mhz(b.khz)}</span>
              <span className="beacons-place">{names.length ? <><b>{names.join(' ')}</b>{!sure.length && ' at best'}</> : 'none should reach you'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const turnOf = (n: number, line: number) => { const s = ((n + line) % N) * 10; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Opened large: every turn of the three-minute round, and one beacon to wait for. */
function Timetable({ hopes }: { hopes: number[][] | null }) {
  const here = useStation(), { units } = useSettings(), slot = Math.floor(useNow(1000) / SLOT);
  const [chosen, setChosen] = useState<number | null>(null);
  // Until one is chosen: the first with something to hear
  const pick = chosen ?? Math.max(0, BEACONS.findIndex((b, n) => !silent(b) && hopes?.[n].some((x) => x >= 2)));
  return (
    <div className="beacons-big">
      <section>
        <h3>Whose turn it is</h3>
        <Turns hopes={hopes} />
        <h3>{BEACONS[pick].call}, {BEACONS[pick].place}</h3>
        <Coming index={pick} hopes={hopes} />
      </section>
      <section>
        <h3>The round of three minutes</h3>
        <p className="fine">It starts on every full third minute: at 00, 03, 06 and so on past the hour. Click a beacon to see when it comes next.</p>
        <div className="beacons-table">
          <div className="beacons-line beacons-heads"><span>Beacon</span><span /><span>Heading</span>{BEACON_BANDS.map((b) => <span key={b.band}>{mhz(b.khz)}</span>)}</div>
          {BEACONS.map((b, n) => (
            <button key={b.call} type="button" className="beacons-line" aria-pressed={n === pick} data-off={silent(b) || undefined} onClick={() => setChosen(n)} data-tip={`${b.place}\n${distance(distanceKm(here, b), units)} at ${heading(bearingDeg(here, b))}`}>
              <b>{b.call}</b><span className="beacons-place">{silent(b) ? `${country(b)}, off the air` : b.place}</span><span className="beacons-dir">{heading(bearingDeg(here, b))}</span>
              {BEACON_BANDS.map((x, i) => (
                <span key={x.band} className="beacons-cell" data-level={silent(b) ? 0 : square(hopes?.[n][i] ?? null)} data-now={onAir(slot * SLOT, i).index === n || undefined}>{turnOf(n, i)}</span>
              ))}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** When one beacon comes round on each frequency, counted down. */
function Coming({ index, hopes }: { index: number; hopes: number[][] | null }) {
  const now = useNow(1000), off = silent(BEACONS[index]);
  return (
    <ul className="beacons-coming">
      {off && <li className="fine">Listed as off the air. Its turns stay empty.</li>}
      {BEACON_BANDS.map((b, i) => {
        const on = onAir(now, i), s = Math.round((nextTurn(now, index, i) - now) / 1000), level = off ? 0 : hopes?.[index][i] ?? null;
        return (
          <li key={b.band} data-now={on.index === index || undefined}>
            <Reach level={square(level)} /><span className="beacons-freq">{mhz(b.khz)}</span>
            <b>{on.index === index ? 'now' : `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</b>
            <span>{level === null || off ? '' : ['probably closed', 'might be heard', 'should be heard', 'should be heard, its best band'][level]}</span>
          </li>
        );
      })}
    </ul>
  );
}
