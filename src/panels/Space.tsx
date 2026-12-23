import { useMemo } from 'react';
import type { SpaceWeather } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { ago, dayName, time, when, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Chart, nearest } from '../ui/Chart.tsx';
import { Body, Say, Stat, type PanelProps } from '../ui/Panel.tsx';

type Tone = 'good' | 'watch' | 'bad';
/** The first 3-hour bar of a calendar day carries its name. */
const startsDay = (t: number, mode: TimeMode) => (mode === 'utc' ? new Date(t).getUTCHours() : new Date(t).getHours()) < 3;
const kpTone = (k: number): Tone => (k >= 5 ? 'bad' : k >= 4 ? 'watch' : 'good');

/** The two sentences an old hand would say after looking at the numbers. */
export function sayIt(s: SpaceWeather, now: number, mode: TimeMode): string[] {
  const kp = s.kp?.value ?? null, sfi = s.sfi?.value ?? null, out: string[] = [];
  const storm = s.kpNext.find((k) => k.t > now && k.t < now + 1.5 * DAY && k.kp >= 5);
  if ((s.scales.r ?? 0) >= 1 || (s.xray && s.xray.flux >= 1e-5)) out.push('A flare is fading daylight paths, the low bands first.');
  if (kp !== null) out.push(kp >= 6 ? 'Strong storm: look south to north, or stay on the low bands.' : kp >= 5 ? 'Storm level: weak, fluttery signals over the poles.'
    // Calm before the storm is news; so is a field that is about to be stirred up
    : storm ? `Work polar paths early: a storm is forecast from ${when(storm.t, mode, now)}.`
    : kp >= 4 ? 'Unsettled: paths over the poles may be rough.'
    : (s.wind.bz ?? 0) <= -7 ? 'Bz points south, so the field may soon get rough.'
    : kp <= 2 ? 'Quiet field: good for low bands and polar paths.' : 'Field fairly calm.');
  if (sfi !== null && out.length < 2) out.push(sfi >= 150 ? 'High flux: try 10 and 12 m by day.' : sfi >= 110 ? 'Enough flux for 15 m by day, often 12 and 10 m.'
    : sfi >= 85 ? 'Modest flux: 20 and 17 m carry the day.' : 'Low flux: 20, 30 and 40 m do the work.');
  return out.slice(0, 2);
}

/** Kp as bars: solid is measured, outlined is forecast, the line in between is now. */
function KpBars({ s, now, big }: { s: SpaceWeather; now: number; big: boolean }) {
  const { timeMode } = useSettings(), back = big ? 3 * DAY : DAY, ahead = big ? 3 * DAY : 2 * DAY;
  const bars = [
    ...s.kpPast.filter((k) => k.t > now - back - 3 * HOUR && k.t < now).map((k) => ({ t: k.t, kp: k.kp, next: false })),
    ...s.kpNext.filter((k) => k.t + 3 * HOUR > now && k.t < now + ahead).map((k) => ({ t: k.t, kp: k.kp, next: true })),
  ].filter((k, i, a) => a.findIndex((x) => x.t === k.t) === i);
  if (!bars.length) return null;
  // The scale ends a little above storm level, and grows with the storm
  const top = Math.min(9, Math.max(6.5, ...bars.map((k) => k.kp + 0.3)));
  return (
    <div className="kp" role="img" aria-label="Kp index, measured and forecast">
      <em style={{ bottom: `calc(1rem + (100% - 1rem) * ${5 / top})` }}>storm</em>
      {bars.map((k, i) => (
        <span key={k.t} data-next={k.next || undefined} data-tone={kpTone(k.kp)} data-now={(k.next && !bars[i - 1]?.next) || undefined}
          data-tip={`Kp ${k.kp.toFixed(1).replace('.0', '')}, ${when(k.t, timeMode, now)} to ${time(k.t + 3 * HOUR, timeMode)}${k.next ? ' (forecast)' : ''}`}>
          <i style={{ height: `${Math.max(3, (k.kp / top) * 100)}%` }} />
          {startsDay(k.t, timeMode) && <b>{dayName(k.t, timeMode, now).split(' ')[0]}</b>}
        </span>
      ))}
    </div>
  );
}

