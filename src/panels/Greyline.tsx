import { useMemo, useRef } from 'react';
import type { BandId, LatLon, Openness, Reception, RegionId } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useViewTime } from '../data/clock.ts';
import { bandLabel, useForecast } from '../data/derive.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { distance, fullHours, heading, span, time, until, when } from '../lib/format.ts';
import { bearingDeg, distanceKm, REGIONS } from '../lib/geo.ts';
import { bandStates, bestMhz, type Forecast } from '../lib/prop.ts';
import { heardAt, heardNow } from '../lib/reception.ts';
import { css, natural, skyColor, skyStrip } from '../lib/sky.ts';
import { DAY, GREY_HI, GREY_LO, greylineWindows, HOUR, sharedNight, subsolar, sunElevation, sunEvents } from '../lib/sun.ts';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { Reach } from '../ui/marks.tsx';
import { rem, token, useDraw, useSize } from '../ui/canvas.ts';
import './greyline.css';

export const about = 'While the sun is within a few degrees of the horizon the layer that swallows the low bands is thin, and the one that carries them is still charged. That lasts about half an hour either side of sunrise and sunset. Listed are the far regions whose middle has the sun just as low at the same moment. Below them: when it is dark both here and there, which is what 160, 80 and 40 m need to go far. A dot means that the region was really heard on a low band at that hour yesterday; the band named is the forecast\'s choice.';

const MIN = 60_000;
const LOW: BandId[] = ['160m', '80m', '40m', '30m'];
/** Closer than this everybody has the same sunset, which is no news. */
const FAR_KM = 2500;

interface Part {
  /** null where the sun only comes near the horizon without crossing it */
  kind: 'sunrise' | 'sunset' | null;
  at: number; start: number; end: number; on: boolean;
}

/** The next two times the station is on the greyline, the running one first. */
function parts(t: number, here: LatLon): Part[] {
  const from = t - 3 * HOUR, to = t + 27 * HOUR;
  const events = sunEvents(from, to, here.lat, here.lon).filter((e) => e.kind === 'sunrise' || e.kind === 'sunset');
  return greylineWindows(from, to, here.lat, here.lon).filter((w) => w.end > t).slice(0, 2).map((w) => {
    const e = events.find((x) => x.t >= w.start && x.t <= w.end && x.kind === w.kind) ?? events.find((x) => x.t >= w.start && x.t <= w.end);
    return { kind: (e?.kind ?? null) as Part['kind'], at: e?.t ?? (w.start + w.end) / 2, start: w.start, end: w.end, on: w.start <= t };
  });
}

interface Shared {
  region: RegionId; name: string; short: string; km: number; deg: number; sun: number; rising: boolean;
  bands: { id: BandId; state: Openness; pairs: number }[];
  pick: { id: BandId; state: Openness } | null;
  level: number;
}

/** Far regions with the sun as low as here at one moment, and what the low bands do. */
function sharing(f: Forecast | null, r: Reception | null, here: LatLon, t: number, low: BandId[], now: boolean): Shared[] {
  const heard = r ? (now ? heardNow(r) : heardAt(r, t)) : [];
  return REGIONS.flatMap((g): Shared[] => {
    const a = g.anchor, sun = sunElevation(t, a.lat, a.lon), km = distanceKm(here, a);
    if (sun < GREY_LO || sun > GREY_HI || km < FAR_KM) return [];
    const p = f && t <= f.to + HOUR ? f.path(here, a, t) : null, states = p ? bandStates(p) : null;
    const bands = low.map((id) => ({ id, state: states?.[id] ?? 'closed' as Openness, pairs: heard.find((h) => h.band === id && h.region === g.id)?.pairs ?? 0 }));
    const near = (id: BandId) => (p ? Math.abs(Math.log(bandInfo(id).khz / 1000 / bestMhz(p))) : 0);
    const pick = (['best', 'open', 'maybe'] as Openness[]).flatMap((s) => bands.filter((b) => b.state === s).sort((x, y) => near(x.id) - near(y.id)))[0] ?? null;
    return [{
      region: g.id, name: g.name, short: g.short, km, deg: bearingDeg(here, a), sun, rising: sunElevation(t + MIN, a.lat, a.lon) > sun, bands, pick,
      level: !pick ? 0 : pick.state === 'maybe' ? 1 : now && (heard.find((h) => h.band === pick.id && h.region === g.id)?.pairs ?? 0) >= 2 ? 3 : 2,
    }];
  }).sort((a, b) => b.level - a.level || b.km - a.km);
}

interface Night { region: RegionId; name: string; short: string; anchor: LatLon; km: number; deg: number; spans: { start: number; end: number }[]; heard: { t: number; id: BandId }[]; pick: Shared['pick'] }

