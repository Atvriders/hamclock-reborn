// Is anything open above HF? The five things that can carry 6 m, 2 m and up
// beyond the horizon, each with its state and what that rests on.
import { useMemo, useRef } from 'react';
import type { BandId, BandRatings, LatLon, LocalWeather, Reception, SpaceWeather, Spot } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation, type Settings } from '../data/store.ts';
import { useViewTime } from '../data/clock.ts';
import { ago, distance, heading, mhz, time, when, type TimeMode } from '../lib/format.ts';
import { bearingDeg, compass, distanceKm, regionOf } from '../lib/geo.ts';
import { expectedRate, radiant, showers } from '../lib/meteors.ts';
import { emeLossDb, moonAt, moonWindows } from '../lib/moon.ts';
import { magneticLat } from '../lib/brief/context.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { BEYOND, farContact, type VhfBand } from '../lib/vhf.ts';
import { Chart, nearest } from '../ui/Chart.tsx';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { Reach } from '../ui/marks.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './vhf.css';

export const about = 'Sporadic E: spots and automatic reports with one end near you. Tropo: how steeply the radio density of the air falls with height, from the Open-Meteo forecast. Aurora: power measured into the polar region, by NOAA. Meteors and the moon are calculated. The squares are the same as everywhere: bright is heard, darker is by forecast or calculation, empty is closed.';

const MIN = 60_000;
// The same limits as in lib/brief/sky.ts, so that this panel and the brief agree
/** N-units per km: bent more than usual, and trapped in a duct. */
const BENT = -79, DUCT = -157;
/** Auroral power in GW it takes from this magnetic latitude on. */
const AURORA = [[56, 50], [51, 100], [46, 160]] as const;
/** Meteors an hour worth trying. */
const ENOUGH = 10;
/** A good moon: at most this much weaker than at its closest, this high, this far from the sun. */
const MOON = { loss: 0.8, el: 40, sun: 25, above: 15 };

export interface Line {
  id: 'es' | 'tropo' | 'aurora' | 'meteors' | 'moon';
  name: string;
  /** as everywhere: 0 closed, 1 maybe or later, 2 by forecast, 3 heard, 4 heard often */
  level: 0 | 1 | 2 | 3 | 4;
  /** one or two words */
  state: string;
  /** what it rests on, short enough for the smallest panel */
  proof: string;
  /** the same in full, with what to do about it */
  more: string;
  /** how we know */
  known: 'spotted' | 'heard' | 'spots and reports' | 'measured' | 'forecast' | 'calculated' | 'unknown';
  to?: LatLon & { name: string };
  band?: BandId;
}

/** Something that got through between near here and far beyond the horizon. */
interface Contact { band: VhfBand; km: number; far: LatLon; count: number; spot: Spot | null }

/** The farthest contact of the last minutes with one end near here, by spots or else by automatic receivers. */
export function contact(band: VhfBand, spots: readonly Spot[] | null, r: Reception | null, here: LatLon, now: number): Contact | null {
  const best = farContact(band, spots, here, now);
  if (best) return { band, ...best };
  const p = (r?.paths ?? []).filter((x) => x.band === band && x.pairs >= 2 && x.km >= BEYOND[band]).sort((a, b) => b.pairs - a.pairs || b.km - a.km)[0];
  return p ? { band, km: p.km, far: { lat: p.lat, lon: p.lon }, count: p.pairs, spot: null } : null;
}

/** What most likely carried it: the spotter's word, else the band and the distance. */
export function carrier(c: Contact): 'es' | 'tropo' | 'aurora' {
  const said = c.spot?.comment ?? '';
  if (/\baur/i.test(said)) return 'aurora';
  if (/<TR>|tropo/i.test(said)) return 'tropo';
  return c.band === '6m' || c.km > 1000 || /<ES>|sporadic|e-?skip/i.test(said) ? 'es' : 'tropo';
}

const label = (b: VhfBand) => b.replace('m', ' m');

