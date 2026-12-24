import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { BandId, Contact, LatLon, Spot } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow, useViewTime } from '../data/clock.ts';
import { useTheme } from '../data/theme.ts';
import { trueNow } from '../data/api.ts';
import { TABLE_BANDS, useDx, usePasses, usePlainForecast, useTable, useTarget, type RegionRow } from '../data/derive.ts';
import { bearingDeg, distanceKm, latLonToGrid, region, regionOf } from '../lib/geo.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { ago, distance, heading, mhz } from '../lib/format.ts';
import { places, type Place } from '../lib/log.ts';
import { aimAt, describeContact } from '../data/log.ts';
import { footprintKm, position } from '../lib/sats.ts';
import { fit, pixelRatio, rem, token, useFontsReady, useRevived } from '../ui/canvas.ts';
import { showTip } from '../ui/Tip.tsx';
import { loadAtlas, type Atlas } from './atlas.ts';
import { coverage } from './coverage.ts';
import { makeRaster, paintMoment, paintPath, paintPulse, paintRing, paintStill, lost, sprite, type Raster, type Still } from './paint.ts';
import { layLog, paintLog, paintName } from './paintLog.ts';
import { makeView, type Box, type Camera, type View } from './view.ts';
import { overlap, placeNames, RegionLabels } from './RegionLabels.tsx';
import { LogBands, LogSigns, MapBar, ReachBands, ReachSigns } from './MapBar.tsx';
import { geoCircle } from 'd3-geo';

/** The band most worth looking at: most regions, weighted to the far and the really heard. */
export function autoBand(rows: RegionRow[], usable: BandId[]): BandId {
  let best: BandId = '20m', top = -1;
  for (const [i, b] of TABLE_BANDS.entries()) {
    if (usable.length && !usable.includes(b)) continue;
    const s = rows.reduce((n, r) => n + (r.km > 1500 ? r.cells[i].level ** 2 * (r.km > 5000 ? 1.4 : 1) + (r.cells[i].forecast === 'best' ? 1.5 : 0) : 0), 0);
    if (s > top) { top = s; best = b; }
  }
  return best;
}

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const HOME: Camera = { zoom: 1, lat: null, lon: null };
const ARRIVAL = 2600; // ms a new spot's ring takes to fade
const PULSE = { every: 9000, takes: 1700 }; // a signal setting off for the chosen place now and then

/** What the map shows of the operator's log: the contacts themselves, which of them are new, and the bands there are to choose from. */
export interface LogOnMap { contacts: Contact[]; fresh: string[]; bands: string[] }

