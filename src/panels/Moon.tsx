// Where the moon is, how good it is for bouncing signals off, and when to try.
import { useMemo, useRef } from 'react';
import type { LatLon } from '../data/types.ts';
import { useSettings, useStation } from '../data/store.ts';
import { useViewTime } from '../data/clock.ts';
import { dayName, distance, fullHours, heading, time, when, type TimeMode } from '../lib/format.ts';
import { compass, distanceKm, region } from '../lib/geo.ts';
import { emeLossDb, moonAt, moonEvents, moonPhases, moonWindows, type Moon as MoonNow, type MoonPhase } from '../lib/moon.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Chart, nearest } from '../ui/Chart.tsx';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { dyed } from '../lib/sky.ts';
import { pixelRatio, rem, useDraw, useSize } from '../ui/canvas.ts';
import './moon.css';

export const about = 'Worked out for your station from the lunar theory, good to a few hundredths of a degree. Signals bounced off the moon travel there and back, so a close moon helps: between the closest and the farthest the loss differs by about 2.3 dB. The picture shows the moon as it stands at its highest point over your station. In the list a bar runs from moonrise to moonset, bright while the moon is up at the other end too.';

const MIN = 60_000;

/** Seas and bright craters: latitude, longitude (east is right), radius in degrees, how dark (minus is bright). */
const SPOTS: [number, number, number, number][] = [
  [33, -16, 20, 0.85], [28, 18, 12, 0.95], [9, 30, 14, 1], [2, 40, 8, 0.8], [17, 59, 8.5, 1], [-4, 51, 10, 0.85], [-14, 53, 7, 0.6], [-15, 35, 6, 0.8],
  [20, -56, 19, 0.85], [5, -48, 15, 0.8], [40, -60, 12, 0.7], [-3, -42, 12, 0.65], [7, -30, 9, 0.6], [-10, -23, 9, 0.7], [-20, -16, 13, 0.75], [-24, -39, 7, 0.9],
  [13, 4, 5, 0.6], [2, 1, 4.5, 0.45], [11, -9, 5, 0.55], [57, -32, 5.5, 0.55], [58, -18, 5, 0.55], [57, -3, 5, 0.55], [56, 12, 5, 0.5], [54, 27, 5.5, 0.5], [38, 29, 6, 0.45], [44, -31, 5, 0.6],
  [51.6, -9.3, 1.8, 0.8], [-5.5, -68, 3.5, 0.8], [46, 80, 5, 0.6], [2, 86, 6, 0.6], [13, 87, 6, 0.5],
  [-43, -11, 4, -1], [10, -20, 3.2, -0.9], [8, -38, 2.6, -0.7], [24, -47.5, 2.4, -1], [16, 47, 2.2, -0.8], [-9, 61, 3, -0.4], [-43, -11, 16, -0.22],
];
const D2R = Math.PI / 180;
const BALLS = SPOTS.map(([la, lo, r, k]) => ({
  x: Math.cos(la * D2R) * Math.sin(lo * D2R), y: Math.sin(la * D2R), z: Math.cos(la * D2R) * Math.cos(lo * D2R),
  // Chords instead of angles: near enough, and a good deal faster
  near: 2 * Math.sin((r * 0.62 * D2R) / 2), far: 2 * Math.sin((r * 1.25 * D2R) / 2), k,
}));

/**
 * The near side of the moon, lit from the side the sun is on. South of the moon's
 * path it is seen the other way up.
 */