/** The part of a line that a real contact fills in. */
function worked(c: Contact, here: LatLon, now: number, units: Settings['units'], minutes: number): Pick<Line, 'level' | 'state' | 'proof' | 'more' | 'known' | 'to' | 'band'> {
  const deg = bearingDeg(here, c.far), far = distance(c.km, units), s = c.spot, age = s ? ago(now - s.t) : '';
  return {
    level: c.count >= 4 ? 4 : 3, state: `${label(c.band)} open`, known: s ? 'spotted' : 'heard', band: c.band, to: { ...c.far, name: s?.call ?? `${label(c.band)} opening` },
    proof: `${compass(deg)} ${far}, ${s ? (age === 'now' ? 'just now' : `${age} ago`) : `${c.count} pairs`}`,
    more: s
      ? `${s.call} on ${mhz(s.khz)}${s.mode && !s.modeGuessed ? ` ${s.mode}` : ''} spotted ${age === 'now' ? 'just now' : `${age} ago`} over ${far}${c.count > 1 ? `, one of ${c.count} near you` : ''}. Point ${heading(deg)}, it can end within minutes.`
      : `${c.count} pairs of stations heard each other over ${far} in the last ${minutes} minutes. Point ${heading(deg)}, it can end within minutes.`,
  };
}

/** When the E layer does this at all: a long season around midsummer, a short one around midwinter. */
function season(t: number, lat: number): string {
  const d = new Date(t), day = d.getUTCMonth() * 30.4 + d.getUTCDate(), turned = (day + (lat < 0 ? 182 : 0)) % 365;
  return turned >= 130 && turned <= 230 ? 'It is the season: look again late morning and early evening.'
    : turned >= 345 || turned <= 15 ? 'The short midwinter season is on.' : `Out of season, it seldom opens before ${lat < 0 ? 'November' : 'May'}.`;
}

export function sporadicE(c: Contact | null, r: BandRatings | null, known: boolean, here: LatLon, now: number, units: Settings['units'], minutes: number): Line {
  const base = { id: 'es' as const, name: 'Sporadic E' };
  if (c) return { ...base, ...worked(c, here, now, units, minutes) };
  const g = regionOf(here.lat, here.lon), side = ['euw', 'eue'].includes(g) ? 'Europe' : ['nae', 'nac', 'naw', 'car'].includes(g) ? 'North America' : null;
  const rated = (r?.vhf ?? []).filter((v) => side && /^e-?skip/i.test(v.name) && v.name.includes(side)), up = rated.find((v) => !/closed/i.test(v.state));
  if (up) return { ...base, level: 1, state: 'Possible', known: 'measured', proof: `HamQSL: ${up.state}`, more: `HamQSL reports "${up.state}" for ${side}, but nothing has been spotted near you yet. Listen on 50.313 and 50.110.` };
  if (!known) return { ...base, level: 0, state: 'Unknown', known: 'unknown', proof: 'no spots to go by', more: 'No spots and no reports are coming in at the moment.' };
  return {
    ...base, level: 0, state: 'Closed', known: 'spots and reports', proof: 'no 6 m spots near you',
    more: `Nothing on 6 m within ${units === 'imperial' ? '500 mi' : '800 km'} of you in the last 20 minutes${rated.length ? `, and HamQSL rates ${side} closed` : ''}. ${season(now, here.lat)}`,
  };
}

type Hours = LocalWeather['tropo'];
/** The first stretch of hours that passes, as [first, last]. */
function stretch<T>(list: readonly T[], ok: (x: T) => boolean): [number, number] | null {
  const a = list.findIndex(ok);
  if (a < 0) return null;
  let b = a;
  while (b + 1 < list.length && ok(list[b + 1])) b++;
  return [a, b];
}

