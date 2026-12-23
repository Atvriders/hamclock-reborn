// Contests: a full band is an invitation or a nuisance, and worth knowing either way.
import type { BandId, Contest, ModeGroup } from '../../data/types.ts';
import { BANDS } from '../bands.ts';
import { span } from '../format.ts';
import { DAY, HOUR } from '../sun.ts';
import { clean, cut, list, ramp, say, SHORT_MAX, title, type Candidate, type Context } from './context.ts';

const GROUP: Record<Contest['modes'][number], ModeGroup> = { CW: 'cw', SSB: 'voice', FM: 'voice', RTTY: 'digital', Digital: 'digital' };

/** Contests on a single band carry it in their name; the calendar doesn't say it otherwise. */
export function onlyBand(name: string): BandId | null {
  if (/top\s?band/i.test(name)) return '160m';
  const m = /\b(160|80|40|20|15|10|6|2)[\s-]?(?:m|meters?|metres?)\b/i.exec(name) ?? /\btest (160|80|40|20|15|10)$/i.exec(name);
  return m ? (BANDS.find((b) => b.metres === Number(m[1]))?.id ?? null) : null;
}

/** "ARRL Inter. DX Contest, CW" is "ARRL DX CW" on the air. */
const nickname = (name: string): string => name.replace(/,/g, '').replace(/\b(Contest|Challenge|Inter\.|International|His Maj\.)(\s|$)/gi, '')
  .replace(/North American/i, 'NA').replace(/World ?Wide/i, 'WW').replace(/-?\s?met(er|re)s?\b/i, ' m').trim();

export function contests(c: Context): Candidate[] {
  const out: Candidate[] = [], taken = new Set<string>();
  for (const k of [...(c.input.contests ?? [])].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))) {
    const wait = k.start - c.now, on = wait <= 0, left = k.end - c.now;
    if (left < 10 * 60_000 || wait > (k.size === 'major' ? 7 * DAY : k.size === 'normal' ? 2 * DAY : DAY)) continue;
    // Weekly sessions repeat through the day: the next one is enough
    if (taken.has(k.name)) continue;
    const mine = !k.modes.length || k.modes.some((m) => c.does(GROUP[m]));
    const single = onlyBand(k.name), high = /\b[VU]HF\b/i.test(k.name);
    const mayUse = high ? c.can('6m') || c.can('2m') : !single || c.can(single);
    if ((!mine || !mayUse) && k.size !== 'major') continue;
    taken.add(k.name);

    const major = k.size === 'major', busy = major && !single && !high && k.end - k.start >= 20 * HOUR;
    const modes = list([...new Set(k.modes.map((m) => (m === 'Digital' ? 'digital' : m)))]);
    const score = (major ? 60 : k.size === 'normal' ? 42 : 28) + (on ? 6 : 0) + (mine && mayUse ? 0 : -14)
      - (major ? 9 * ramp(wait, HOUR, 2 * DAY) + 8 * ramp(wait, 2 * DAY, 7 * DAY) : 9 * ramp(wait, HOUR, 2 * DAY));
    const name = clean(k.name), what = `${modes ? `${modes} contest` : 'Contest'}${single ? ` on ${c.label(single)} only` : ''}`;
    // The WARC bands and 60 m stay clear by common agreement
    const free = (['30m', '17m', '12m'] as BandId[]).filter((id) => c.can(id));
    out.push({
      id: `contest:${k.id}`, kind: 'contest', start: k.start, end: k.end, proof: 'scheduled', panel: 'contests',
      tone: on && mine && mayUse ? 'go' : 'watch', score, ...(single ? { band: single } : {}),
      title: title(name, nickname(name)), short: name.length <= SHORT_MAX ? name : cut(nickname(name), SHORT_MAX),
      detail: say(
        `${what}, ${on ? `${span(left)} left` : `${span(k.end - k.start)} long`}.`,
        major && single ? `Expect ${c.label(single)} to be full, with places rarely heard there.`
          : high ? mayUse && 'Expect 6 m and up to be busier than on most days.' : busy ? [free.length > 0 && `Expect full bands; ${c.labels(free)} stay${free.length === 1 ? 's' : ''} contest-free.`, 'Expect full bands.']
          : mine && mayUse && (on ? 'Plenty of stations calling for short, easy contacts.' : 'A good time for short, easy contacts.')),
    });
  }
  return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 4);
}
