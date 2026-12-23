// Bands: what is open from here, what is about to close, what opens next.
//
// Measured reception decides about now, the forecast about later. The forecast
// knows open or closed and nothing about strength, so only measured openings
// ever say "voice" or "CW".
import type { BandId, Grade, LatLon, RegionId } from '../../data/types.ts';
import { band, HF_BANDS } from '../bands.ts';
import { heading } from '../format.ts';
import { region as info } from '../geo.ts';
import { gradeOf } from '../reception.ts';
import { HOUR } from '../sun.ts';
import {
  capital, list, MIN, NEARBY_KM, offBest, placeName, plural, ramp, say, SHORT_MAX, spoke, title, together,
  type Candidate, type Context,
} from './context.ts';

/** FT8 still decodes here; below it nobody makes contacts. */
const FAINTEST = -21;

/** Bands that are news when they carry far: usually shut, or usually short. */
const SPECIAL: Partial<Record<BandId, number>> = { '160m': 12, '80m': 6, '60m': -6, '40m': 2, '17m': 3, '15m': 6, '12m': 9, '10m': 10 };

/** 30 to about 78: far beats near, the unusual beats the everyday. */
function worth(c: Context, id: BandId, region: RegionId, km: number, seen: { grade: Grade; pairs: number } | null): number {
  let v = 30 + 25 * ramp(km, NEARBY_KM, 10_500) ** 0.8;
  v += (SPECIAL[id] ?? 0) * (band(id).group === 'low' ? ramp(km, 2500, 6000) : ramp(km, 1500, 4000));
  if (!seen) return v;
  v += (seen.grade === 'voice' ? 6 : seen.grade === 'cw' ? 3 : -2) + Math.min(6, 1.5 * Math.log2(Math.max(1, seen.pairs)));
  if (c.past.length) {
    const hours = c.regular.get(spoke(id, region)) ?? 0;
    v += 6 * (1 - ramp(hours, 2, 8)) - 6 * ramp(hours, 10, 18);
  }
  return v;
}

function strength(c: Context, grade: Grade, id: BandId): string {
  const voice = c.does('voice') && c.fits(id, 'voice'), cw = c.does('cw') && c.fits(id, 'cw');
  if (grade === 'voice') return voice ? 'strong enough for voice' : 'with strong signals';
  if (grade === 'cw') return !cw ? 'good for FT8' : voice ? 'good for CW, weak for voice' : 'good for CW';
  return 'weak but enough for FT8';
}

const byScore = (a: Candidate, b: Candidate): number => b.score - a.score || a.id.localeCompare(b.id);
const tag = (id: BandId, r: RegionId): string => `${band(id).label} ${info(r).short}`;

// ── Heard now ───────────────────────────────────────────────────────────────

interface Live {
  band: BandId; region: RegionId; pairs: number; grade: Grade; to: LatLon; bearing: number;
  /** does the forecast agree, and until when? */
  expected: boolean; end: number | null; closing: boolean;
  value: number;
}

/** A region stays open as long as either its middle or the strongest square is. */
function fades(c: Context, id: BandId, region: RegionId, to: LatLon): { expected: boolean; end: number | null } {
  const middle = c.track(c.anchor(region));
  if (!middle) return { expected: true, end: null };
  const ends: (number | null)[] = [];
  if (middle.level(id) !== 'closed') ends.push(middle.closes(id));
  // The second path only matters when the first is about to close or already has
  if (!ends.length || (ends[0] !== null && ends[0] < c.now + 2 * HOUR)) {
    const square = c.track(to)!;
    if (square.level(id) !== 'closed') ends.push(square.closes(id));
  }
  return { expected: ends.length > 0, end: latest(ends) };
}
/** null, "no end in sight", beats every time. */
const latest = (ends: (number | null)[]): number | null => (!ends.length || ends.includes(null) ? null : Math.max(...(ends as number[])));

function heardFar(c: Context): Live[] {
  const out: Live[] = [];
  for (const h of c.live) {
    if (h.pairs < 2 || !c.far.includes(h.region) || !c.can(h.band) || !band(h.band).f2) continue;
    // Aim at the strongest square, but not on the word of a single pair if there is a better
    // witness: one report with a mistyped locator would turn the beam into the ocean
    const squares = c.input.reception!.paths.filter((p) => p.band === h.band && p.region === h.region), proven = squares.filter((p) => p.pairs >= 2);
    const to = (proven.length ? proven : squares).reduce((a, b) => (b.snr > a.snr ? b : a)), km = c.away(to), grade = gradeOf(to.snr);
    if (to.snr < FAINTEST || !c.workable(grade, h.band) || km <= NEARBY_KM) continue; // the near edge of a big region is still next door
    const { expected, end } = fades(c, h.band, h.region, to), closing = end !== null && end <= c.now + HOUR;
    out.push({
      band: h.band, region: h.region, pairs: h.pairs, grade, to: { lat: to.lat, lon: to.lon }, bearing: c.bearing(to), expected, end, closing,
      value: worth(c, h.band, h.region, km, { grade, pairs: h.pairs }) + (closing ? 5 : 0) - (expected ? 0 : 3),
    });
  }
  return out.sort((a, b) => b.value - a.value || spoke(a.band, a.region).localeCompare(spoke(b.band, b.region)));
}