/** Where it is dark together with us in the next 24 hours, and which low band goes there then. */
function nights(f: Forecast | null, r: Reception | null, here: LatLon, from: number, low: BandId[]): Night[] {
  return REGIONS.flatMap((g): Night[] => {
    const km = distanceKm(here, g.anchor), spans = sharedNight(here, g.anchor, from, from + DAY).filter((s) => s.end - s.start >= HOUR / 2);
    if (km < FAR_KM || !spans.length) return [];
    const heard = (r?.past ?? []).filter((p) => p.region === g.id && p.pairs >= 2 && low.includes(p.band)).map((p) => {
      let t = p.t + HOUR / 2; while (t < from) t += DAY;
      return { t, id: p.band };
    });
    const long = spans.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a)), mid = (long.start + long.end) / 2;
    const p = f && mid <= f.to + HOUR ? f.path(here, g.anchor, mid) : null, states = p ? bandStates(p) : null;
    const id = states ? (['best', 'open', 'maybe'] as Openness[]).flatMap((s) => low.filter((b) => states[b] === s).reverse())[0] : undefined;
    return [{ region: g.id, name: g.name, short: g.short, anchor: g.anchor, km, deg: bearingDeg(here, g.anchor), spans, heard, pick: id ? { id, state: states![id] } : null }];
  });
}