function paintMoonDisc(g: CanvasRenderingContext2D, size: number, lit: number, grows: boolean, upsideDown: boolean) {
  const n = Math.max(8, Math.round(size * pixelRatio())), r = n / 2, img = new ImageData(n, n), px = img.data;
  const lz = 2 * lit - 1, lx = (grows ? 1 : -1) * Math.sqrt(Math.max(0, 1 - lz * lz)), turn = upsideDown ? -1 : 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5 - r) / (r - 0.5), v = (r - j - 0.5) / (r - 0.5), rr = u * u + v * v, edge = (1 - Math.sqrt(rr)) * r + 0.5;
    if (edge <= 0) continue;
    const x = u * turn, y = v * turn, z = Math.sqrt(Math.max(0, 1 - rr));
    let sea = 0, shine = 0;
    for (const b of BALLS) {
      const d = Math.hypot(x - b.x, y - b.y, z - b.z);
      if (d >= b.far) continue;
      const t = Math.min(1, (b.far - d) / (b.far - b.near)), s = t * t * (3 - 2 * t) * b.k;
      if (s > 0) sea = Math.max(sea, s) + Math.min(sea, s) * 0.15; else shine -= s;
    }
    // Ragged shores and a little grain
    const grain = Math.sin(x * 23 + 5 * Math.sin(y * 17)) * Math.sin(y * 29 + 4 * Math.sin(x * 13));
    const albedo = 0.93 - 0.3 * Math.min(1, sea * (1 + 0.16 * grain)) + 0.1 * Math.min(1, shine) + 0.018 * grain;
    // The moon scatters light so that a full one is as bright at the edge as in the middle
    const toSun = Math.max(0, x * turn * lx + z * lz), light = toSun > 0 ? Math.min(1, (2 * toSun) / (toSun + Math.max(0.05, z))) ** 0.75 : 0;
    const at = (j * n + i) * 4, dark = 0.5 + 0.5 * albedo;
    [px[at], px[at + 1], px[at + 2]] = dyed([36 * dark + (238 * albedo - 36 * dark) * light, 56 * dark + (245 * albedo - 56 * dark) * light, 66 * dark + (246 * albedo - 66 * dark) * light]);
    px[at + 3] = 255 * Math.min(1, edge);
  }
  const c = new OffscreenCanvas(n, n);
  c.getContext('2d')!.putImageData(img, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(c, 0, 0, size, size);
}

function Disc({ moon, here }: { moon: MoonNow; here: LatLon }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), size = useSize(box);
  const lit = Math.round(moon.lit * 200) / 200, grows = moon.phase < 0.5, upsideDown = here.lat < moon.dec;
  useDraw(canvas, size, (g, w) => paintMoonDisc(g, w, lit, grows, upsideDown), [lit, grows, upsideDown]);
  return <div ref={box} className="moon-disc"><canvas ref={canvas} role="img" aria-label={`The moon, ${moon.name}, ${Math.round(moon.lit * 100)} percent lit`} /></div>;
}

/** Places far enough away to be worth a bounce, the farthest first. */
function partners(here: LatLon) {
  return [{ name: 'Europe', at: region('euw').anchor }, { name: 'North America', at: region('nac').anchor }]
    .map((p) => ({ ...p, km: distanceKm(here, p.at) })).filter((p) => p.km > 3500).sort((a, b) => b.km - a.km);
}

/** Closer to the sun than this, its noise covers the echoes. */
const GLARE = 12;
const down = (loss: number) => (loss < 0.05 ? 'best' : `−${loss.toFixed(1)} dB`);

/** What the distance does to the signal, in words. */
export function verdict(m: Pick<MoonNow, 'distKm' | 'sunSep'>): { good: boolean; text: string } {
  const loss = emeLossDb(m.distKm), db = `${loss.toFixed(1)} dB`;
  if (m.sunSep < GLARE) return { good: false, text: `Only ${Math.round(m.sunSep)}° from the sun: too noisy` };
  if (loss < 0.1) return { good: true, text: 'At its closest: echoes at their best' };
  if (loss < 0.35) return { good: true, text: `Close: echoes only ${db} down` };
  if (loss < 1) return { good: true, text: `Fairly close: echoes ${db} down` };
  if (loss < 1.7) return { good: false, text: `Average distance: echoes ${db} down` };
  return { good: false, text: `Far away: echoes ${db} down` };
}

type Span = { start: number; end: number };
interface Day { t: number; end: number; up: Span[]; both: Span[]; moon: MoonNow; top: number | null; phase: MoonPhase | null }

const midnight = (t: number, mode: TimeMode) => { const d = new Date(t); if (mode === 'utc') d.setUTCHours(0, 0, 0, 0); else d.setHours(0, 0, 0, 0); return d.getTime(); };

/** The coming days by the operator's calendar: when the moon is up, when it is up at the far end too, and how high it climbs. */
function daysAhead(t: number, n: number, here: LatLon, far: LatLon | null, mode: TimeMode): Day[] {
  const starts = [midnight(t, mode)];
  // A day and a half on is always the next date, also when the clocks change
  while (starts.length <= n) starts.push(midnight(starts[starts.length - 1] + 1.5 * DAY, mode));
  const from = starts[0], to = starts[n];
  const up = moonWindows(from, to, here, here, -0.57), both = far ? moonWindows(from, to, here, far, 5) : [];
  const tops = moonEvents(from, to, here).filter((e) => e.kind === 'highest'), phases = moonPhases(from, to);
  const cut = (list: Span[], a: number, b: number) => list.filter((s) => s.end > a && s.start < b).map((s) => ({ start: Math.max(a, s.start), end: Math.min(b, s.end) }));
  return starts.slice(0, n).map((a, i) => {
    const end = starts[i + 1], top = tops.find((e) => e.t >= a && e.t < end)?.t ?? null;
    return { t: a, end, up: cut(up, a, end), both: cut(both, a, end), top, moon: moonAt(top ?? (a + end) / 2, here), phase: phases.find((p) => p.t >= a && p.t < end) ?? null };
  });
}