export function tropo(all: Hours | null, c: Contact | null, t: number, here: LatLon, now: number, units: Settings['units'], mode: TimeMode, minutes: number): Line {
  const base = { id: 'tropo' as const, name: 'Tropo' };
  if (c) return { ...base, ...worked(c, here, now, units, minutes) };
  const hours = (all ?? []).filter((h) => h.t > t - HOUR && h.t < t + DAY && Number.isFinite(h.gradient));
  if (!hours.length) return { ...base, level: 0, state: 'Unknown', known: 'unknown', proof: 'no weather forecast', more: 'The weather forecast this is worked out from is missing.' };
  const top = hours.reduce((a, b) => (b.gradient < a.gradient ? b : a)), duct = stretch(hours, (h) => h.gradient < DUCT), figure = `${top.gradient} N/km`;
  if (duct) {
    const start = hours[duct[0]].t, end = hours[duct[1]].t + HOUR, on = start <= t;
    return {
      ...base, level: on ? 2 : 1, state: on ? 'Ducting' : 'Later', known: 'forecast', band: '2m', proof: on ? `until ${time(end, mode)}, ${figure}` : `duct from ${time(start, mode)}`,
      more: `A layer of air traps 2 m and up near the ground ${on ? 'now, until' : `from ${time(start, mode)} to`} about ${time(end, mode)} (${figure}). Look for stations and beacons beyond ${distance(units === 'imperial' ? 483 : 500, units)}.`,
    };
  }
  const at = `${figure} at ${time(top.t, mode)}`;
  return top.gradient < BENT
    ? { ...base, level: 1, state: 'Better', known: 'forecast', proof: at, more: `VHF bends further than usual, most of all around ${time(top.t, mode)} (${figure}). It takes ${DUCT} for a duct.` }
    : { ...base, level: 0, state: 'Normal', known: 'forecast', proof: at, more: `Ordinary range for the next 24 hours. The steepest is ${at}; below ${BENT} it reaches further, below ${DUCT} it ducts.` };
}

export function aurora(p: SpaceWeather['auroraPower'], c: Contact | null, here: LatLon, now: number, units: Settings['units'], minutes: number): Line {
  const base = { id: 'aurora' as const, name: 'Aurora' };
  if (c) return { ...base, ...worked(c, here, now, units, minutes) };
  const lat = magneticLat(here), need = AURORA.find(([from]) => Math.abs(lat) >= from)?.[1], pole = lat >= 0 ? 'north' : 'south';
  if (!p || now - p.at > 3 * HOUR) return { ...base, level: 0, state: 'Unknown', known: 'unknown', proof: 'no reading', more: 'NOAA gives no current reading of the aurora\'s power.' };
  const gw = Math.round(lat >= 0 ? p.north : p.south);
  if (!need) return { ...base, level: 0, state: 'Out of reach', known: 'measured', proof: `${gw} GW, too far away`, more: `Your station is too far from the ${pole} magnetic pole for aurora contacts, whatever its power (${gw} GW now).` };
  if (gw >= need) return { ...base, level: 3, state: 'On', known: 'measured', band: '6m', proof: `${gw} GW, point ${pole}`, more: `Auroral power is ${gw} GW, enough for your latitude. Point ${pole} on 6 m or 2 m and use CW, as voices turn hoarse.` };
  const near = gw >= 0.6 * need;
  return {
    ...base, level: near ? 1 : 0, state: near ? 'Close' : 'Quiet', known: 'measured', proof: `${gw} GW, needs ${need} here`,
    more: `Auroral power is ${gw} GW. At your latitude it takes about ${need} before it bounces 6 m and 2 m signals${near ? ', so keep an eye on it' : ''}.`,
  };
}

const HOURS = Array.from({ length: 24 }, (_, i) => i * HOUR);
/** The strongest shower of the next 24 hours, hour by hour. */
export function bestShower(t: number, here: LatLon) {
  const from = Math.floor(t / HOUR) * HOUR;
  return showers(t, t + DAY).map((s) => {
    const hours = HOURS.map((x) => ({ t: from + x, rate: expectedRate(s, from + x, here), up: radiant(s, from + x, here).el }));
    return { s, hours, top: hours.reduce((a, b) => (b.rate > a.rate ? b : a)) };
  }).sort((a, b) => b.top.rate - a.top.rate)[0] ?? null;
}

