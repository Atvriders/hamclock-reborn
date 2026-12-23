// What the sky offers: satellites, the greyline, 6 m and 2 m, meteors, the moon.
import type { BandId, LatLon, Pass, RegionId } from '../../data/types.ts';
import { compass } from '../geo.ts';
import { mhz } from '../format.ts';
import { expectedRate, radiant, showers } from '../meteors.ts';
import { emeLossDb, moonAt, moonWindows } from '../moon.ts';
import { gradeOf } from '../reception.ts';
import { DAY, GREY_HI, GREY_LO, greylineWindows, HOUR, sunElevation } from '../sun.ts';
import { BEYOND, farContact, type VhfBand } from '../vhf.ts';
import {
  capital, clean, cut, list, magneticLat, MIN, modeGroup, placeName, plural, ramp, say, SHORT_MAX, spoke, title, type Candidate, type Context,
} from './context.ts';

// ── Satellites ──────────────────────────────────────────────────────────────

const ISS = 25544;
const passId = (p: Pass): string => `satellite:${p.norad}:${Math.round(p.aos / (10 * MIN))}`;

export function satellites(c: Context): Candidate[] {
  if (!c.has('2m')) return []; // nearly all of them have at least one end on 2 m
  const suits = (p: Pass) => (p.kind === 'fm' ? c.does('voice') : p.kind === 'linear' ? c.does('voice') || c.does('cw') : c.does('digital'));
  const good = (p: Pass) => p.maxEl >= 25 && p.los > c.now + 4 * MIN && p.los - p.aos < 3 * HOUR; // one that never sets is no news
  const passes = c.input.passes ?? [], out: Candidate[] = [], taken = new Set<number>();

  // The ISS talking to a school or sending pictures is worth a listen if it happens overhead
  for (const e of c.input.events ?? []) {
    if (e.kind !== 'ariss' || e.start - c.now > DAY) continue;
    const p = passes.find((x) => x.norad === ISS && good(x) && Math.min(x.los, e.end) - Math.max(x.aos, e.start - 5 * MIN) > 2 * MIN);
    if (!p || taken.has(ISS)) continue;
    taken.add(ISS);
    const [what, about] = clean(e.name).split(/: /), name = title(what.length > 3 ? what : 'ISS on the air');
    out.push({
      id: passId(p), kind: 'satellite', start: p.aos, end: p.los, proof: 'scheduled', tone: 'watch', panel: 'satellites', score: 57,
      title: name, short: cut(name, SHORT_MAX), bearing: Math.round(p.aosAz) % 360,
      detail: say(`Listen on 145.800 MHz FM while the ISS is up, ${Math.round(p.maxEl)}° at its highest.`, about && `${about}.`),
    });
  }

  /** Who announced a contact through this pass, from an entry like "WH6WR on RS-44" */
  const guest = (p: Pass): string | undefined => (c.input.events ?? []).find((e) => e.kind === 'satellite' && e.name.endsWith(` on ${p.label}`)
    && Math.min(p.los, e.end) - Math.max(p.aos, e.start) > 2 * MIN)?.name.split(' ')[0];
  const rated = passes.filter((p) => good(p) && p.aos <= c.now + 3 * HOUR && suits(p) && (p.heard24h !== 0 || p.norad === ISS)).map((p) => ({
    p, score: (p.norad === ISS ? 51 : p.kind === 'fm' ? 46 : p.kind === 'linear' ? 40 : 34) + 4 * ramp(p.maxEl, 25, 75) - 3 * ramp(p.aos - c.now, 0, 3 * HOUR) + (guest(p) ? 4 : 0),
  })).sort((a, b) => b.score - a.score || a.p.aos - b.p.aos || a.p.norad - b.p.norad);
  for (const { p, score } of rated) {
    if (out.length >= 2) break;
    if (taken.has(p.norad)) continue;
    taken.add(p.norad);
    const up = p.aos <= c.now, name = cut(clean(p.label), 11), high = `${Math.round(p.maxEl)}° high`, side = compass(p.losAz);
    const who = guest(p), radio = p.up && p.down ? `Up ${clean(p.up)}, down ${clean(p.down)} MHz` : p.down ? `Listen on ${clean(p.down)} MHz` : '';
    out.push({
      id: passId(p), kind: 'satellite', start: p.aos, end: p.los, proof: 'scheduled', tone: up ? 'go' : 'watch', panel: 'satellites', score,
      bearing: Math.round(up ? p.tcaAz : p.aosAz) % 360,
      title: up ? `${name} is up now` : `${name} pass, ${high}`, short: `${name} ${high}`,
      detail: say(
        c.now > p.tca ? `Past its highest point, setting in the ${side}.` : `${up ? 'H' : `Rises ${compass(p.aosAz)}, h`}ighest in the ${compass(p.tcaAz)} at ${c.at(p.tca)}, sets ${side}.`,
        who && `${clean(who)} plans to be on it.`, radio && [clean(p.how) && `${radio}, ${clean(p.how)}.`, `${radio}.`]),
    });
  }
  return out;
}

