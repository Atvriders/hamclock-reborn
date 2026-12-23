import { useId, useMemo, useRef, useState } from 'react';
import type { LatLon, Pass, SatInfo } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings, useStation } from '../data/store.ts';
import { useNow, useViewTime } from '../data/clock.ts';
import { usePasses } from '../data/derive.ts';
import { dayName, heading, span, time, until, type TimeMode } from '../lib/format.ts';
import { bearingDeg, compass } from '../lib/geo.ts';
import { moonAt } from '../lib/moon.ts';
import { dopplerHz, look, passes } from '../lib/sats.ts';
import { css, darkness, skyColor } from '../lib/sky.ts';
import { DAY, subsolar, sunElevation } from '../lib/sun.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { rem, seeded, useSize } from '../ui/canvas.ts';
import './satellites.css';

export const about = 'Passes that climb above 10°, worked out for your station from AMSAT\'s orbital elements. The dome is your own compass seen from above: north at the top, east on the right, the horizon at the rim and straight up in the middle. The frequency beside a time is already corrected for Doppler shift. Dimmed satellites were not reported heard in the last 24 hours.';

const ISS = 25544, MIN = 60_000, D2R = Math.PI / 180;
const KIND = { fm: 'FM', linear: 'SSB', digital: 'data' } as const;
const WHAT = { fm: 'FM, the easy kind: a handheld and a small beam will do', linear: 'SSB and CW', digital: 'data' } as const;
/** Who gets the dome when several are up at once. */
const EASE = { fm: 0, linear: 1, digital: 2 } as const;

interface Pick { norad: number; aos: number }
/** The times shift by seconds with every new set of elements. */
const same = (a: Pass, b: Pick) => a.norad === b.norad && Math.abs(a.aos - b.aos) < 20 * MIN;
const idOf = (p: Pass) => `${p.norad}/${Math.round(p.aos / (20 * MIN))}`;
const silent = (p: Pass) => p.heard24h === 0 && p.norad !== ISS;
/** "435.610-435.670" as band plans write it, "435.610–.670", and "145.900-146.000" as "145.9–146.0" */
const range = (s: string) => {
  const [lo, hi] = s.split('-');
  if (!hi) return s;
  return lo.split('.')[0] === hi.split('.')[0] ? `${lo}–${hi.slice(hi.indexOf('.'))}` : `${lo}–${hi}`.replace(/00(?=–|$)/g, '');
};

/**
 * What to set the radio to. Only 70 cm shifts enough to matter, so that is the end
 * to follow. A single channel comes in the 5 kHz steps of an FM radio, a
 * transponder as the shift itself.
 */
function tuning(p: Pass): { way: 'up' | 'down'; at: (rate: number) => string } | null {
  const uhf = (s: string | null) => s !== null && parseFloat(s) > 300;
  const way = uhf(p.down) ? 'down' : uhf(p.up) ? 'up' : null;
  if (!way) return null;
  const [lo, hi] = p[way]!.split('-').map((s) => parseFloat(s) * 1000);
  return {
    way,
    at: (rate) => {
      const off = (dopplerHz(lo, rate) / 1000) * (way === 'up' ? -1 : 1), tenths = Math.round(off * 10) / 10 || 0;
      return hi ? `${tenths > 0 ? '+' : ''}${tenths.toFixed(1)} kHz` : ((Math.round((lo + off) / 5) * 5) / 1000).toFixed(3);
    },
  };
}

/** "Up 145.850, down 436.795", or one frequency when there is only one. */
const radio = (p: Pass): [string, string][] => (!p.up ? [['Listen on', range(p.down ?? '–')]] : !p.down || p.up === p.down ? [['On', range(p.up)]] : [['Up', range(p.up)], ['down', range(p.down)]]);

/** What a pass offers, for the tooltip. */
function tell(p: Pass, mode: TimeMode): string {
  return [
    `${p.label}: ${WHAT[p.kind]}`,
    `Rises ${time(p.aos, mode)} at ${heading(p.aosAz)} (${compass(p.aosAz)})`,
    `Highest ${time(p.tca, mode)}, ${Math.round(p.maxEl)}° up in the ${compass(p.tcaAz)}`,
    `Sets ${time(p.los, mode)} at ${heading(p.losAz)} (${compass(p.losAz)})`,
    `${radio(p).map(([word, mhz]) => `${word} ${mhz}`).join(', ')} MHz`,
    p.how,
    heard(p),
  ].filter(Boolean).join('\n');
}
const heard = (p: Pass) => p.heard24h !== null && (p.heard24h ? `${p.heard24h} ${p.heard24h === 1 ? 'report' : 'reports'} of hearing it in the last 24 hours` : 'Nobody reported hearing it in the last 24 hours');

