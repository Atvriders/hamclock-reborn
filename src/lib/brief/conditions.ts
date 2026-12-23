// The sun and the weather: what is about to spoil the bands or the antennas,
// and the good days too.
import type { BandId, RegionId, SpaceWeather } from '../../data/types.ts';
import { BANDS } from '../bands.ts';
import { speed, xrayClass } from '../format.ts';
import { destination } from '../geo.ts';
import { DAY, HOUR, sunElevation } from '../sun.ts';
import {
  capital, clean, cut, magneticLat, MIN, placeNames, ramp, say, SHORT_MAX, spoke, title, type Candidate, type Context,
} from './context.ts';

// ── Space weather ───────────────────────────────────────────────────────────

const M_CLASS = 1e-5;
const fluxOf = (cls: string): number => ({ X: 1e-4, M: 1e-5, C: 1e-6, B: 1e-7 }[cls[0]] ?? 1e-8) * (Number(cls.slice(1)) || 1);

/** Regions whose paths from here pass close to a magnetic pole, the ones usually worked from here first. */
function polar(c: Context): RegionId[] {
  return c.far.map((region) => {
    const to = c.anchor(region), km = c.away(to), bearing = c.bearing(to);
    const top = Math.max(...[0.2, 0.35, 0.5, 0.65, 0.8].map((x) => Math.abs(magneticLat(destination(c.here, bearing, km * x)))));
    let used = 0;
    for (const b of BANDS) used += c.regular.get(spoke(b.id, region)) ?? 0;
    return { region, top, used };
  }).filter((x) => x.top >= 60).sort((a, b) => b.used - a.used || b.top - a.top || a.region.localeCompare(b.region)).slice(0, 2).map((x) => x.region);
}
const polarNames = (c: Context): string => { const r = polar(c); return r.length ? placeNames(r) : ''; };

function blackout(c: Context, s: SpaceWeather): Candidate | null {
  const flare = s.flares.find((f) => c.now - f.max <= HOUR && c.now - f.max > -5 * MIN && fluxOf(f.cls) >= M_CLASS * 0.995);
  const xray = s.xray && c.now - s.xray.at <= 30 * MIN ? s.xray : null;
  const level = s.scales.r ?? 0;
  if (level < 1 && !flare && !(xray && xray.flux >= M_CLASS)) return null;

  const cls = flare && (!xray || fluxOf(flare.cls) >= xray.flux) ? flare.cls : xray ? xrayClass(xray.flux) : null;
  const strong = cls && fluxOf(cls) >= M_CLASS ? cls : null;
  const size = Math.max(level, strong ? 1 + ramp(Math.log10(fluxOf(strong)), -5, -3) * 3 : 1);
  const lit = sunElevation(c.now, c.here.lat, c.here.lon) > -5, easing = xray !== null && xray.flux < M_CLASS;
  const upTo = s.absorbedMhz !== null && s.absorbedMhz >= 5 ? ` up to ${Math.round(s.absorbedMhz)} MHz` : '';
  return {
    id: 'space:blackout', kind: 'space', start: flare ? flare.begin : null, end: null, proof: 'measured', panel: 'xray',
    tone: lit ? 'warn' : 'watch', score: lit ? 95.5 + size * 0.7 - (easing ? 2 : 0) : 56 + size,
    title: strong ? `${strong} flare: HF blackout` : `HF radio blackout, R${level}`, short: 'HF blackout',
    detail: say(lit ? `Paths in daylight fade${upTo}, usually for an hour or so; higher bands come back first.`
      : 'Paths that stay in the dark are fine; those into daylight fade for an hour or so.', flare && `Peak ${c.at(flare.max)}.`),
  };
}

function radiation(c: Context, s: SpaceWeather): Candidate | null {
  const level = s.scales.s ?? 0;
  if (level < 1) return null;
  const north = Math.abs(magneticLat(c.here)) >= 58, names = polarNames(c);
  return {
    id: 'space:radiation', kind: 'space', start: null, end: null, proof: 'measured', panel: 'space',
    tone: north ? 'warn' : 'watch', score: (north ? 86 : 58) + 2 * level,
    title: `Radiation storm S${level}`, short: 'Radiation storm',
    detail: say([names && `Avoid paths over the poles, from here ${names}: HF fades there, sometimes for days.`, 'Avoid paths over the poles: HF fades there, sometimes for days.']),
  };
}

const stormLevel = (kp: number): number => Math.max(0, Math.min(5, Math.round(kp) - 4));