/** Without a forecast yesterday is the best guess: the whole hour after which it went quiet. */
function lastedUntil(c: Context, id: BandId, region: RegionId): number | null {
  if (!c.yesterday(c.now, id, region)) return null;
  for (let h = 1; h <= 8; h++) {
    if (!c.yesterday(c.now + h * HOUR, id, region)) return Math.floor(c.now / HOUR + h) * HOUR;
  }
  return null;
}

const turn = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

function liveItem(c: Context, lead: Live, others: Live[]): { item: Candidate; regions: RegionId[] } {
  // Both halves of a continent within one beam width go by the continent's name
  const twin = others.find((o) => together(o.region, lead.region) && turn(o.bearing, lead.bearing) <= 35 && o.closing === lead.closing);
  const place = (twin && together(twin.region, lead.region)) ?? placeName(lead.region, lead.to);
  const group = twin ? [lead, twin] : [lead], end = latest(group.map((g) => g.end));
  const label = c.label(lead.band), aim = capital(c.point(lead.bearing));
  const heard = `${plural(group.reduce((n, g) => n + g.pairs, 0), 'pair')} heard in the last ${c.input.reception!.minutes} min, ${strength(c, lead.grade, lead.band)}.`;
  const base = {
    band: lead.band, region: lead.region, bearing: lead.bearing, to: lead.to, proof: 'heard' as const, tone: 'go' as const,
    start: null, panel: 'bands' as const, score: lead.value + (twin ? 1 : 0),
    short: twin && `${label} ${place}`.length <= SHORT_MAX ? `${label} ${place}` : tag(lead.band, lead.region),
  };
  const regions = group.map((g) => g.region);
  if (lead.closing) {
    return { regions, item: {
      ...base, id: `closing:${lead.band}:${lead.region}`, kind: 'closing', end,
      title: title(`${label} closing to ${place}`, `${label} to ${place}`),
      detail: say(`${aim} first: ${heard}`, ['The forecast closes it soon.', 'Closing soon.']),
    } };
  }
  // Other directions worth turning the beam for
  const also = others.filter((o) => o !== twin && turn(o.bearing, lead.bearing) > 20 && c.away(o.to) > 3000 && o.value > lead.value - 15)
    .map((o) => `${placeName(o.region, o.to)} ${heading(o.bearing)}`);
  const quiet = c.hasForecast ? null : lastedUntil(c, lead.band, lead.region);
  return { regions, item: {
    ...base, id: `opening:${lead.band}:${lead.region}`, kind: 'opening', end: end ?? quiet,
    title: title(`${label} to ${place}`),
    detail: say(`${aim}: ${heard}`, !lead.expected && 'Not in the forecast, so be quick.', quiet !== null && 'It lasted until then yesterday.',
      also.length > 0 && [`Also ${list(also.slice(0, 2))}.`, `Also ${also[0]}.`]),
  } };
}

// ── Forecast ────────────────────────────────────────────────────────────────

/** The forecast says open, no report says so. */
function unconfirmed(c: Context, skip: (r: RegionId, b: BandId) => boolean): Candidate[] {
  const out: Candidate[] = [];
  for (const region of c.far) {
    const track = c.track(c.anchor(region));
    if (!track) return out;
    const id = HF_BANDS.map((b) => b.id).filter((b) => c.can(b) && track.level(b) === 'open' && !skip(region, b))
      .sort((a, b) => offBest(a, track.at(0)) - offBest(b, track.at(0)))[0];
    if (!id) continue;
    const end = track.closes(id), bearing = c.bearing(track.to), aim = capital(c.point(bearing)), way = `${c.label(id)} to ${placeName(region)}`;
    out.push({
      id: `opening:${id}:${region}`, kind: 'opening', start: null, end, proof: 'forecast', tone: 'watch', panel: 'planner',
      band: id, region, bearing, to: track.to, short: tag(id, region), title: title(`Try ${way}`, way),
      score: worth(c, id, region, track.km, null) - (c.hasReception ? 14 : 4) - (end !== null && end <= c.now + HOUR ? 8 : 0),
      detail: c.hasReception
        ? say(`${aim} and call: open by forecast, but nobody was heard there in the last ${c.input.reception!.minutes} min.`)
        : say(`${aim}: open by forecast, with no reception reports from around here to confirm it.`),
    });
  }
  return out.sort(byScore);
}