export function Greyline({ big }: PanelProps) {
  const here = useStation(), { timeMode, bands } = useSettings(), f = useForecast(), r = useData((s) => s.reception?.data ?? null);
  const { t, live } = useViewTime(MIN), box = useRef<HTMLDivElement>(null), { h } = useSize(box);
  const list = useMemo(() => parts(t, here), [t, here.lat, here.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const low = useMemo(() => { const mine = LOW.filter((b) => !bands.length || bands.includes(b)); return mine.length ? mine : LOW; }, [bands]);
  const five = Math.floor(t / (5 * MIN)) * 5 * MIN;
  const halves = useMemo(() => list.map((p) => ({ p, who: sharing(f, r, here, p.on ? five : p.at, low, p.on && live) })),
    [list, f, r, here.lat, here.lon, five, low, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const dark = useMemo(() => nights(f, r, here, five, low), [f, r, here.lat, here.lon, five, low]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whole rows only; what is left below them goes to the night chart if that makes sense
  const room = h / rem(), rows = Math.max(1, Math.floor((room - 3.75) / 1.25)), used = 3.75 + 1.25 * (1 + Math.max(1, ...halves.map((x) => x.who.length)));
  const more = Math.floor((room - used - 4.4) / 1.3);
  return (
    <Body feeds={[]} className="greyline" note={live ? undefined : `at ${time(t, timeMode)}`} empty={!list.length && (sunElevation(t, here.lat, here.lon) > 0 ? 'The sun does not set here today, so there is no greyline.' : 'The sun stays far below the horizon today, so there is no greyline.')}>
      <div ref={box} className="greyline-in" data-big={big || undefined}>
        <div className="greyline-halves">{halves.map(({ p, who }) => <Half key={p.kind ?? 'near'} part={p} who={who} rows={rows} t={t} live={live} here={here} f={f} />)}</div>
        {more >= 3 && dark.length > 0 && <Nights list={dark} rows={more} from={five} now={t} here={here} />}
      </div>
    </Body>
  );
}

function Half({ part: p, who, rows, t, live, here, f }: { part: Part; who: Shared[]; rows: number; t: number; live: boolean; here: LatLon; f: Forecast | null }) {
  const { timeMode, units } = useSettings(), aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand);
  const along = (bearingDeg(here, subsolar(p.at)) + 90) % 180;
  const name = p.kind === 'sunrise' ? 'Sunrise' : p.kind === 'sunset' ? 'Sunset' : 'Twilight';
  return (
    <section className="greyline-part" data-on={p.on || undefined}>
      <header className="greyline-top" data-tip={`The line between day and night runs ${heading(along)} and ${heading(along + 180)} from here`}>
        <Horizon part={p} t={t} here={here} />
        <h3>{name} {time(p.at, timeMode)}</h3>
        <p>{p.on ? `now, ${span(p.end - t)} left` : live ? until(p.at - t) : when(p.at, timeMode, t)}</p>
      </header>
      <ul className="greyline-who">
        {who.slice(0, rows).map((x) => (
          <li key={x.region}>
            <button type="button" className="greyline-row" onClick={() => { const g = REGIONS.find((y) => y.id === x.region)!; aim({ ...g.anchor, name: g.name, region: g.id }); if (x.pick) pick(x.pick.id); }}
              data-tip={[x.name, `${distance(x.km, units)} at ${heading(x.deg)}`, `${x.rising ? 'Sunrise' : 'Sunset'} there: the sun is ${Math.abs(Math.round(x.sun))}° ${x.sun < 0 ? 'below' : 'above'} the horizon`,
                f ? `Forecast: ${x.bands.map((b) => `${bandLabel(b.id)} ${{ best: 'best', open: 'open', maybe: 'on the edge', closed: 'closed' }[b.state]}`).join(', ')}` : 'No forecast'].join('\n')}>
              <Reach level={x.level} /><span className="greyline-name">{x.short}</span><span className="greyline-dir">{heading(x.deg)}</span><b>{x.pick ? bandLabel(x.pick.id) : '–'}</b>
            </button>
          </li>
        ))}
        {!who.length && <li className="greyline-none">No far region shares it</li>}
        {rows > Math.max(1, who.length) && <li className="greyline-along">The line runs {heading(along)} and {heading(along + 180)}</li>}
      </ul>
    </section>
  );
}

/** The low bands need the dark at both ends: when each region has it together with us. */
function Nights({ list, rows, from, now, here }: { list: Night[]; rows: number; from: number; now: number; here: LatLon }) {
  const { timeMode, units } = useSettings(), aim = useApp((s) => s.aim), pick = useApp((s) => s.pickBand), look = useApp((s) => s.look);
  const pct = (t: number) => `${((t - from) / DAY) * 100}%`;
  const shown = [...list].sort((a, b) => b.heard.length - a.heard.length || b.km - a.km).slice(0, rows).sort((a, b) => a.spans[0].start - b.spans[0].start || a.spans[0].end - b.spans[0].end);
  return (
    <section className="nights">
      <h3>Dark at both ends</h3>
      <div className="nights-row"><span>Your sky</span><span /><div className="nights-sky" style={{ background: skyStrip(from, here.lat, here.lon) }} /><span /><span /></div>
      {shown.map((n) => (
        <button key={n.region} type="button" className="nights-row" onClick={() => { aim({ ...n.anchor, name: n.name, region: n.region }); if (n.pick) pick(n.pick.id); if (n.spans[0].start > now) look(n.spans[0].start); }}
          data-tip={[`${n.name}, ${distance(n.km, units)} at ${heading(n.deg)}`, `Dark at both ends ${n.spans.map((s) => `${time(s.start, timeMode)} to ${time(s.end, timeMode)}`).join(' and ')}`,
            n.heard.length ? `Dots: heard on ${[...new Set(n.heard.map((x) => x.id))].sort((a, b) => parseInt(b) - parseInt(a)).map(bandLabel).join(', ')} at that hour yesterday` : 'Not heard on the low bands yesterday',
            n.pick && `${bandLabel(n.pick.id)} ${n.pick.state === 'maybe' ? 'might' : 'should'} carry in the middle of it`].filter(Boolean).join('\n')}>
          <span>{n.short}</span><span className="greyline-dir">{heading(n.deg)}</span>
          <div className="nights-track">
            <em style={{ background: skyStrip(from, n.anchor.lat, n.anchor.lon) }} />
            {n.spans.map((s) => <i key={s.start} style={{ left: pct(s.start), width: `${((s.end - s.start) / DAY) * 100}%` }} />)}
            {[...new Set(n.heard.map((x) => x.t))].map((x) => <u key={x} style={{ left: pct(x) }} />)}
          </div>
          <span className="nights-when">{time(n.spans[0].start, timeMode)} to {time(n.spans[0].end, timeMode)}</span>
          <b>{n.pick ? bandLabel(n.pick.id) : '–'}</b>
        </button>
      ))}
      <div className="nights-row nights-hours"><span /><span /><div>{fullHours(from, from + DAY - 1, timeMode).filter((x) => x.hour % 3 === 0).map((x) => <span key={x.t} style={{ left: pct(x.t) }}>{String(x.hour).padStart(2, '0')}</span>)}</div><span /><span /></div>
    </section>
  );
}

/** The sky over the station through the window: time runs to the right, the sun is where it stands now. */
function Horizon({ part: p, t, here }: { part: Part; t: number; here: LatLon }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), size = useSize(box);
  const at = p.on ? t : p.at;
  useDraw(canvas, size, (g, w, h) => {
    const from = p.start - 5 * MIN, to = p.end + 5 * MIN, ground = h * 0.78, em = rem(), x = (m: number) => ((m - from) / (to - from)) * w;
    for (let i = 0; i < w; i += 3) {
      const e = sunElevation(from + (i / w) * (to - from), here.lat, here.lon), c = g.createLinearGradient(0, ground, 0, 0);
      for (const k of [0, 0.15, 0.3, 0.6, 1]) c.addColorStop(k, css(skyColor(e, k)));
      g.fillStyle = c; g.fillRect(i, 0, 3.5, h);
    }
    const y = (e: number) => ground - (e / 7) * ground * 0.8;
    g.fillStyle = natural('#ffd28a'); g.beginPath(); g.arc(x(at), y(sunElevation(at, here.lat, here.lon)), em * 0.34, 0, 7); g.fill();
    g.fillStyle = token('--chip'); g.fillRect(0, ground, w, h - ground);
  }, [p.start, p.end, at, here.lat, here.lon]);
  return <div ref={box} className="greyline-sky"><canvas ref={canvas} aria-hidden /></div>;
}