/** The moon as a sign the size of a letter. */
function Sign({ moon, flip }: { moon: MoonNow; flip: boolean }) {
  const right = (moon.phase < 0.5) !== flip, bulge = Math.abs(1 - 2 * moon.lit).toFixed(3);
  return (
    <svg className="moon-sign" viewBox="-1.08 -1.08 2.16 2.16" aria-hidden>
      <circle r="1" /><path d={`M0-1A1 1 0 0 1 0 1A${bulge} 1 0 0 ${moon.lit < 0.5 ? 0 : 1} 0-1Z`} transform={right ? undefined : 'scale(-1 1)'} />
    </svg>
  );
}

function Days({ here, far, t, big, wide }: { here: LatLon; far: { name: string; at: LatLon } | undefined; t: number; big: boolean; wide: boolean }) {
  const { timeMode } = useSettings(), first = midnight(t, timeMode), n = big ? 14 : 10;
  const days = useMemo(() => daysAhead(first, n, here, far?.at ?? null, timeMode), [first, n, here.lat, here.lon, far?.name, timeMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const pct = (d: Day, x: number) => `${((x - d.t) / (d.end - d.t)) * 100}%`;
  const spans = (list: Span[]) => list.map((s) => `${time(s.start, timeMode)} to ${time(s.end, timeMode)}`).join(' and ');
  return (
    <section className="moon-days">
      <div className="moon-key"><h3>Moon up</h3><span><i />here</span>{far && <span><i data-both />here and in {far.name}</span>}</div>
      <Rows items={days} height={1.3} max={1.5} id={(d) => String(d.t)} render={(d) => {
        const near = d.moon.sunSep < GLARE, name = dayName(d.t + 12 * HOUR, timeMode, t);
        return (
          <div className="moon-day" data-tip={[d.phase ? `${d.phase.kind.charAt(0).toUpperCase()}${d.phase.kind.slice(1)} moon ${time(d.phase.t, timeMode)}`.replace('quarter moon', 'quarter') : `${Math.round(d.moon.lit * 100)}% lit`,
            d.up.length ? `Up ${spans(d.up)}` : 'Stays down', d.both.length && far ? `Up here and in ${far.name} ${spans(d.both)}` : null,
            d.top !== null && `Highest ${time(d.top, timeMode)}, ${Math.round(d.moon.el)}°`, verdict(d.moon).text].filter(Boolean).join('\n')}>
            <span className="moon-date">{name.charAt(0).toUpperCase() + name.slice(1)}</span><Sign moon={d.moon} flip={here.lat < d.moon.dec} />
            <div className="moon-track">
              {d.up.map((s) => <i key={s.start} style={{ left: pct(d, s.start), right: `calc(100% - ${pct(d, s.end)})` }} />)}
              {d.both.map((s) => <i key={s.start} data-both style={{ left: pct(d, s.start), right: `calc(100% - ${pct(d, s.end)})` }} />)}
              {t >= d.t && t < d.end && <u style={{ left: pct(d, t) }} />}
            </div>
            <b>{d.top !== null ? `${Math.max(0, Math.round(d.moon.el))}°` : '–'}</b><span className="moon-loss" data-good={(!near && emeLossDb(d.moon.distKm) < 0.35) || undefined}>{near ? 'near sun' : down(emeLossDb(d.moon.distKm))}</span>
          </div>
        );
      }} />
      <div className="moon-day moon-hours"><span /><span /><div>{fullHours(first, first + DAY - 1, timeMode).filter((x) => x.hour % (wide ? 3 : 6) === 0).map((x) => <span key={x.t} style={{ left: `${((x.t - first) / DAY) * 100}%` }}>{String(x.hour).padStart(2, '0')}</span>)}</div><span>highest</span><span>echoes</span></div>
    </section>
  );
}

/** Four weeks of distance as what it does to an echo: that is what the good weekends hang on. */
function Month({ t, here }: { t: number; here: LatLon }) {
  const { timeMode, units } = useSettings(), from = Math.floor(t / (6 * HOUR)) * 6 * HOUR, to = from + 28 * DAY;
  const list = useMemo(() => Array.from({ length: 113 }, (_, i) => { const x = from + i * 6 * HOUR, m = moonAt(x, here); return { t: x, loss: emeLossDb(m.distKm), m }; }), [from, here.lat, here.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const pts = useMemo(() => list.map((p) => [p.t, -p.loss] as const), [list]), best = list.reduce((a, p) => (p.loss < a.loss ? p : a));
  const glare = list.filter((p) => p.m.sunSep < GLARE);
  return (
    <section className="moon-month">
      <h3>Echo strength, next four weeks</h3>
      <Chart label={`Echoes are strongest on ${dayName(best.t, timeMode, 0)}`} from={from} to={to} lo={-2.4} hi={0} axis="days" series={[{ pts, color: '--open-3', area: true }]}
        levels={[-1, -2].map((v) => ({ v, label: `${v} dB`.replace('-', '−') }))} spans={glare.length ? [{ from: glare[0].t, to: glare[glare.length - 1].t, color: '--coral', opacity: 0.22 }] : undefined}
        marks={[{ t: best.t, v: -best.loss, label: 'closest' }, ...(glare.length ? [{ t: (glare[0].t + glare[glare.length - 1].t) / 2, v: 0, label: 'near sun', color: '--ink-2' }] : [])]}
        tip={(x) => { const p = nearest(list, x, 6 * HOUR); return p && `${dayName(p.t, timeMode, 0)}\n${distance(p.m.distKm, units)}, echoes ${down(p.loss)}\n${p.m.name}, ${Math.round(p.m.lit * 100)}%`; }} />
    </section>
  );
}

export function Moon({ big }: PanelProps) {
  const here = useStation(), { timeMode, units } = useSettings(), { t, live } = useViewTime(MIN), box = useRef<HTMLDivElement>(null), { w, h } = useSize(box);
  const m = moonAt(t, here), tenth = Math.floor(t / (10 * MIN)) * 10 * MIN, em = rem(), tall = !big && h > 12.5 * em;
  const events = useMemo(() => moonEvents(tenth, tenth + 2 * DAY, here), [tenth, here.lat, here.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const far = partners(here)[0], shared = useMemo(() => (far ? moonWindows(tenth, tenth + 2 * DAY, here, far.at, 5)[0] : undefined), [tenth, here.lat, here.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = events.find((e) => e.t > t && e.kind !== 'highest'), top = events.find((e) => e.t > t && e.kind === 'highest');
  const up = m.el > -0.6, v = verdict(m);
  return (
    <Body feeds={[]} className="moon" note={live ? `${distance(m.distKm, units)} away` : `at ${time(t, timeMode)}`}>
      <div ref={box} className="moon-in" data-big={big || undefined} data-tall={tall || undefined}>
        <Disc moon={m} here={here} />
        {/* The most useful first: lines that don't fit drop out whole, from the end */}
        <div className="moon-facts">
          <p className="moon-name"><b>{m.name.charAt(0).toUpperCase() + m.name.slice(1)}</b> <span>{Math.round(m.lit * 100)}%</span></p>
          {up ? <p className="moon-where"><b>{heading(m.az)}</b><span>{compass(m.az)}</span><b>{Math.max(0, Math.round(m.el))}°</b><span>up</span></p>
            : <p className="moon-where" data-down><b>Below the horizon</b></p>}
          <p>{next ? `${next.kind === 'rise' ? 'Rises' : 'Sets'} ${when(next.t, timeMode, t)}` : up ? 'Stays up' : 'Stays down'}</p>
          <p className="moon-verdict" data-good={v.good || undefined}>{v.text}</p>
          {far && <p>With {far.name} {!shared ? 'no window for two days' : shared.start <= tenth ? `now, until ${time(shared.end, timeMode)}` : `${when(shared.start, timeMode, t)} to ${time(shared.end, timeMode)}`}</p>}
          {top && <p>Highest {when(top.t, timeMode, t)}, {Math.round(top.el)}°</p>}
        </div>
        {big && <Month t={t} here={here} />}
        {(big || tall) && w > 0 && <Days here={here} far={far} t={t} big={big} wide={w > 36 * em} />}
      </div>
    </Body>
  );
}