export function meteors(best: ReturnType<typeof bestShower>, t: number, mode: TimeMode): Line {
  const base = { id: 'meteors' as const, name: 'Meteors', known: 'calculated' as const };
  if (!best || best.top.rate < 1) return { ...base, level: 0, state: 'Few', proof: 'no shower now', more: 'No shower is active. A few random meteors an hour help MSK144 between midnight and mid-morning.' };
  const { s, hours, top } = best, rate = Math.round(top.rate), name = s.name, peak = time(top.t, mode);
  const good = stretch(hours, (h) => h.rate >= Math.max(ENOUGH, top.rate * 0.5) && h.up >= 15);
  if (!good) return { ...base, level: 0, state: 'Few', proof: `${name} ${rate}/h at ${peak}`, more: `${name}: at best ${rate} an hour, near ${peak}. It takes ${ENOUGH} or more to be worth the effort.` };
  const start = hours[good[0]].t, end = hours[good[1]].t + HOUR, on = start <= t;
  return {
    ...base, level: on ? 2 : 1, state: on ? 'Good' : 'Later', proof: on ? `${name} ${rate}/h to ${time(end, mode)}` : `${name} from ${time(start, mode)}`,
    more: `${name} ${on ? 'until' : `from ${time(start, mode)} to`} ${time(end, mode)}: about ${rate} an hour at best, near ${peak} with the radiant ${Math.round(top.up)}° up. Try MSK144 on 6 m and 2 m.`,
  };
}

export function moon(t: number, here: LatLon, mode: TimeMode): Line {
  const base = { id: 'moon' as const, name: 'Moon', known: 'calculated' as const };
  const w = moonWindows(t, t + DAY, here, here, MOON.above).find((x) => x.end - x.start > HOUR);
  if (!w) return { ...base, level: 0, state: 'Low', proof: `below ${MOON.above}° all day`, more: `The moon stays below ${MOON.above}° for the next 24 hours, where the ground is noisy.` };
  let top = moonAt((w.start + w.end) / 2, here), topAt = (w.start + w.end) / 2;
  for (let x = w.start; x <= w.end; x += HOUR / 2) { const m = moonAt(x, here); if (m.el > top.el) { top = m; topAt = x; } }
  const loss = emeLossDb(top.distKm), on = w.start <= t, dB = `${loss.toFixed(1)} dB`, near = loss < 0.05, span = on ? `until ${time(w.end, mode)}` : `from ${time(w.start, mode)}`;
  const high = `${Math.round(top.el)}° up ${Math.abs(topAt - t) < 10 * MIN ? 'now' : `at ${time(topAt, mode)}`}`;
  if (loss <= MOON.loss && top.el >= MOON.el && top.sunSep >= MOON.sun) {
    return {
      ...base, level: on ? 2 : 1, state: on ? 'Good' : 'Later', band: '2m', proof: near ? `${span}, at its closest` : `${span}, −${dB}`,
      more: `Good for moon-bounce ${on ? span : `from ${time(w.start, mode)} to ${time(w.end, mode)}`}: ${high} and ${near ? 'as close as it gets' : `echoes only ${dB} weaker than at its closest`}. Try 2 m CW or Q65.`,
    };
  }
  const why = top.sunSep < MOON.sun ? ['Near sun', `${Math.round(top.sunSep)}° from the sun`, `only ${Math.round(top.sunSep)}° from the sun, whose noise covers the echoes`]
    : top.el < MOON.el ? ['Low', `highest ${Math.round(top.el)}° at ${time(topAt, mode)}`, `at most ${high}`]
      : ['Far', `−${dB}, ${on ? 'up ' : ''}${span}`, `${high}, but its echoes are ${dB} weaker than at its closest`];
  return { ...base, level: 0, state: why[0], proof: why[1], more: `Not a good moon-bounce day: the moon is ${why[2]}.` };
}