/** The storm that is on, or the next one NOAA sees coming. */
function storm(c: Context, s: SpaceWeather | null): Candidate | null {
  const kp = s?.kp && c.now - s.kp.at <= 4 * HOUR ? s.kp.value : null, names = polarNames(c);
  const base = { id: 'space:storm', kind: 'space' as const, panel: 'space' as const };
  const level = Math.max(s?.scales.g ?? 0, kp !== null && kp >= 5 ? stormLevel(kp) : 0);
  if (level >= 1) {
    const vhf = (['6m', '2m'] as BandId[]).filter((id) => c.can(id));
    return {
      ...base, start: null, end: null, proof: 'measured', tone: level >= 2 ? 'warn' : 'watch', score: 62 + 7 * Math.min(4, level),
      title: `Geomagnetic storm G${level}`, short: `Magnetic storm G${level}`,
      detail: say(`Paths near the poles go first${names && `, from here ${names}`}.`,
        vhf.length > 0 && Math.abs(magneticLat(c.here)) >= 46 ? `Watch ${c.labels(vhf)} for aurora.` : 'Paths across the equator hold up better.'),
    };
  }

  const next = (s?.kpNext ?? []).filter((p) => p.t + 3 * HOUR > c.now), strong = (p: { kp: number; g: number }) => p.g >= 1 || p.kp >= 5;
  const first = next.findIndex(strong);
  let start: number, end: number | null = null, g = 1, source: string;
  if (first >= 0) {
    let last = first;
    while (last + 1 < next.length && strong(next[last + 1])) last++;
    const kpMax = Math.max(...next.slice(first, last + 1).map((p) => p.kp));
    start = next[first].t; end = next[last].t + 3 * HOUR; g = Math.max(1, stormLevel(kpMax)); source = `NOAA expects Kp ${kpMax.toFixed(0)}.`;
  } else {
    // Its own words, when the hourly forecast is missing or doesn't reach that far
    const n = (c.input.notices ?? []).find((x) => (x.kind === 'watch' || x.kind === 'warning') && /geomagnetic storm/i.test(x.text));
    const day = n && dateIn(n.text, n.issued);
    if (!n || !day || day + DAY <= c.now) return null;
    start = day; end = day + DAY; g = Number(/\(G(\d)/.exec(n.text)?.[1] ?? 1); source = `NOAA has a G${g} watch out.`;
  }
  const on = start <= c.now, wait = start - c.now;
  return {
    ...base, start: on ? null : start, end, proof: 'forecast', tone: 'watch', score: 48 + 5 * g - 4 * ramp(wait, 0, DAY) - 6 * ramp(wait, DAY, 3 * DAY),
    title: `Geomagnetic storm ${on ? 'possible' : 'likely'}`, short: 'Magnetic storm',
    detail: say(names ? `Work ${names} ${on ? 'now' : 'before it starts'}: those paths go first.` : 'Paths near the poles go first.', source),
  };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "… expected 24 December." is that day, UTC, in the year that fits. */
function dateIn(text: string, issued: number): number | null {
  const m = new RegExp(`\\b(\\d{1,2}) (${MONTHS.join('|')})`).exec(text);
  if (!m) return null;
  const year = new Date(issued).getUTCFullYear(), at = (y: number) => Date.UTC(y, MONTHS.indexOf(m[2]), Number(m[1]));
  return at(year) < issued - 180 * DAY ? at(year + 1) : at(year);
}

function goodNews(c: Context, s: SpaceWeather): Candidate | null {
  const kp = s.kp && c.now - s.kp.at <= 4 * HOUR ? s.kp.value : null;
  const lastDay = s.kpPast.filter((p) => p.t > c.now - 27 * HOUR);
  const low = (['160m', '80m', '40m'] as BandId[]).filter((id) => c.can(id)).slice(0, 2);
  const darkSoon = c.dark || sunElevation(c.now + 2 * HOUR, c.here.lat, c.here.lon) < -3;
  if (kp !== null && kp < 1.7 && lastDay.length >= 6 && lastDay.every((p) => p.kp < 2.5) && low.length && darkSoon) {
    const names = polarNames(c), bands = c.labels(low);
    return {
      id: 'space:quiet', kind: 'space', start: null, end: null, proof: 'measured', panel: 'space', tone: 'go', score: 40,
      title: `Quiet field: try ${bands}`, short: 'Quiet field',
      detail: say([names && `A good night for DX on ${bands}, also to ${names}: Kp is ${kp.toFixed(1)} and was low all day.`,
        `A good night for DX on ${bands}: Kp is ${kp.toFixed(1)} and was low all day.`]),
    };
  }
  const high = (['10m', '12m', '15m'] as BandId[]).filter((id) => c.can(id));
  const flux = s.sfi && c.now - s.sfi.at <= 3 * DAY ? s.sfi.value : null;
  if (flux !== null && flux >= 140 && (kp ?? 0) < 4 && high.length && !c.dark) {
    return {
      id: 'space:flux', kind: 'space', start: null, end: null, proof: 'measured', panel: 'space', tone: 'go', score: 36 + 4 * ramp(flux, 140, 220),
      title: `Solar flux ${Math.round(flux)}: try ${c.label(high[0])}`, short: 'High solar flux',
      detail: say(`Start on ${c.label(high[0])}${high.length > 1 ? ' and work down' : ''}: that much flux opens the upper bands in daylight.`),
    };
  }
  return null;
}

export function spaceWeather(c: Context): Candidate[] {
  const s = c.input.space, coming = storm(c, s);
  const bad = [s && blackout(c, s), s && radiation(c, s), coming].filter((x): x is Candidate => x !== null);
  const good = s && !bad.length ? goodNews(c, s) : null;
  return good ? [good] : bad;
}

// ── Weather at the station ──────────────────────────────────────────────────

const THUNDER = 95; // WMO codes from here on are thunderstorms
const GUST_KMH = 70;

export function localWeather(c: Context): Candidate[] {
  const w = c.input.weather, out: Candidate[] = [];
  if (!w) return out;
  const base = { kind: 'weather' as const, proof: 'forecast' as const, tone: 'warn' as const, panel: 'weather' as const };
  const official = (re: RegExp) => w.warnings.find((x) => re.test(x.event) && (x.until === null || x.until > c.now));

  const words = (event: string) => { const e = capital(clean(event).toLowerCase()); return { title: title(e), short: cut(e, SHORT_MAX) }; };

  const isStorm = (code: number | null) => code !== null && code >= THUNDER;
  const warned = official(/thunder|tornado/i), nowStorm = isStorm(w.code);
  const at = nowStorm ? c.now : w.stormAt !== null && w.stormAt > c.now - HOUR && w.stormAt <= c.now + 12 * HOUR ? w.stormAt : null;
  if (at !== null || warned) {
    const on = nowStorm || at === null || at <= c.now;
    let end: number | null = null;
    for (const h of w.hours) if (isStorm(h.code) && h.t + HOUR > c.now && (end === null ? h.t <= (at ?? c.now) + HOUR : h.t <= end)) end = h.t + HOUR;
    out.push({
      ...base, id: 'weather:lightning', start: on ? null : at, end: warned?.until ?? end, score: on ? 100 : 99 - 3.5 * ramp(at! - c.now, HOUR, 12 * HOUR),
      ...(warned ? words(warned.event) : { title: `Thunderstorm likely${on ? ' now' : ''}`, short: 'Thunderstorm' }),
      detail: say(`Disconnect and ground the antennas ${on ? 'now' : 'before then'}.`, !on && end !== null && `It should be over by about ${c.at(end)}.`),
    });
  }

  const wind = official(/wind|hurricane|typhoon|cyclone|tropical storm/i), gust = w.gustMax && w.gustMax.t > c.now - HOUR && w.gustMax.kmh > GUST_KMH ? w.gustMax : null;
  const blowing = w.gustKmh !== null && w.gustKmh > GUST_KMH;
  if (gust || blowing || (wind && !/advisory/i.test(wind.event))) {
    const kmh = Math.max(gust?.kmh ?? 0, blowing ? w.gustKmh! : 0), later = !blowing && gust && gust.t > c.now ? gust.t : null;
    out.push({
      ...base, id: 'weather:wind', start: later, end: wind?.until ?? null,
      score: 82 + 10 * ramp(kmh, GUST_KMH, 120) - (later !== null ? 4 * ramp(later - c.now, 3 * HOUR, 18 * HOUR) : 0),
      ...(kmh ? { title: `Gusts to ${speed(kmh, c.prefs.units)}`, short: `Gusts ${speed(kmh, c.prefs.units)}` } : words(wind!.event)),
      detail: say(`Lower masts and beams ${later !== null ? 'before then' : 'now if it is still safe'}, and check the guys.`),
    });
  }

  const ice = official(/\bice\b|freezing rain|blizzard/i);
  if (ice) out.push({ ...base, id: 'weather:ice', start: null, end: ice.until, score: 80, ...words(ice.event), detail: 'Ice weighs down wires and beams: slacken the wires and lower what can be lowered.' });
  return out;
}