/** What the forecast opens in the coming day, preferably where yesterday agreed. */
function ahead(c: Context, busy: (r: RegionId, b: BandId) => boolean): Candidate[] {
  const out: Candidate[] = [];
  for (const region of c.far) {
    const track = c.track(c.anchor(region));
    if (!track) break;
    for (const { id } of HF_BANDS) {
      if (!c.can(id) || busy(region, id) || track.level(id) === 'open') continue;
      for (const w of track.stretches(id)) {
        if (w.long < 45 * MIN) continue;
        // The best hour of yesterday inside the same stretch
        let seen: { grade: Grade; pairs: number } | null = null;
        for (let t = w.start; t < Math.min(w.end ?? Infinity, w.start + 6 * HOUR); t += HOUR) {
          const h = c.yesterday(t, id, region);
          if (h && h.pairs >= 2 && c.workable(h.grade, id) && (!seen || h.pairs > seen.pairs)) seen = h;
        }
        const known = c.past.length > 0, wait = w.start - c.now;
        const sunTime = (((w.start / HOUR + c.here.lon / 15) % 24) + 24) % 24;
        const bearing = c.bearing(track.to), aim = capital(c.point(bearing));
        const lasts = w.end === null ? 'from then on' : `until ${c.at(w.end)}`;
        out.push({
          id: `opening:${id}:${region}`, kind: 'opening', start: w.start, end: w.end, proof: 'forecast', tone: 'watch', panel: 'planner',
          band: id, region, bearing, to: track.to, short: tag(id, region), title: title(`${c.label(id)} to ${placeName(region)}`),
          score: worth(c, id, region, track.km, seen) - (seen ? 8 : known ? 18 : 12)
            - (wait <= 3 * HOUR ? 0 : 6 + ramp(wait, 3 * HOUR, 20 * HOUR) * 6) - (sunTime < 6 ? 5 : 0), // few people get up for it
          detail: seen ? say([
            `${aim}: ${plural(seen.pairs, 'pair')} heard around then yesterday, and the forecast keeps it open ${lasts}.`,
            `${aim}: heard around then yesterday, and open ${lasts} by forecast.`])
            : say(`${aim}: open ${lasts} by forecast${known ? ', though nobody was heard then yesterday' : ''}.`),
        });
      }
    }
  }
  return out.sort(byScore);
}

/** No forecast at all: what was heard yesterday and isn't yet today. */
function likeYesterday(c: Context, busy: (r: RegionId, b: BandId) => boolean): Candidate[] {
  const out: Candidate[] = [], hour = Math.floor(c.now / HOUR) * HOUR;
  for (const region of c.far) for (const { id } of HF_BANDS) {
    if (!c.can(id) || busy(region, id) || !c.regular.has(spoke(id, region))) continue;
    const heardAt = (h: number) => {
      const y = c.yesterday(hour + h * HOUR, id, region);
      return y && y.pairs >= 2 && c.workable(y.grade, id) ? y : null;
    };
    if (heardAt(0)) continue; // should be there by now and isn't
    const h = Array.from({ length: 18 }, (_, i) => i + 1).find(heardAt);
    if (!h) continue;
    let last = h; while (last < 23 && heardAt(last + 1)) last++;
    const start = hour + h * HOUR, end = hour + (last + 1) * HOUR, to = c.anchor(region), bearing = c.bearing(to);
    out.push({
      id: `opening:${id}:${region}`, kind: 'opening', start, end, proof: 'heard', tone: 'watch', panel: 'bands',
      band: id, region, bearing, to, short: tag(id, region), title: title(`${c.label(id)} to ${placeName(region)}`),
      score: worth(c, id, region, c.away(to), heardAt(h)) - 10 - ramp(h, 3, 18) * 4,
      detail: say(`${capital(c.point(bearing))}: heard yesterday until ${c.at(end)}.`, 'There is no forecast to check it against.'),
    });
  }
  return out.sort(byScore);
}

// ── Close to home, and nothing at all ───────────────────────────────────────