/** The world round the station: where the bands reach and who is on the air, or, with a `log`, the contacts made. */
export function WorldMap({ width, height, free, log }: { width: number; height: number; free: Box; log?: LogOnMap | null }) {
  const base = useRef<HTMLCanvasElement>(null), live = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const here = useStation(), { mapView, bands, units, timeMode } = useSettings(), look = useTheme(), theme = look.id;
  const [cam, setCam] = useState<Camera>(HOME), [atlas, setAtlas] = useState<Atlas | null>(null), [readout, setReadout] = useState<string | null>(null);
  const fonts = useFontsReady(), revived = useRevived(base);
  useEffect(() => { let on = true; loadAtlas().then((a) => on && setAtlas(a), () => setTimeout(() => on && loadAtlas().then(setAtlas, () => {}), 10_000)); return () => { on = false; }; }, []);
  useEffect(() => setCam(HOME), [mapView, here.lat, here.lon]);

  const view = useMemo(() => makeView(mapView, width, height, free, here, cam),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapView, width, height, free.x, free.y, free.w, free.h, here.lat, here.lon, cam]);
  const em = rem();
  /** signs on the map shrink with it, down to a point: a phone's map is a quarter of a desktop's */
  const mark = em * Math.max(0.62, Math.min(1, free.w / (em * 48)));

  const { rows, live: isLive } = useTable(), { t } = useViewTime(60_000);
  const auto = useMemo(() => autoBand(rows, bands), [rows, bands]);
  const picked = useApp((s) => s.band), pick = useApp((s) => s.pickBand), band = picked ?? auto;
  const nameEm = mark < em * 0.9 ? em * 0.82 : em, names = useMemo(() => (log ? [] : placeNames(view, rows, nameEm, here)), [view, rows, nameEm, here, !log]); // eslint-disable-line react-hooks/exhaustive-deps
  const target = useTarget(), aim = useApp((s) => s.aim), dragging = useApp((s) => s.at !== null);

  // ── The picture ──
  const forecast = usePlainForecast(), aurora = useData((s) => s.now?.aurora.data ?? null);
  const auroraBytes = useMemo(() => (aurora ? Uint8Array.from(atob(aurora.pct), (c) => c.charCodeAt(0)) : null), [aurora]);
  const still = useRef<Still | null>(null), raster = useRef<Raster | null>(null);
  // While the time is being dragged the picture is rougher, and only sharp again once the hand rests:
  // on a slow computer it has to rest longer, or every step would be painted twice
  const [fine, setFine] = useState(true), cost = useRef(0);
  useEffect(() => { if (!dragging) { setFine(true); return; } setFine(false); const id = setTimeout(() => setFine(true), Math.max(260, Math.min(1200, cost.current * 5))); return () => clearTimeout(id); }, [t, dragging]);
  const field = useMemo(() => (!log && forecast && t <= forecast.to + 3_600_000 ? coverage(forecast, here, band, t, fine ? 4 : 10) : null), [forecast, here.lat, here.lon, band, t, fine, !log]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = base.current;
    if (!c || width < 10) return;
    const frame = requestAnimationFrame(() => {
      const ratio = pixelRatio(), key = `${view.key}/${ratio}/${theme}/${atlas ? 1 : 0}`;
      if (still.current?.key !== key || [still.current.base, still.current.lines, still.current.lights].some(lost)) still.current = { ...paintStill(view, atlas, ratio, em, theme), key };
      const step = Math.max(4, Math.round(Math.sqrt((width * height) / (fine ? 90_000 : 40_000))));
      if (raster.current?.key !== `${view.key}/${step}`) raster.current = makeRaster(view, step);
      const from = performance.now(), g = fit(c, width, height, !fine && width * height * ratio * ratio > 3e6 ? 0.5 : 1);
      paintMoment(g, view, still.current!, raster.current!, { t, field, aurora: isLive && !log ? aurora : null, auroraBytes, day: look.light }, ratio);
      paintRing(g, view, em, units);
      cost.current = performance.now() - from;
    });
    return () => cancelAnimationFrame(frame);
  }, [view, atlas, t, field, fine, aurora, auroraBytes, isLive, look, em, units, fonts, revived, width, height, !log]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── What moves on top ──
  const spots = useMapSpots(isLive && !log), reception = useData((s) => s.reception?.data ?? null);
  const sats = useData((s) => s.sats?.data ?? null), passes = usePasses();
  const seen = useRef(new Map<string, number>());
  const spotsOfLog = useMemo(() => (log ? places(log.contacts) : null), [log?.contacts]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => new Set(log?.contacts.map((x) => x.group)), [log?.contacts]);
  // The contact the operator picked, else the newest one there is a place for
  const shown = useMemo(() => (log ? log.contacts.find((x) => x.id === target.contact && x.lat !== null) ?? log.contacts.find((x) => x.lat !== null) ?? null : null), [log?.contacts, target.contact]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = live.current;
    if (!c || !spotsOfLog || width < 10) return;
    const g = fit(c, width, height), layer = layLog(view, g, here, spotsOfLog), chosen = shown !== null && shown.id === target.contact, from = performance.now();
    const fresh = log!.contacts.filter((x) => log!.fresh.includes(x.id) && x.lat !== null);
    let frame = 0;
    const draw = () => {
      const g = fit(c, width, height), halo = token('--ground'), age = performance.now() - from;
      g.save(); g.beginPath(); g.rect(free.x - em * 0.6, free.y - em * 0.6, free.w + em * 1.2, free.h + em * 1.2); g.clip();
      paintLog(g, layer, mark);
      if (shown) {
        const to = { lat: shown.lat!, lon: shown.lon! };
        if (chosen) paintPath(g, view, here, to, token('--gold'), Math.max(1.6, mark * 0.14));
        for (const [x, y] of view.spots(to.lat, to.lon)) {
          g.strokeStyle = token(chosen ? '--gold' : '--ink'); g.lineWidth = Math.max(1.5, mark * 0.1);
          g.beginPath(); g.arc(x, y, mark * 0.48, 0, 7); g.stroke();
          paintName(g, view, x, y, shown.call, em, token(chosen ? '--gold' : '--ink'));
        }
      }
      if (age < ARRIVAL) for (const x of fresh) for (const [a, b] of view.spots(x.lat!, x.lon!)) {
        const k = age / ARRIVAL;
        g.globalAlpha = (1 - k) * 0.9; g.strokeStyle = token('--ink'); g.lineWidth = 2;
        g.beginPath(); g.arc(a, b, mark * (0.5 + 3 * (1 - (1 - k) ** 3)), 0, 7); g.stroke(); g.globalAlpha = 1;
      }
      for (const [x, y] of view.spots(here.lat, here.lon)) paintHere(g, x, y, mark, halo);
      g.restore();
      if (age < ARRIVAL && fresh.length && !calm()) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [view, spotsOfLog, shown, target.contact, log?.fresh, here, em, theme, fonts, revived, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = live.current;
    if (!c || log || width < 10) return;
    const first = seen.current.size === 0, now = performance.now();
    for (const s of spots) if (!seen.current.has(s.id)) seen.current.set(s.id, first ? -Infinity : now);
    const up = new Set(passes.filter((p) => p.aos <= t && p.los >= t).map((p) => p.norad));
    let frame = 0;
    const draw = () => {
      const g = fit(c, width, height), ink = token('--ink'), halo = token('--ground'), time = performance.now();
      // Only on the open part of the map: under the panels these would shine through the text
      g.save(); g.beginPath(); g.rect(free.x - em * 0.6, free.y - em * 0.6, free.w + em * 1.2, free.h + em * 1.2); g.clip();
      paintPath(g, view, here, target, token('--gold'), Math.max(1.2, mark * 0.09));

      // Squares where someone near here is heard: a point of light, larger the more stations there are
      for (const p of isLive && reception ? reception.paths : []) {
        if (p.band !== band) continue;
        const strong = p.snr >= 5, r = mark * (0.1 + 0.045 * Math.min(5, Math.sqrt(p.pairs))), far = r * 3.4;
        for (const [x, y] of view.spots(p.lat, p.lon)) {
          g.globalAlpha = strong ? 0.6 : 0.34; g.drawImage(sprite(token('--open-4'), 24), x - far, y - far, far * 2, far * 2);
          g.globalAlpha = strong ? 1 : 0.8; g.fillStyle = token('--open-4');
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          g.globalAlpha = 0.45; g.strokeStyle = halo; g.lineWidth = 1; g.stroke();
        }
      }
      g.globalAlpha = 1;

      let moving = false;
      for (const s of spots) for (const [x, y] of view.spots(s.lat!, s.lon!)) {
        const on = s.band === band, age = time - seen.current.get(s.id)!;
        g.globalAlpha = on ? 1 : 0.62; g.fillStyle = s.kind === 'dx' ? ink : halo; g.strokeStyle = s.kind === 'dx' ? halo : ink; g.lineWidth = s.kind === 'dx' ? 1 : 1.25;
        g.beginPath(); g.arc(x, y, mark * (s.kind === 'dx' ? 0.19 : 0.14), 0, 7); g.fill(); g.stroke();
        if (age < ARRIVAL) {
          moving = true;
          const k = age / ARRIVAL;
          g.globalAlpha = (1 - k) * 0.9; g.strokeStyle = ink; g.lineWidth = 1.5;
          g.beginPath(); g.arc(x, y, mark * (0.2 + 2.1 * (1 - (1 - k) ** 3)), 0, 7); g.stroke();
        }
      }
      g.globalAlpha = 1;

      // Names of satellites keep clear of the regions, of the station and of each other
      const taken = names.map((n) => n.edges);
      for (const [x, y] of view.spots(here.lat, here.lon)) taken.push([x - mark * 0.4, y - mark * 0.4, x + mark * 0.4, y + mark * 0.4]);
      for (const s of sats ?? []) {
        if (s.norad !== 25544 && !up.has(s.norad)) continue;
        const p = position(s, t);
        if (!p) continue;
        g.strokeStyle = g.fillStyle = token('--sky');
        if (s.norad === 25544) {
          g.globalAlpha = 0.4; g.lineWidth = 1; g.setLineDash([3, 4]);
          view.each((path) => { g.beginPath(); path(geoCircle().center([p.lon, p.lat]).radius(footprintKm(p.altKm) / 111.195)()); g.stroke(); }, g);
          g.setLineDash([]); g.globalAlpha = 1;
        }
        g.font = `600 ${em * 0.72}px ${token('--text')}`; g.textBaseline = 'middle';
        for (const [x, y] of view.spots(p.lat, p.lon)) {
          const r = em * 0.26;
          g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill();
          const w = g.measureText(s.label).width, sides: [number, number][] = [[x + r * 1.6, y], [x - r * 1.6 - w, y], [x - w / 2, y - em * 0.8], [x - w / 2, y + em * 0.8]];
          const edges = ([a, b]: [number, number]): typeof taken[number] => [a, b - em * 0.4, a + w, b + em * 0.4];
          const side = sides.find((at) => at[0] > free.x && at[0] + w < free.x + free.w && !taken.some((k) => overlap(k, edges(at))));
          if (!side) continue;
          taken.push(edges(side));
          g.lineWidth = 3; g.strokeStyle = halo; g.strokeText(s.label, ...side); g.fillText(s.label, ...side);
        }
      }

      for (const [x, y] of view.spots(here.lat, here.lon)) paintHere(g, x, y, mark, halo);
      const sent = performance.now() - pulse;
      if (sent >= 0 && sent < PULSE.takes) { moving = true; paintPulse(g, view, here, target, sent / PULSE.takes, token('--gold'), em); }
      g.restore();
      if (moving) frame = requestAnimationFrame(draw);
    };
    let pulse = -Infinity;
    draw();
    const send = calm() ? 0 : window.setInterval(() => {
      if (document.hidden) return;
      pulse = performance.now(); cancelAnimationFrame(frame); draw();
    }, PULSE.every);
    return () => { cancelAnimationFrame(frame); clearInterval(send); };
  }, [view, spots, reception, band, target, here, isLive, sats, passes, names, t, em, theme, fonts, revived, width, height, !log]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Hands ──
  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = box.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top];
  };
  const near = (x: number, y: number): Spot | null => {
    let best: Spot | null = null, d = em * 0.8;
    for (const s of spots) for (const [a, b] of view.spots(s.lat!, s.lon!)) { const q = Math.hypot(a - x, b - y); if (q < d) { d = q; best = s; } }
    return best;
  };
  const nearContact = (x: number, y: number): Contact | null => {
    let best: Place | null = null, d = em * 0.8;
    for (const p of spotsOfLog ?? []) for (const [a, b] of view.spots(p.lat, p.lon)) { const q = Math.hypot(a - x, b - y); if (q <= d) { d = q; best = p; } }
    return best?.c ?? null;
  };
  const drag = useRef<{ x: number; y: number; at: LatLon; moved: boolean } | null>(null);
  const move = (e: PointerEvent) => {
    const [x, y] = point(e), at = view.at(x, y), d = drag.current;
    if (d && (d.moved || Math.hypot(x - d.x, y - d.y) > 5)) {
      if (view.kind === 'flat' && cam.zoom > 1 && at) {
        d.moved = true;
        setCam((c) => ({ ...c, lat: Math.max(-75, Math.min(80, (c.lat ?? view.at(free.x + free.w / 2, free.y + free.h / 2)!.lat) + d.at.lat - at.lat)), lon: (c.lon ?? here.lon) + shortest(d.at.lon - at.lon) }));
      }
      return;
    }
    const s = near(x, y), c = nearContact(x, y);
    showTip(s ? describe(s, here, units) : c ? describeContact(c, here, { units, timeMode }, trueNow()) : null, e.clientX, e.clientY);
    setReadout(at ? `${latLonToGrid(at.lat, at.lon)}, ${distance(distanceKm(here, at), units)} at ${heading(bearingDeg(here, at))}` : null);
  };
  const click = (e: PointerEvent) => {
    const [x, y] = point(e), d = drag.current; drag.current = null;
    if (!d || d.moved || (e.target as HTMLElement).closest('button')) return;
    if (log) { const c = nearContact(x, y); if (c || target.contact) aim(c && aimAt(c)); return; }
    const s = near(x, y), at = s ? { lat: s.lat!, lon: s.lon! } : view.at(x, y);
    if (!at) return;
    const id = regionOf(at.lat, at.lon);
    aim(s ? { ...at, name: s.call, call: s.call, region: id } : { ...at, name: `${latLonToGrid(at.lat, at.lon)} (${region(id).short})`, region: id });
  };
  const zoomAt = useCallback((factor: number, x: number, y: number) => setCam((c) => {
    const zoom = Math.max(1, Math.min(6, c.zoom * factor));
    if (zoom === 1) return HOME;
    if (view.kind === 'beam') return { ...HOME, zoom };
    const at = view.at(x, y) ?? here, mid = view.at(free.x + free.w / 2, free.y + free.h / 2) ?? here, k = 1 - c.zoom / zoom;
    return { zoom, lat: mid.lat + (at.lat - mid.lat) * k, lon: mid.lon + shortest(at.lon - mid.lon) * k };
  }), [view, here, free.x, free.y, free.w, free.h]);
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => { if (document.querySelector('.stage')?.getAttribute('data-mode') === 'scroll' && !e.ctrlKey) return; e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  return (
    <div ref={box} className="map" style={{ width, height }} data-zoomed={cam.zoom > 1 || undefined}
      onPointerDown={(e) => { const [x, y] = point(e), at = view.at(x, y); if (e.button === 0 && at && !(e.target as HTMLElement).closest('button')) drag.current = { x, y, at, moved: false }; }}
      onPointerMove={move} onPointerUp={click} onPointerLeave={() => { drag.current = null; showTip(null); setReadout(null); }}
      onDoubleClick={(e) => { const [x, y] = point(e); zoomAt(2, x, y); }}>
      <canvas ref={base} className="map-paint" role="img" aria-label={log ? `World map with ${log.contacts.length} contacts from your log, day and night.` : `World map. ${bandInfo(band).label} reach from your station, day and night, and stations on the air.`} />
      <canvas ref={live} className="map-paint" aria-hidden />
      <RegionLabels placed={names} band={band} em={nameEm} />
      <MapBar view={mapView} free={free} narrow={free.w < em * 44} readout={readout} zoomed={cam.zoom > 1} onReset={() => setCam(HOME)}
        bands={log ? <LogBands bands={log.bands} /> : <ReachBands band={picked} auto={auto} onBand={pick} />} signs={log ? <><span><i data-k="here" />Your station</span> <LogSigns groups={groups} /></> : <ReachSigns band={band} live={isLive} />} />
    </div>
  );
}