// ── Greyline ────────────────────────────────────────────────────────────────

export function greyline(c: Context): Candidate[] {
  const low = (['160m', '80m', '40m', '30m'] as BandId[]).filter((id) => c.can(id));
  if (!low.length) return [];
  const far = c.now + 8 * HOUR;
  const w = greylineWindows(c.now, far, c.here.lat, c.here.lon).find((x) => x.start <= c.now + 2 * HOUR && x.end > c.now + 5 * MIN);
  if (!w || w.end >= far) return []; // the endless twilight of a polar station is no event
  const running = w.start <= c.now, mid = ((running ? c.now : w.start) + w.end) / 2;

  // Where else is the sun this low, and do the low bands get there?
  const shared: { region: RegionId; bands: BandId[]; heard: boolean }[] = [];
  for (const region of c.far) {
    const a = c.anchor(region), sun = sunElevation(mid, a.lat, a.lon);
    if (sun < GREY_LO - 2 || sun > GREY_HI + 1 || c.away(a) < 3000) continue;
    const track = c.track(a);
    const heard = low.filter((id) => (c.heard.get(spoke(id, region))?.pairs ?? 0) >= 2);
    const bands = running && heard.length ? heard : track ? low.filter((id) => track.levelAt(id, mid) === 'open').slice(-3) : [];
    if (bands.length) shared.push({ region, bands, heard: running && heard.length > 0 });
  }
  // Somewhere with people on the air rather than somewhere with a good path only
  const used = (r: RegionId) => low.reduce((n, id) => n + (c.regular.get(spoke(id, r)) ?? 0), 0);
  shared.sort((a, b) => Number(b.heard) - Number(a.heard) || used(b.region) - used(a.region) || b.bands.length - a.bands.length || a.region.localeCompare(b.region));

  const top = shared[0], rise = w.kind === 'sunrise', name = rise ? 'Sunrise greyline' : 'Sunset greyline';
  const to = top ? c.anchor(top.region) : null, bearing = to ? c.bearing(to) : undefined;
  return [{
    id: `greyline:${w.kind}`, kind: 'greyline', start: running ? null : w.start, end: w.end, tone: running ? 'go' : 'watch', panel: 'greyline',
    proof: top?.heard ? 'heard' : top ? 'forecast' : 'scheduled', score: (running ? 47 : 43) + (top ? 5 : 0) + (top?.heard ? 3 : 0),
    ...(top ? { region: top.region, band: top.bands[top.bands.length - 1], bearing, to: to! } : {}), title: name, short: name,
    detail: top
      ? say(`${capital(c.point(bearing!))}: ${c.labels(top.bands)} ${top.bands.length > 1 ? 'reach' : 'reaches'} far while the sun is low both here and in ${placeName(top.region)}.`,
        top.heard && 'It is heard now.')
      : say(rise ? `Last chance for ${c.labels(low)} to the west, where it is still dark.`
        : `${c.labels(low)} start${low.length > 1 ? '' : 's'} to reach far, first to the east, where it is already dark.`),
  }];
}

// ── 6 m and 2 m ─────────────────────────────────────────────────────────────