export function Vhf({ big }: PanelProps) {
  const bundle = useData((s) => s.spots), space = useData((s) => s.now?.space), rated = useData((s) => s.now?.ratings.data ?? null);
  const weather = useData((s) => s.weather), reception = useData((s) => s.reception), here = useStation();
  const { t, now, live } = useViewTime(MIN), { units, timeMode } = useSettings(), step = Math.floor(t / (10 * MIN)) * 10 * MIN;
  const box = useRef<HTMLDivElement>(null), { h } = useSize(box), room = h / rem();

  const spots = bundle?.spots.data ?? null, heard = reception?.data ?? null, air = weather?.data?.tropo ?? null, power = space?.data?.auroraPower ?? null;
  const shower = useMemo(() => bestShower(step, here), [step, here]), luna = useMemo(() => moon(t, here, timeMode), [t, here, timeMode]);
  const lines = useMemo(() => {
    const got = (['2m', '6m'] as const).map((b) => contact(b, spots, heard, here, now)).filter((c): c is Contact => c !== null), by = (id: string) => got.find((c) => carrier(c) === id) ?? null;
    const minutes = heard?.minutes ?? 30;
    return [
      sporadicE(by('es'), rated, spots !== null || heard !== null, here, now, units, minutes), tropo(air, by('tropo'), t, here, now, units, timeMode, minutes),
      aurora(power, by('aurora'), here, now, units, minutes), meteors(shower, t, timeMode), luna,
    ].sort((a, b) => b.level - a.level);
  }, [spots, heard, air, power, rated, shower, luna, here, now, t, units, timeMode]);

  // With room to spare, first what to do about the open ones, then the curve
  const open = lines.filter((l) => l.level >= 2).length, told = !big && room > 6.6 + 2.3 * Math.max(1, open), used = 6.6 + (told ? 2.3 * open : 0);
  const curve = !big && air !== null && air.length > 6 && room > used + 4.5;
  return (
    <Body feeds={[bundle?.spots, space, weather]} className="vhf">
      <div ref={box} className="vhf-in" data-curve={curve || undefined} data-big={big || undefined}>
        <ul className="vhf-lines">{lines.map((l) => <li key={l.id} data-told={(big || (told && l.level >= 2)) || undefined}><OneLine l={l} full={big} told={told && l.level >= 2} /></li>)}</ul>
        {curve && <Curve hours={air} t={t} live={live} />}
        {big && <More hours={air} t={t} live={live} shower={shower} now={now} />}
      </div>
      {big && <Elsewhere rated={rated} spots={spots} now={now} />}
    </Body>
  );
}

function OneLine({ l, full, told }: { l: Line; full: boolean; told: boolean }) {
  const aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand), to = l.to;
  const inside = (
    <>
      <Reach level={l.level} /><b>{l.name}</b><span className="vhf-state" data-open={l.level >= 2 || undefined}>{l.state}</span>
      {full ? <small>{l.known}</small> : <span className="vhf-proof">{l.proof}</span>}
      {(full || told) && <p>{l.more}</p>}
    </>
  );
  const tip = full ? undefined : `${told ? '' : l.more}${l.known === 'unknown' ? '' : `${told ? '' : '\n'}From ${l.known === 'spotted' ? 'spots' : l.known === 'heard' ? 'automatic reports' : l.known === 'measured' ? 'measurements' : l.known === 'calculated' ? 'a calculation' : l.known === 'forecast' ? 'the forecast' : l.known}`}`;
  if (!to) return <div className="vhf-line" data-tip={tip || undefined}>{inside}</div>;
  return (
    <button type="button" className="vhf-line" data-tip={tip || undefined} onClick={() => { aim({ ...to, region: regionOf(to.lat, to.lon) }); if (l.band === '6m') pick('6m'); }}>{inside}</button>
  );
}

