import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { HOUR, sunElevation, sunEvents } from '../lib/sun.ts';
import { fullHours, time, when } from '../lib/format.ts';
import { moonAt } from '../lib/moon.ts';
import { rem, useDraw, useSize } from '../ui/canvas.ts';
import { lift, paintMoon, paintSky, paintStation, paintSun } from './skyPicture.ts';
import { spread } from '../layout/spread.ts';
import { Clock } from './Clock.tsx';
import { DayAhead } from './DayAhead.tsx';

const DAY_AHEAD = 24 * HOUR;
const STEP = 5 * 60_000;

/**
 * The clock, and the sky that follows from it: drag along the strip and the whole
 * screen shows that moment.
 */
export function Sky() {
  const root = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), disc = useRef<HTMLCanvasElement>(null);
  const size = useSize(root);
  const here = useStation(), { timeMode, theme } = useSettings();
  const now = useNow(60_000), at = useApp((s) => s.at), look = useApp((s) => s.look);
  const [held, setHeld] = useState(false);

  const em = size.w ? rem() : 16;
  const phone = size.w < 700;
  const x0 = phone ? em * 2.2 : Math.min(em * 21.5, size.w * 0.32);
  const msPerPx = DAY_AHEAD / Math.max(1, size.w - x0 - em * 1.2);
  const from = now - x0 * msPerPx;
  // Under the horizon: the hours, and the best band to the chosen place (with its name above it on a phone)
  const horizon = Math.round(size.h - em * (phone ? 4.55 : 3.35));
  const xOf = (t: number) => (t - from) / msPerPx;

  useDraw(canvas, size, (g, w, h) => {
    paintSky(g, w, h, { here, from, msPerPx, horizon, em, moon: (t) => moonAt(t, here).el });
    paintStation(g, x0, horizon, em);
  }, [here.lat, here.lon, now, theme, horizon, x0]);

  const t = at ?? now, x = xOf(t);
  useDraw(disc, size, (g, w) => {
    // Only the sun and moon move while dragging, so they have a layer of their own
    const e = sunElevation(t, here.lat, here.lon), m = moonAt(t, here);
    g.beginPath(); g.rect(0, 0, w, horizon); g.clip();
    if (m.el > -1) paintMoon(g, x, lift(m.el, horizon, em), em * 0.42, m.phase);
    if (e > -1.5) paintSun(g, x, lift(e, horizon, em), em * 0.46, e);
  }, [here.lat, here.lon, t, x, horizon]);

  const events = useMemo(() => sunEvents(now, now + DAY_AHEAD, here.lat, here.lon).filter((e) => e.kind === 'sunrise' || e.kind === 'sunset'), [now, here.lat, here.lon]);

  const seek = (clientX: number) => {
    const box = root.current!.getBoundingClientRect();
    const raw = from + (clientX - box.left) * msPerPx, snapped = Math.round(raw / STEP) * STEP;
    look(snapped <= now + 3 * 60_000 ? null : Math.min(snapped, now + DAY_AHEAD));
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, input')) return;
    if (e.clientX - root.current!.getBoundingClientRect().left < x0 - em) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(true); seek(e.clientX);
  };
  const key = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -3 * STEP, ArrowRight: 3 * STEP, PageDown: -HOUR * 3, PageUp: HOUR * 3 }[e.key];
    if (e.key === 'Home' || e.key === 'Escape') look(null);
    else if (e.key === 'End') look(now + DAY_AHEAD);
    else if (by) { const n = Math.round(((at ?? now) + by) / STEP) * STEP; look(n <= now ? null : Math.min(n, now + DAY_AHEAD)); } else return;
    e.preventDefault();
  };

  const hours = useMemo(() => fullHours(now, now + DAY_AHEAD, timeMode), [now, timeMode]);
  const every = size.w - x0 < em * 44 ? 6 : 3;
  // "Sunrise 12:16Z" is about 6 em wide
  const places = spread(events.map((e) => xOf(e.t)), em * 6.5, x0 + em * 4, size.w - em * 4.6);

  return (<>
    {phone && <Clock />}
    <header ref={root} className="sky" data-held={held || undefined} onPointerDown={down}
      onPointerMove={(e) => held && seek(e.clientX)} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)}>
      <canvas ref={canvas} className="sky-paint" aria-hidden />
      <canvas ref={disc} className="sky-paint" aria-hidden />
      {!phone && <Clock />}
      {size.w > 0 && (
        <>
          <div className="sky-hours" aria-hidden style={{ top: horizon }}>
            {hours.map((h) => (
              <span key={h.t} data-big={h.hour % 3 === 0 || undefined} style={{ left: xOf(h.t) }}>
                {h.hour % every === 0 && xOf(h.t) < size.w - em * 1.6 && xOf(h.t) > x0 + em * 1.2 && <i>{String(h.hour).padStart(2, '0')}</i>}
              </span>
            ))}
          </div>
          {events.map((e, i) => (
            <span key={e.t} className="sky-sun" style={{ left: places[i], top: horizon }}>
              {e.kind === 'sunrise' ? 'Sunrise' : 'Sunset'} {time(e.t, timeMode)}
            </span>
          ))}
          <DayAhead from={from} msPerPx={msPerPx} x0={x0} width={size.w} horizon={horizon} em={em} phone={phone} />
          <div className="playhead" data-live={at === null || undefined} style={{ transform: `translateX(${x}px)` }}
            role="slider" tabIndex={0} aria-label="Time shown on the screen" aria-valuemin={0} aria-valuemax={1440}
            aria-valuenow={Math.round((t - now) / 60_000)} aria-valuetext={at === null ? 'now' : when(t, timeMode, now)} onKeyDown={key}>
            {at !== null && <b style={{ transform: `translateX(clamp(${-(x - x0) - em * 2}px, -50%, ${size.w - x - em * 4.5}px))` }}>{when(t, timeMode, now)}</b>}
          </div>
        </>
      )}
    </header>
  </>);
}