function openVhf(c: Context, id: VhfBand): Candidate | null {
  if (!c.can(id)) return null;
  const label = c.label(id), hurry = id === '6m' ? 'It can end within minutes.' : 'It rarely lasts.';
  const item = (far: LatLon, km: number) => {
    const bearing = c.bearing(far), side = compass(bearing);
    return {
      id: `vhf:${id}`, kind: 'vhf' as const, start: null, end: null, tone: 'go' as const, panel: 'vhf' as const, band: id, bearing, to: far,
      title: title(`${label} open to the ${side}, ${c.km(km)}`, `${label} open to the ${side}`), short: `${label} to the ${side}`,
    };
  };

  // A spot with one end near here and the other out of sight
  const best = farContact(id, c.input.spots, c.here, c.now, (s) => { const g = modeGroup(s.mode, s.khz); return !g || c.does(g); });
  if (best) {
    const { spot: s, far, km, count } = best, mode = s.mode && !s.modeGuessed ? clean(s.mode).slice(0, 8) : '';
    return {
      ...item(far, km), proof: 'spotted', score: (id === '6m' ? 71 : 74) + Math.min(5, 1.5 * Math.log2(count)), khz: s.khz,
      ...(s.region ? { region: s.region } : {}), ...(mode ? { mode } : {}),
      detail: say(`${capital(c.point(c.bearing(far)))}: ${clean(s.call).slice(0, 14)} on ${mhz(s.khz)}${mode && ` ${mode}`} spotted ${c.age(s.t)} across ${c.km(km)}.`, hurry),
    };
  }

  const p = (c.input.reception?.paths ?? []).filter((x) => x.band === id && x.pairs >= 2 && x.km >= BEYOND[id] && c.workable(gradeOf(x.snr), id))
    .sort((a, b) => b.pairs - a.pairs || b.km - a.km)[0];
  if (!p) return null;
  const to = { lat: p.lat, lon: p.lon };
  return {
    ...item(to, p.km), proof: 'heard', score: 69 + Math.min(5, Math.log2(p.pairs)), region: p.region,
    detail: say(`${capital(c.point(c.bearing(to)))}: ${plural(p.pairs, 'pair')} heard across ${c.km(p.km)} in the last ${c.input.reception!.minutes} min.`, hurry),
  };
}

function auroraVhf(c: Context): Candidate | null {
  const power = c.input.space?.auroraPower, lat = magneticLat(c.here);
  const bands = (['6m', '2m'] as BandId[]).filter((id) => c.can(id));
  if (!power || !bands.length || c.now - power.at > 3 * HOUR) return null;
  const gw = lat >= 0 ? power.north : power.south, high = Math.abs(lat);
  if (!((high >= 56 && gw >= 50) || (high >= 51 && gw >= 100) || (high >= 46 && gw >= 160))) return null;
  const pole = lat >= 0 ? 'north' : 'south';
  return {
    id: 'vhf:aurora', kind: 'vhf', start: null, end: null, proof: 'measured', tone: 'go', panel: 'vhf', score: 62 + 8 * ramp(gw, 50, 200),
    bearing: lat >= 0 ? 0 : 180, band: bands[0],
    title: `Aurora: try ${c.labels(bands)}`, short: `Aurora on ${c.label(bands[0])}`,
    detail: say(`Point ${pole} and ${c.does('cw') ? 'use CW, as voices turn hoarse' : 'expect hoarse, distorted signals'}.`, `Auroral power is ${Math.round(gw)} GW, enough for your latitude.`),
  };
}

function duct(c: Context): Candidate | null {
  if (!c.can('2m')) return null;
  const hours = (c.input.weather?.tropo ?? []).filter((h) => h.t > c.now - HOUR && h.t < c.now + DAY && Number.isFinite(h.gradient));
  const first = hours.findIndex((h) => h.gradient < -157);
  if (first < 0) return null;
  let last = first;
  while (last + 1 < hours.length && hours[last + 1].gradient < -157) last++;
  const start = hours[first].t, end = hours[last].t + HOUR, on = start <= c.now;
  return {
    id: 'vhf:duct', kind: 'vhf', start: on ? null : start, end, proof: 'forecast', tone: on ? 'go' : 'watch', panel: 'vhf', band: '2m',
    score: 54 + (on ? 4 : 0) - 4 * ramp(start - c.now, 0, DAY),
    title: '2 m ducting likely', short: '2 m ducting',
    detail: say(`Look for stations and beacons beyond ${c.about(500, 300)}.`, 'A layer of air traps 2 m and up near the ground.'),
  };
}