/** The gradient upside down, so that up is good. */
function Curve({ hours, t, live }: { hours: Hours; t: number; live: boolean }) {
  const { timeMode } = useSettings(), pts = useMemo(() => hours.map((h) => [h.t, -h.gradient] as const), [hours]);
  const ducts = hours.filter((h) => h.gradient < DUCT).map((h) => ({ from: h.t, to: h.t + HOUR, color: '--open-2', opacity: 0.35 }));
  return (
    <div className="vhf-curve">
      <h3>Tropo, next 24 hours</h3>
      <Chart label="Forecast bending of VHF signals over the next 24 hours" from={hours[0].t} to={hours[hours.length - 1].t} lo={0} hi={Math.max(200, ...pts.map((p) => p[1] + 25))} axis="hours"
        series={[{ pts, area: true }]} levels={[{ v: -BENT, label: 'reaches further' }, { v: -DUCT, label: 'ducting' }]} spans={ducts} now={live ? undefined : t}
        tip={(x) => { const h = nearest(hours, x, HOUR); return h && `${time(h.t, timeMode)}: ${h.gradient} N-units per km\n${h.gradient < DUCT ? 'Ducting' : h.gradient < BENT ? 'Bends further than usual' : 'Normal'}, by forecast`; }} />
    </div>
  );
}

function More({ hours, t, live, shower, now }: { hours: Hours | null; t: number; live: boolean; shower: ReturnType<typeof bestShower>; now: number }) {
  const { timeMode } = useSettings(), rates = useMemo(() => (shower?.hours ?? []).map((h) => [h.t, h.rate] as const), [shower]);
  return (
    <div className="vhf-charts">
      {hours && hours.length > 6 && <Curve hours={hours} t={t} live={live} />}
      {shower && shower.top.rate >= 1 && (
        <div className="vhf-curve">
          <h3>{shower.s.name}, meteors an hour</h3>
          <Chart label={`Expected meteors an hour from the ${shower.s.name}`} from={shower.hours[0].t} to={shower.hours[23].t} lo={0} hi={Math.max(20, shower.top.rate * 1.25)} axis="hours"
            series={[{ pts: rates, area: true, color: '--gold' }]} levels={[{ v: ENOUGH, label: 'worth trying' }]}
            tip={(x) => { const h = nearest(shower.hours, x, HOUR); return h && `${when(h.t, timeMode, now)}: about ${Math.round(h.rate)} an hour, radiant ${Math.round(h.up)}° up`; }} />
        </div>
      )}
    </div>
  );
}

/** What goes on above HF in the rest of the world. */
function Elsewhere({ rated, spots, now }: { rated: BandRatings | null; spots: Spot[] | null; now: number }) {
  const { units } = useSettings(), list = (spots ?? []).filter((s) => s.band === '6m' || s.band === '2m').slice(0, 12);
  const between = (s: Spot) => (s.lat !== null && s.lon !== null && s.byLat !== null && s.byLon !== null ? distance(distanceKm({ lat: s.lat, lon: s.lon }, { lat: s.byLat, lon: s.byLon }), units) : '–');
  return (
    <div className="columns">
      <section>
        <h3>6 m and 2 m spots anywhere, last hour</h3>
        {list.length ? (
          <table className="table"><tbody>
            {list.map((s) => <tr key={s.id}><th>{s.call}</th><td>{mhz(s.khz)}</td><td className="vhf-place">{s.entity ?? '–'}</td><td>{between(s)}</td><td>{ago(now - s.t)}</td></tr>)}
          </tbody></table>
        ) : <p className="fine">None in the last hour.</p>}
      </section>
      <section>
        <h3>HamQSL's ratings</h3>
        {rated?.vhf.length ? <table className="table"><tbody>{rated.vhf.map((v) => <tr key={v.name}><th>{v.name.replace('E-Skip', 'Sporadic E,').replace('VHF Aurora', 'Aurora,')}</th><td>{v.state}</td></tr>)}</tbody></table> : <p className="fine">Nothing at the moment.</p>}
      </section>
    </div>
  );
}