/** The operator's own station, larger than anything else and with a hole in the middle. */
function paintHere(g: CanvasRenderingContext2D, x: number, y: number, mark: number, halo: string) {
  g.fillStyle = token('--gold'); g.strokeStyle = halo; g.lineWidth = 2;
  g.beginPath(); g.arc(x, y, mark * 0.3, 0, 7); g.stroke(); g.fill();
  g.fillStyle = halo; g.beginPath(); g.arc(x, y, mark * 0.1, 0, 7); g.fill();
}

const shortest = (d: number) => ((((d + 540) % 360) + 360) % 360) - 180;

function describe(s: Spot, here: LatLon, units: 'metric' | 'imperial'): string {
  const to = { lat: s.lat!, lon: s.lon! };
  return [
    `${s.call}${s.entity ? `, ${s.entity}` : ''}`,
    `${mhz(s.khz)} MHz${s.mode ? ` ${s.mode}` : ''}, ${ago(trueNow() - s.t)}${s.spotters > 1 ? `, ${s.spotters} spotters` : ''}`,
    `${distance(distanceKm(here, to), units)} at ${heading(bearingDeg(here, to))}${s.exact ? '' : ' (middle of the country)'}`,
    s.refName ?? s.ref ?? '',
  ].filter(Boolean).join('\n');
}

/** Spots of the last half hour that have a place; one dot per place, the most interesting on top. */
function useMapSpots(on: boolean): Spot[] {
  const all = useData((s) => s.spots?.spots.data ?? null), dx = useDx(), now = useNow(60_000);
  return useMemo(() => {
    if (!on || !all) return [];
    const at = new Map<string, Spot>();
    for (const s of [...all.filter((x) => x.kind !== 'dx'), ...(dx ?? [])]) {
      if (s.lat === null || s.lon === null || now - s.t > 30 * 60_000) continue;
      const k = `${s.lat.toFixed(1)},${s.lon.toFixed(1)}`, other = at.get(k);
      if (!other || (s.rank ?? 999) < (other.rank ?? 999)) at.set(k, s);
    }
    return [...at.values()].sort((a, b) => (b.rank ?? 999) - (a.rank ?? 999)).slice(-160);
  }, [all, dx, now, on]);
}
export type { View };