export function vhf(c: Context): Candidate[] {
  return [openVhf(c, '6m'), openVhf(c, '2m'), auroraVhf(c), duct(c)].filter((x): x is Candidate => x !== null);
}

// ── Meteors ─────────────────────────────────────────────────────────────────

/** Meteors an hour worth getting up for. */
const ENOUGH = 10;

export function meteors(c: Context): Candidate[] {
  const bands = (['6m', '2m'] as BandId[]).filter((id) => c.can(id));
  if (!bands.length) return [];
  const out: Candidate[] = [];
  for (const s of showers(c.now, c.now + DAY)) {
    if (Math.abs(s.peak - c.now) > 1.5 * DAY) continue;
    const hours = Array.from({ length: 24 }, (_, h) => (Math.floor(c.now / HOUR) + h) * HOUR)
      .map((t) => ({ t, rate: expectedRate(s, t, c.here), up: radiant(s, t, c.here).el }));
    const top = hours.reduce((a, b) => (b.rate > a.rate ? b : a));
    // Voice only works on the long bursts of a strong shower
    if (top.rate < (c.does('digital') ? ENOUGH : 50)) continue;
    const good = (h: (typeof hours)[number]) => h.rate >= Math.max(ENOUGH, top.rate * 0.5) && h.up >= 15;
    const from = hours.findIndex(good);
    if (from < 0) continue;
    let to = from;
    while (to + 1 < hours.length && good(hours[to + 1])) to++;
    const start = hours[from].t, end = hours[to].t + HOUR, on = start <= c.now;
    const best = hours.slice(from, to + 1).reduce((a, b) => (b.rate > a.rate ? b : a));
    const name = `${s.name.replace(/ids$/, 'id')} meteors`, rate = `about ${Math.round(best.rate)} meteors an hour at best, near ${c.at(best.t)}`;
    out.push({
      id: `meteor:${s.id}`, kind: 'meteor', start: on ? null : start, end, proof: 'scheduled', tone: on ? 'go' : 'watch', panel: 'vhf', band: bands[0],
      score: 38 + 14 * ramp(best.rate, ENOUGH, 80) + (on ? 4 : 0), title: title(name, s.name), short: name.length <= SHORT_MAX ? name : 'Meteor shower',
      detail: say(c.does('digital') ? `Try MSK144 on ${c.labels(bands)}: ${rate}.` : `Bursts can carry a quick voice contact on ${c.labels(bands)}: ${rate}.`),
    });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 1);
}

// ── Moon ────────────────────────────────────────────────────────────────────

export function moon(c: Context): Candidate[] {
  if (!c.can('2m') || !(c.does('cw') || c.does('digital'))) return [];
  const w = moonWindows(c.now, c.now + DAY, c.here, c.here, 15).find((x) => x.end - x.start > HOUR && x.start - c.now < 14 * HOUR);
  if (!w) return [];
  let top = moonAt((w.start + w.end) / 2, c.here), topAt = (w.start + w.end) / 2;
  for (let t = w.start; t <= w.end; t += HOUR / 2) { const m = moonAt(t, c.here); if (m.el > top.el) { top = m; topAt = t; } }
  const loss = emeLossDb(top.distKm);
  if (loss > 0.8 || top.el < 40 || top.sunSep < 25) return [];
  const on = w.start <= c.now;
  return [{
    id: 'moon:eme', kind: 'moon', start: on ? null : w.start, end: w.end, proof: 'scheduled', tone: 'watch', panel: 'moon', band: '2m',
    score: 34 + 4 * (1 - loss / 0.8), bearing: Math.round(top.az) % 360,
    title: 'Good moon for EME', short: 'Moon for EME',
    detail: say(`Try 2 m ${list([c.does('cw') ? 'CW' : '', c.does('digital') ? 'Q65' : ''].filter(Boolean), 'or')}: the moon is ${Math.round(top.el)}° up ${Math.abs(topAt - c.now) < 15 * MIN ? 'now' : `at ${c.at(topAt)}`}, ${loss < 0.15 ? 'about as close as it gets' : `only ${loss.toFixed(1)} dB weaker than at its closest`}.`),
  }];
}