export function Space({ big }: PanelProps) {
  const feed = useData((s) => s.now?.space), s = feed?.data ?? null, now = useNow(60_000), { timeMode } = useSettings();
  if (!s) return <Body feeds={[feed]}>{null}</Body>;
  return (
    <Body feeds={[feed]} className={`space${big ? ' space-big' : ''}`}>
      <div className="stats">
        <Stat label="Solar flux" value={s.sfi ? Math.round(s.sfi.value) : null} hint={s.ssn ? `sunspots ${Math.round(s.ssn.value)}` : undefined} tip="10.7 cm radio flux. Above about 120 the higher bands wake up." />
        <Stat label="Kp" value={s.kp ? s.kp.value.toFixed(s.kp.value % 1 ? 1 : 0) : null} tone={s.kp ? kpTone(s.kp.value) : undefined} hint={s.ap ? `A ${Math.round(s.ap.value)}` : undefined} tip="How disturbed the magnetic field is, 0 to 9. From 5 it is a storm." />
        <Stat label="Solar wind" value={s.wind.speed ? Math.round(s.wind.speed) : null} unit=" km/s" tone={s.wind.bz !== null && s.wind.bz < -8 ? 'watch' : undefined} hint={s.wind.bz !== null ? `Bz ${signed(s.wind.bz)} nT` : undefined} tip="When Bz points south (minus) for hours, a storm follows." />
        <Stat label="X-rays" value={s.xray?.cls ?? null} tone={s.xray ? (s.xray.flux >= 1e-4 ? 'bad' : s.xray.flux >= 1e-5 ? 'watch' : 'good') : undefined} hint={s.chance.m.length ? `M flare ${s.chance.m[0]}%` : undefined} tip="M and X class flares black out HF on the sunlit side." />
      </div>
      <KpBars s={s} now={now} big={big} />
      <Say parts={sayIt(s, now, timeMode)} />
      {big && <SpaceMore s={s} now={now} />}
    </Body>
  );
}

const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v) || 0}`;
const SCALE = [['Radio blackout', 'r', 'R'], ['Radiation storm', 's', 'S'], ['Magnetic storm', 'g', 'G']] as const;

/** What only fits when the panel is opened large. */
function SpaceMore({ s, now }: { s: SpaceWeather; now: number }) {
  const { timeMode } = useSettings(), notices = useData((d) => d.now?.notices.data ?? null);
  const speed = useMemo(() => s.windPast.map((w) => [w.t, w.speed] as const), [s.windPast]), bz = useMemo(() => s.windPast.map((w) => [w.t, w.bz] as const), [s.windPast]);
  const from = now - DAY, fast = Math.max(700, ...s.windPast.map((w) => w.speed ?? 0)), deep = Math.max(10, ...s.windPast.map((w) => Math.abs(w.bz ?? 0)));
  const at = (t: number) => { const w = nearest(s.windPast, t, HOUR); return w && `${when(w.t, timeMode, now)}\n${w.speed ? `${Math.round(w.speed)} km/s` : 'no speed'}, Bz ${w.bz !== null ? `${signed(w.bz)} nT` : 'unknown'}`; };
  return (
    <div className="columns">
      <section>
        <h3>Solar wind, last 24 hours</h3>
        {s.windPast.length < 6 && <p className="fine">The chart fills in as readings arrive.</p>}
        <Chart label="Solar wind speed over the last 24 hours" from={from} to={now} lo={250} hi={fast} axis="hours" series={[{ pts: speed, color: '--sky' }]} levels={[{ v: 500, label: 'fast: 500 km/s' }]} tip={at} />
        <Chart label="Bz over the last 24 hours" from={from} to={now} lo={-deep} hi={deep} axis="hours" series={[{ pts: bz, color: '--gold' }]} levels={[{ v: 0, label: 'Bz: south below this line feeds storms' }]} tip={at} />
      </section>
      <section>
        <h3>Chance of trouble</h3>
        <table className="table">
          <thead><tr><th /><th>Today</th><th>Tomorrow</th><th>Day after</th></tr></thead>
          <tbody>
            {([['M flare', s.chance.m], ['X flare', s.chance.x], ['Proton storm', s.chance.proton]] as const).map(([name, v]) => (
              <tr key={name}><th>{name}</th>{[0, 1, 2].map((i) => <td key={i}>{v[i] !== undefined ? `${v[i]}%` : '–'}</td>)}</tr>
            ))}
          </tbody>
        </table>
        <p className="fine">
          {SCALE.map(([name, k, letter]) => `${name} ${s.scales[k] ? `${letter}${s.scales[k]}` : s.scales[k] === null ? 'unknown' : 'none'}`).join(', ')}.
          {s.auroraPower && ` Aurora ${Math.round(s.auroraPower.north)} GW north, ${Math.round(s.auroraPower.south)} GW south.`}
          {s.absorbedMhz !== null && s.absorbedMhz >= 3 && ` Daylight absorbs up to ${s.absorbedMhz.toFixed(0)} MHz somewhere.`}
        </p>
        <h3>Notices from NOAA</h3>
        {notices?.length ? <ul className="notes">{notices.slice(0, 6).map((n) => <li key={n.id}>{n.text} <small>{ago(now - n.issued)} ago</small></li>)}</ul> : <p className="fine">None in the last 48 hours.</p>}
      </section>
    </div>
  );
}