/** The everyday item: which band carries to stations within a day's drive. */
function nearby(c: Context): Candidate | null {
  const base = { kind: 'opening' as const, start: null, end: null, panel: 'bands' as const, region: c.home };
  const words = (id: BandId) => ({ id: `opening:near:${id}`, band: id, title: `${c.label(id)} for nearby contacts`, short: `${c.label(id)} nearby` });
  const sums = new Map<BandId, { pairs: number; db: number }>();
  for (const p of c.input.reception?.paths ?? []) {
    if (p.km > NEARBY_KM || !band(p.band)?.f2 || !c.can(p.band)) continue;
    const s = sums.get(p.band) ?? { pairs: 0, db: 0 };
    s.pairs += p.pairs; s.db += p.pairs * p.snr;
    sums.set(p.band, s);
  }
  const [top, next] = [...sums].map(([id, s]) => ({ id, pairs: s.pairs, grade: gradeOf(s.db / s.pairs) }))
    .filter((b) => b.pairs >= 3 && c.workable(b.grade, b.id))
    .map((b) => ({ ...b, rank: Math.log2(b.pairs) + (b.grade === 'voice' ? 2 : b.grade === 'cw' ? 1 : 0) }))
    .sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  if (top) {
    return {
      ...base, ...words(top.id), proof: 'heard', tone: 'go', score: 34 + Math.min(4, top.rank / 3),
      detail: say(`For nets and parks: ${plural(top.pairs, 'pair')} heard within ${c.about(NEARBY_KM, 900)}, ${strength(c, top.grade, top.id)}.`, next && `${c.label(next.id)} is next best.`),
    };
  }
  const ring = c.ring();
  const pick = HF_BANDS.map((b) => b.id).filter((id) => c.can(id) && ring.filter((t) => t.level(id) === 'open').length >= 3)
    .map((id) => ({ id, off: ring.reduce((s, t) => s + offBest(id, t.at(0)), 0) })).sort((a, b) => a.off - b.off)[0];
  return pick ? {
    ...base, ...words(pick.id), proof: 'forecast', tone: 'watch', score: 32,
    detail: say(`For nets and parks: open within ${c.about(NEARBY_KM, 900)} by forecast, with no reports to confirm it.`),
  } : null;
}

/** Neither forecast nor reports: somebody's general opinion is better than nothing. */
function rated(c: Context): Candidate[] {
  const table = c.dark ? c.input.ratings?.night : c.input.ratings?.day;
  const good = HF_BANDS.map((b) => b.id).filter((id) => c.can(id) && table?.[id] === 'Good').slice(0, 3);
  if (!good.length) return [];
  const names = c.labels(good);
  return [{
    id: `opening:rated:${c.dark ? 'night' : 'day'}`, kind: 'opening', start: null, end: null, proof: 'forecast', tone: 'watch', panel: 'bands', score: 40,
    ...(good.length === 1 ? { band: good[0] } : {}), title: title(`${names} rated good`), short: `${c.label(good[0])} rated good`,
    detail: "HamQSL's general rating. There is no forecast and no reception report for your own station right now.",
  }];
}

// ── All of it ───────────────────────────────────────────────────────────────

/** One item per band and at most two per region, for now and for later. */
export function openings(c: Context): Candidate[] {
  const all = heardFar(c), now: Candidate[] = [], later: Candidate[] = [];
  const bands = new Set<BandId>(), named = new Map<RegionId, number>();
  const full = (r: RegionId) => (named.get(r) ?? 0) >= 2;
  const name = (rs: RegionId[]) => rs.forEach((r) => named.set(r, (named.get(r) ?? 0) + 1));

  for (const l of all) {
    if (bands.has(l.band) || full(l.region)) continue;
    const { item, regions } = liveItem(c, l, all.filter((o) => o !== l && o.band === l.band));
    bands.add(l.band); name(regions); now.push(item);
  }
  const isHeard = (r: RegionId, b: BandId) => c.heard.has(spoke(b, r));
  for (const u of unconfirmed(c, isHeard)) {
    // A region we already hear on another band doesn't need a guess as well
    if (bands.has(u.band!) || named.has(u.region!) || all.some((l) => l.region === u.region)) continue;
    bands.add(u.band!); name([u.region!]); now.push(u);
  }

  const busy = (r: RegionId, b: BandId) => isHeard(r, b) || now.some((o) => o.band === b && o.region === r);
  const coming = c.hasForecast ? ahead(c, busy) : likeYesterday(c, busy);
  if (!now.length && coming.length) {
    // The band is dead: say what to wait for, before what is best
    const first = coming.reduce((a, b) => (b.start! < a.start! ? b : a));
    later.push({ ...first, score: Math.max(56, first.score), detail: say('Nothing far is open now, and this comes first.', [first.detail, `${capital(c.point(first.bearing!))}.`]) });
    name([first.region!]);
  }
  for (const a of coming) {
    if (later.some((x) => x.band === a.band) || full(a.region!)) continue;
    name([a.region!]); later.push(a);
  }
  const near = nearby(c), found = [...now, ...later, ...(near ? [near] : [])];
  return found.length ? found : rated(c);
}