const Credit = () => <a className="satellites-credit" href="https://www.amsat.org/" target="_blank" rel="noopener noreferrer" data-tip="Orbits and reports from AMSAT, CC BY 4.0">AMSAT</a>;

export function Satellites({ big }: PanelProps) {
  const feed = useData((s) => s.sats), sats = feed?.data ?? null, here = useStation(), { timeMode, modes } = useSettings();
  const soon = usePasses(), { t, live } = useViewTime(10_000), base = useNow(10 * MIN);
  const [chosen, setChosen] = useState<Pick | null>(null);

  // Looking ahead, the day's list would run out: work out a second day, once
  const all = useMemo(() => (live || !sats ? soon : passes(sats, here, base, base + 2 * DAY, 10)), [live, sats, soon, here.lat, here.lon, base]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = useMemo(() => all.filter((p) => p.los > t && p.aos < t + DAY), [all, t]);
  // A low pass of a packet satellite helps nobody, and one that nobody heard all day is probably off
  const good = useMemo(() => left.filter((p) => !silent(p) && (p.kind !== 'digital' || p.maxEl >= 20)
    && (!modes.length || (p.kind === 'digital' ? modes.includes('digital') : modes.includes('voice') || (p.kind === 'linear' && modes.includes('cw'))))), [left, modes]);

  const up = good.filter((p) => p.aos <= t).sort((a, b) => EASE[a.kind] - EASE[b.kind] || b.maxEl - a.maxEl);
  const shown = (chosen && left.find((p) => same(p, chosen))) || up[0] || good[0] || left[0];
  const sat = shown && sats?.find((s) => s.norad === shown.norad);
  const choose = (p: Pass) => setChosen(chosen && same(p, chosen) ? null : { norad: p.norad, aos: p.aos });

  return (
    <Body feeds={[feed]} className="satellites" note={!live ? `at ${time(t, timeMode)}` : !big && <Credit />}
      empty={!!sats && !shown && 'No satellite climbs above 10° here in the next 24 hours.'}>
      {shown && sat && (big ? (
        <div className="satellites-big">
          <div className="satellites-left">
            <Dome sat={sat} pass={shown} here={here} />
            <Head sat={sat} pass={shown} here={here} />
            <Steps sat={sat} pass={shown} here={here} every={MIN} />
          </div>
          <Table list={left} shown={shown} t={t} choose={choose} />
          <p className="satellites-source">Orbits and reports: <Credit />, CC BY 4.0</p>
        </div>
      ) : (
        <div className="satellites-in">
          <div className="satellites-left">
            <Dome sat={sat} pass={shown} here={here} />
            <Steps sat={sat} pass={shown} here={here} />
          </div>
          <div className="satellites-side">
            <Head sat={sat} pass={shown} here={here} />
            <Rows items={good.filter((p) => p !== shown)} height={1.22} max={1.4} id={idOf} className="satellites-list" render={(p) => (
              <button type="button" className="satellites-row" data-up={p.aos <= t || undefined} onClick={() => choose(p)} data-tip={`${tell(p, timeMode)}\nClick to see it on the dome`}>
                <span className="satellites-who"><b>{p.label}</b><small>{KIND[p.kind]}</small></span>
                <span className="satellites-time">{p.aos <= t ? 'up now' : time(p.aos, timeMode)}</span>
                <span className="satellites-el">{Math.round(p.maxEl)}°</span>
                <span className="satellites-min">{Math.round((p.los - p.aos) / MIN)} min</span>
              </button>
            )} />
          </div>
        </div>
      ))}
    </Body>
  );
}

/** The pass on the dome in words: when it comes and where to point, or where it is this second. */
function Head({ sat, pass: p, here }: { sat: SatInfo; pass: Pass; here: LatLon }) {
  const { t, live } = useViewTime(1000), { timeMode } = useSettings();
  const l = t >= p.aos && t < p.los ? look(sat, t, here) : null, tune = tuning(p);
  return (
    <div className="satellites-head" data-up={l ? true : undefined} data-tip={tell(p, timeMode)}>
      <span className="satellites-name"><b>{p.label}</b><small>{KIND[p.kind]}</small></span>
      <span className="satellites-when">{l ? `${span(p.los - t)} left` : p.los <= t ? 'has set' : live ? until(p.aos - t) : time(p.aos, timeMode)}</span>
      {l ? (
        <p className="satellites-now">
          <span><b>{heading(l.az)}</b> az</span><span><b>{Math.max(0, Math.round(l.el))}°</b> el</span>
          {tune && <span><b>{tune.at(l.rangeRateKmS)}</b> {tune.way}</span>}
        </p>
      ) : <p className="satellites-say">Rises {time(p.aos, timeMode)} at {heading(p.aosAz)}, {Math.round(p.maxEl)}° high</p>}
    </div>
  );
}

/** The plan for a pass: rise, highest point and set, or a line for every minute. */
function Steps({ sat, pass: p, here, every }: { sat: SatInfo; pass: Pass; here: LatLon; every?: number }) {
  const { timeMode } = useSettings();
  const { aos, tca, los } = p, tune = tuning(p);
  const rows = useMemo(() => {
    const times: [string, number][] = every
      ? [...new Set([aos, ...Array.from({ length: 60 }, (_, i) => (Math.ceil(aos / every) + i) * every).filter((x) => x < los), los])].map((x) => ['', x])
      : [['Rises', aos], ['Top', tca], ['Sets', los]];
    return times.flatMap(([name, x]) => { const l = look(sat, x, here); return l ? [{ name, x, l }] : []; });
  }, [sat, aos, tca, los, here.lat, here.lon, every]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="satellites-more">
      <p className="satellites-how">
        {radio(p).map(([word, mhz], i) => <span key={word}>{i > 0 && ', '}{word} <b>{mhz}</b></span>)} MHz. {p.how}
      </p>
      <table className="satellites-steps">
        {every && <thead><tr><th>time</th><th>az</th><th>el</th>{tune && <th>{tune.way}</th>}</tr></thead>}
        <tbody>
          {rows.map(({ name, x, l }) => (
            <tr key={x}>
              {name && <th>{name}</th>}<td>{time(x, timeMode)}</td><td>{heading(l.az)}</td>{every && <td>{Math.max(0, Math.round(l.el))}°</td>}{tune && <td>{tune.at(l.rangeRateKmS)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Everything that passes in the next 24 hours, for planning. */
function Table({ list, shown, t, choose }: { list: Pass[]; shown: Pass; t: number; choose: (p: Pass) => void }) {
  const { timeMode } = useSettings();
  return (
    <div className="satellites-table">
      <div className="heads satellites-line satellites-heads"><span>Satellite</span><span>Rises</span><span>Highest</span><span>Sets</span><span>Up, MHz</span><span>Down, MHz</span></div>
      <Rows big items={list} height={1.5} id={idOf} render={(p, i) => {
        const day = dayName(p.aos, timeMode, t), before = list[i - 1];
        return (
          <div>
            {before && day !== dayName(before.aos, timeMode, t) && <p className="satellites-day">{day.charAt(0).toUpperCase() + day.slice(1)}</p>}
            <button type="button" className="satellites-line" aria-pressed={p === shown} data-silent={silent(p) || undefined} data-up={p.aos <= t || undefined} onClick={() => choose(p)} data-tip={[p.how, heard(p)].filter(Boolean).join('\n')}>
              <span className="satellites-who"><b>{p.label}</b><small>{KIND[p.kind]}</small></span>
              <span><b>{time(p.aos, timeMode)}</b> {heading(p.aosAz)}</span>
              <span><b>{Math.round(p.maxEl)}°</b> <small>{compass(p.tcaAz)}</small></span>
              <span><b>{time(p.los, timeMode)}</b> {heading(p.losAz)}</span>
              <span>{p.up ? range(p.up) : '–'}</span><span>{p.down ? range(p.down) : '–'}</span>
            </button>
          </div>
        );
      }} />
    </div>
  );
}

/** Compass direction and height to a point on a dome of radius 1: the rim is the horizon, the middle straight up, east on the right. */
const spot = (az: number, el: number): [number, number] => {
  const d = 1 - Math.max(0, Math.min(90, el)) / 90, a = az * D2R;
  return [d * Math.sin(a), -d * Math.cos(a)];
};

/** Room for a few words near one end of the path: inside the rim and clear of the path. */
function roomFor(way: [number, number][], end: [number, number], r: number, w: number, h: number): [number, number] | null {
  let best: [number, number] | null = null, least = Infinity;
  for (let a = 0; a < 2 * Math.PI; a += Math.PI / 24) for (const d of [0.4, 0.52, 0.64, 0.76, 0.86]) {
    const x = r * d * Math.sin(a), y = r * d * Math.cos(a), far = Math.hypot(x - end[0] * r, y - end[1] * r);
    if (far >= least || Math.hypot(Math.abs(x) + w / 2, Math.abs(y) + h / 2) > r * 0.96) continue;
    if (way.some(([px, py]) => Math.abs(px * r - x) < w / 2 + h * 0.4 && Math.abs(py * r - y) < h * 0.8)) continue;
    least = far; best = [x, y];
  }
  return best;
}

/** The sky over the station with the way of one pass across it. */
function Dome({ sat, pass, here }: { sat: SatInfo; pass: Pass; here: LatLon }) {
  const box = useRef<HTMLDivElement>(null), { w } = useSize(box), em = w ? rem() : 16, { timeMode } = useSettings();
  const c = w / 2, r = Math.max(1, c - em * 0.4), gap = Math.asin(Math.min(1, (em * 0.52) / r));
  const { aos, los } = pass;
  // The way across the sky, worked out once per pass, with a mark on every full minute
  const way = useMemo(() => {
    const at = (x: number) => { const l = look(sat, x, here); return l ? spot(l.az, l.el) : null; };
    const line = Array.from({ length: 73 }, (_, i) => at(aos + ((los - aos) * i) / 72)).filter((p): p is [number, number] => p !== null);
    const minutes = Array.from({ length: Math.min(60, Math.floor(los / MIN) - Math.floor(aos / MIN)) }, (_, i) => at((Math.floor(aos / MIN) + 1 + i) * MIN)).filter((p): p is [number, number] => p !== null);
    return { line, minutes };
  }, [sat, aos, los, here.lat, here.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const { line, minutes } = way, roomy = r > em * 5;
  const labels = useMemo(() => (r < em * 3.2 || line.length < 5 ? [] : ([[line[0], aos], [line[line.length - 1], los]] as const)
    .map(([end, x]) => ({ x, at: roomFor(line, end, r, em * 2.9, em * 0.9) }))), [line, r, em, aos, los]);

  const px = ([x, y]: [number, number]) => `${(c + x * r).toFixed(1)} ${(c + y * r).toFixed(1)}`;
  const end = line[line.length - 1], before = line[line.length - 4];
  return (
    <div ref={box} className="satellites-dome">
      {w > 0 && line.length > 4 && (
        <svg width={w} height={w} role="img" aria-label={`${pass.label} rises in the ${compass(pass.aosAz)}, climbs to ${Math.round(pass.maxEl)} degrees in the ${compass(pass.tcaAz)} and sets in the ${compass(pass.losAz)}`}>
          <Sky here={here} c={c} r={r} em={em} />
          <g className="satellites-rings"><circle cx={c} cy={c} r={(r * 2) / 3} /><circle cx={c} cy={c} r={r / 3} /><path d={`M${c} ${c - r}V${c + r}M${c - r} ${c}H${c + r}`} /></g>
          {(['N', 'E', 'S', 'W'] as const).map((n, i) => {
            const a = i * 90 * D2R, from = [Math.sin(a + gap), -Math.cos(a + gap)] as [number, number], to = [Math.cos(a - gap), Math.sin(a - gap)] as [number, number];
            // Where the pass meets the rim, the letter gives way
            const taken = [line[0], end].some(([x, y]) => Math.hypot(x - Math.sin(a), y + Math.cos(a)) * r < em * 0.66);
            return (
              <g key={n}>
                <path className="satellites-rim" d={`M${px(from)}A${r} ${r} 0 0 1 ${px(to)}`} />
                {!taken && <text className="satellites-point" data-north={!i || undefined} x={c + Math.sin(a) * r} y={c - Math.cos(a) * r + em * 0.26}>{n}</text>}
              </g>
            );
          })}
          <path className="satellites-way" d={`M${line.map(px).join('L')}`} />
          {roomy && minutes.map((m, i) => <circle key={i} className="satellites-minute" cx={c + m[0] * r} cy={c + m[1] * r} r={em * 0.095} />)}
          <circle className="satellites-rise" cx={c + line[0][0] * r} cy={c + line[0][1] * r} r={em * 0.19} />
          <path className="satellites-set" d="M1.500 0-8-4.600-5.800 0-8 4.600Z" transform={`translate(${px(end).replace(' ', ',')}) rotate(${(Math.atan2(end[1] - before[1], end[0] - before[0]) / D2R).toFixed(1)}) scale(${(em / 16).toFixed(3)})`} />
          <Labels labels={labels} aos={aos} both={roomy} c={c} em={em} mode={timeMode} />
          <Bird sat={sat} pass={pass} here={here} c={c} r={r} em={em} />
        </svg>
      )}
    </div>
  );
}

/** The time at the end that matters: rising until it is up, setting from then on. With more room, both. */
function Labels({ labels, aos, both, c, em, mode }: { labels: { x: number; at: [number, number] | null }[]; aos: number; both: boolean; c: number; em: number; mode: TimeMode }) {
  const { t } = useViewTime(10_000);
  return <>{labels.map((l, i) => l.at && (both || (i === 0) === t < aos) && <text key={i} className="satellites-label" x={c + l.at[0]} y={c + l.at[1] + em * 0.28}>{time(l.x, mode)}</text>)}</>;
}

/** The satellite itself, the only thing on the dome that moves every second. */
function Bird({ sat, pass, here, c, r, em }: { sat: SatInfo; pass: Pass; here: LatLon; c: number; r: number; em: number }) {
  const { t } = useViewTime(1000), l = t >= pass.aos && t < pass.los ? look(sat, t, here) : null;
  if (!l) return null;
  const [x, y] = spot(l.az, l.el), k = em * 0.42;
  return (
    <g className="satellites-bird" transform={`translate(${(c + x * r).toFixed(1)} ${(c + y * r).toFixed(1)})`}>
      <circle r={k * 1.9} /><path d={`M0 ${-k}L${k} 0L0 ${k}L${-k} 0Z`} />
    </g>
  );
}

const STARS = (() => { const n = seeded(7); return Array.from({ length: 46 }, () => { const d = Math.sqrt(n()) * 0.96, a = n() * 2 * Math.PI; return { x: d * Math.cos(a), y: d * Math.sin(a), s: n() }; }); })();

/** Your real sky at this moment, with the sun and the moon to find your bearings by. */
function Sky({ here, c, r, em }: { here: LatLon; c: number; r: number; em: number }) {
  const { t } = useViewTime(5 * MIN), id = useId(), sun = sunElevation(t, here.lat, here.lon), sunAz = bearingDeg(here, subsolar(t)), moon = moonAt(t, here), dark = darkness(sun);
  const at = (az: number, el: number) => { const [x, y] = spot(az, el); return { cx: c + x * r, cy: c + y * r }; };
  const glow = Math.max(0, 1 - Math.abs(sun + 2) / 9);
  return (
    <>
      <radialGradient id={id} cx={c} cy={c} r={r} gradientUnits="userSpaceOnUse">
        {[1, 0.6, 0.35, 0.2, 0.12].map((h) => <stop key={h} offset={(1 - h) / 0.88} stopColor={css(skyColor(sun, h))} />)}
      </radialGradient>
      <circle className="satellites-ground" cx={c} cy={c} r={r} />
      <circle className="satellites-sky" cx={c} cy={c} r={r} fill={`url(#${id})`} />
      {glow > 0 && (
        <>
          <radialGradient id={`${id}s`} {...at(sunAz, 0)} r={r * 1.1} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor={css(skyColor(-2, 0))} stopOpacity={0.75 * glow} /><stop offset="1" stopColor={css(skyColor(-2, 0))} stopOpacity="0" /></radialGradient>
          <circle cx={c} cy={c} r={r} fill={`url(#${id}s)`} />
        </>
      )}
      {dark > 0.1 && STARS.map((s, i) => (r > em * 3 || i % 2 === 0) && <circle key={i} className="satellites-star" cx={c + s.x * r} cy={c + s.y * r} r={em * (0.03 + 0.035 * s.s ** 3)} opacity={(dark * (0.2 + 0.45 * s.s)).toFixed(2)} />)}
      {moon.el > 0 && <circle className="satellites-moon" {...at(moon.az, moon.el)} r={em * 0.27} data-tip={`The moon, ${heading(moon.az)}, ${Math.round(moon.el)}° up`} />}
      {sun > 0 && <circle className="satellites-sun" {...at(sunAz, sun)} r={em * 0.32} data-tip={`The sun, ${heading(sunAz)}, ${Math.round(sun)}° up`} />}
    </>
  );
}
