import { useMemo, useRef, type CSSProperties } from 'react';
import type { BandId, Contest, ModeGroup } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings } from '../data/store.ts';
import { useViewTime } from '../data/clock.ts';
import { band as bandInfo, BANDS } from '../lib/bands.ts';
import { dayName, span, time, until, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './contests.css';

export const about = 'Dates, times and modes come from the WA7BNM Contest Calendar; click a name for the rules there. Thick bars are the big contests that fill the bands, thin ones the weekly sessions. Names in grey are outside your modes or bands.';

const WEEK = 7 * DAY;
const SOURCE = 'https://www.contestcalendar.com/';
const GROUP: Record<Contest['modes'][number], ModeGroup> = { CW: 'cw', SSB: 'voice', FM: 'voice', RTTY: 'digital', Digital: 'digital' };

// ── Names ───────────────────────────────────────────────────────────────────

/** In a list of contests the word "contest" says nothing. The mode after the comma does, so it is kept apart and never cut off. */
function nameOf(full: string): { name: string; mode: string } {
  const [, head, mode = ''] = /^(.*?)(?:, ([\w-]{2,8}))?$/.exec(full)!;
  const name = head.replace(/^His Maj\. /, '').replace(/^North American/, 'NA').replace(/^Worldwide\b|\bWorldwide(?= DX)/, 'WW').replace(/\bInter\. /, '');
  const short = name.replace(/ (?:Contest|Challenge)(?= \(|$)/, '');
  return { name: short.length > 3 ? short : name, mode };
}
const nickname = (full: string) => { const { name, mode } = nameOf(full); return mode ? `${name} ${mode}` : name; };

/** Contests on a single band carry it in their name. */
function onlyBand(name: string): BandId | null {
  const m = /top\s?band/i.test(name) ? 160 : Number(/\b(160|80|40|20|15|10|6|2)[\s-]?(?:m|met(?:er|re)s?)\b/i.exec(name)?.[1] ?? /\btest (160|80|40|20|15|10)$/i.exec(name)?.[1]);
  return BANDS.find((b) => b.metres === m)?.id ?? null;
}
const isVhf = (name: string) => /\b[VU]HF\b/i.test(name);

// ── Times ───────────────────────────────────────────────────────────────────

const day = (t: number, mode: TimeMode) => dayName(t, mode, 0);
const clock = (t: number, mode: TimeMode) => time(t, mode).replace('Z', '');
/** "Sat 26 Dec 15:00 to Sun 27 Dec 14:59Z", "Wed 23 Dec 11:45 to 13:00Z" */
const whole = (c: Contest, mode: TimeMode) =>
  `${day(c.start, mode)} ${clock(c.start, mode)} to ${day(c.start, mode) === day(c.end, mode) ? '' : `${day(c.end, mode)} `}${time(c.end, mode)}`;
/** "48 h", as contesters say it. The calendar ends some at 23:59, which is a day and not 23 hours 59. */
const long = (c: Contest) => { const ms = Math.ceil((c.end - c.start) / 300_000) * 300_000; return ms < 40 * HOUR ? span(ms) : `${Math.round(ms / HOUR)} h`; };
const left = (ms: number) => `${ms > 10 * HOUR ? span(Math.round(ms / HOUR) * HOUR) : span(ms)} left`;

/** One line per day: "Wed 23 Dec 13:00 and 19:00Z" */
function sessions(parts: Contest[], mode: TimeMode): string[] {
  if (parts.length === 1) return [whole(parts[0], mode)];
  const days = new Map<string, string[]>();
  for (const c of parts) { const d = day(c.start, mode); days.set(d, [...(days.get(d) ?? []), clock(c.start, mode)]); }
  return [...days].map(([d, at]) => `${d} ${at.length > 1 ? `${at.slice(0, -1).join(', ')} and ` : ''}${at[at.length - 1]}${mode === 'utc' ? 'Z' : ''}`);
}

// ── The week ────────────────────────────────────────────────────────────────

/** One contest, or all sessions of a weekly one. */
interface Row { name: string; size: Contest['size']; modes: Contest['modes']; url: string | null; parts: Contest[]; on: Contest | null; next: Contest | null; mine: boolean; weight: number }

function weekOf(list: Contest[], from: number, t: number, does: (c: Contest) => boolean): Row[] {
  const byName = new Map<string, Contest[]>();
  for (const c of list) if (c.end > from && c.start < from + WEEK) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
  return [...byName.values()].map((parts): Row => {
    const [c] = parts, on = parts.find((p) => p.start <= t && p.end > t) ?? null, next = parts.find((p) => p.start > t) ?? null, mine = does(c);
    // What fills the bands, then what is on, then what this operator could enter
    const weight = (c.size === 'major' ? 100 : c.size === 'normal' ? 50 : 20) + (on ? 40 : 0) - (mine || c.size === 'major' ? 0 : 30) - (c.start - from) / WEEK;
    return { name: c.name, size: c.size, modes: c.modes, url: c.url, parts, on, next, mine, weight };
  }).sort((a, b) => a.parts[0].start - b.parts[0].start || b.weight - a.weight);
}

interface Axis { from: number; mode: TimeMode; days: { t: number; end: number; name: string; weekend: boolean }[]; shade: string }
const share = (t: number, from: number) => Math.max(0, Math.min(1, (t - from) / WEEK));

/** Seven days from now, cut at midnight. */
function axisOf(from: number, mode: TimeMode): Axis {
  const days: Axis['days'] = [];
  for (let t = from; t < from + WEEK;) {
    const d = new Date(t), end = mode === 'utc' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const wd = mode === 'utc' ? d.getUTCDay() : d.getDay();
    days.push({ t, end: Math.min(end, from + WEEK), name: day(t, mode), weekend: wd === 0 || wd === 6 });
    t = end;
  }
  const at = (t: number) => `${(share(t, from) * 100).toFixed(2)}%`;
  const stops = days.flatMap((d, i) => {
    const fill = d.weekend ? 'var(--raised)' : 'transparent', start = i ? `calc(${at(d.t)} + 1px)` : '0%';
    return [...(i ? [`var(--midnight) ${at(d.t)}`, `var(--midnight) ${start}`] : []), `${fill} ${start}`, `${fill} ${at(d.end)}`];
  });
  return { from, mode, days, shade: `linear-gradient(90deg, ${stops.join(', ')})` };
}

/** In rem: the thinnest a bar may be, the air beside the words, and about how wide the words are. */
const THIN = 0.24, GAP = 0.3;
const widthOf = (text: string) => [...text].reduce((sum, c) => sum + (/[\dZ]/.test(c) ? 0.49 : /[ :]/.test(c) ? 0.21 : 0.37), 0);

/** The bars of one row, and a few words in the first gap that holds them. `width` is the track's, in rem. */
function Track({ r, axis, t, width, words }: { r: Row; axis: Axis; t: number; width: number; words: 'all' | 'left' }) {
  const x = (at: number) => share(at, axis.from) * width;
  const bars = r.parts.map((c) => { const a = Math.min(x(c.start), width - THIN); return { c, a, b: Math.max(x(c.end), a + THIN) }; });
  const i = bars.findIndex((b) => b.c === (r.on ?? r.next)), end = bars[bars.length - 1].b;
  let word: { text: string; from: number; to: number; before?: boolean } | undefined;
  if (i >= 0 && (r.on || words === 'all')) {
    const { c, a, b } = bars[i], start = time(c.start, axis.mode), say = left(c.end - t);
    // A time to the left of a bar reads as its start; to the right it needs a word, or it reads as its end
    word = (r.on ? [{ text: say, from: b, to: bars[i + 1]?.a ?? width }, { text: say, from: end, to: width }, { text: say, from: 0, to: bars[0].a, before: true }]
      : [{ text: start, from: i ? bars[i - 1].b : 0, to: a, before: true }, { text: `${bars.length > 1 ? 'next at' : c.end - c.start > 3 * HOUR ? 'from' : 'at'} ${start}`, from: end, to: width }])
      .find((w) => w.to - w.from >= widthOf(w.text) + 2 * GAP);
  }
  return (
    <span className="contests-track" style={{ backgroundImage: axis.shade }}>
      {bars.map(({ c, a, b }) => <i key={c.id} data-size={r.size} data-on={r.on === c || undefined} style={{ left: `${a}rem`, width: `${b - a}rem` }} />)}
      {word && <em data-on={!!r.on || undefined} style={{ left: `${word.from + GAP}rem`, right: `${width - word.to + GAP}rem`, textAlign: word.before ? 'right' : 'left' }}>{word.text}</em>}
    </span>
  );
}

function Days({ axis, width }: { axis: Axis; width: number }) {
  return (
    <span className="contests-days" style={{ backgroundImage: axis.shade }}>
      {axis.days.map((d) => {
        const w = share(d.end - d.t, 0) * width;
        return w > 1.3 && <b key={d.t} data-weekend={d.weekend || undefined} style={{ left: `${share(d.t, axis.from) * width}rem`, width: `${w}rem` }}>{w > 3.2 ? d.name.replace(/ \w+$/, '') : d.name.slice(0, 3)}</b>;
      })}
    </span>
  );
}

const Credit = () => <a className="contests-credit" href={SOURCE} target="_blank" rel="noopener noreferrer">WA7BNM Contest Calendar</a>;

function Name({ full }: { full: string }) {
  const { name, mode } = nameOf(full);
  return <span className="contests-name"><span>{name}</span>{mode && <span>{mode}</span>}</span>;
}
/** The whole name, linked to its page. The mode is left off when the next column says it. */
function Linked({ c }: { c: Pick<Contest, 'name' | 'url' | 'modes'> }) {
  const [only, ...more] = c.modes, name = only && !more.length ? c.name.replace(new RegExp(`, ${only}$`), '') : c.name;
  return <span className="contests-name">{c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{name}</a> : <span>{name}</span>}</span>;
}

// ── The panel ───────────────────────────────────────────────────────────────

export function Contests({ big }: PanelProps) {
  const feed = useData((s) => s.now?.contests), { bands, modes, timeMode } = useSettings(), { t, live, now } = useViewTime(60_000);
  const { rows, later } = useMemo(() => {
    const can = (b: BandId) => !bands.length || bands.includes(b), list = feed?.data ?? [];
    const does = (c: Contest) => {
      const only = onlyBand(c.name);
      return (!modes.length || !c.modes.length || c.modes.some((m) => modes.includes(GROUP[m]))) && (only ? can(only) : !isVhf(c.name) || can('6m') || can('2m'));
    };
    return { rows: weekOf(list, now, t, does), later: list.filter((c) => c.size === 'major' && c.start >= now + WEEK).map((c) => ({ ...c, mine: does(c) })) };
  }, [feed, now, t, bands, modes]);
  const axis = useMemo(() => axisOf(now, timeMode), [now, timeMode]);
  const on = rows.filter((r) => r.on).length;

  const List = big ? Everything : Week;
  return (
    <Body feeds={[feed]} className="contests" note={on ? <><b>{on}</b> on {live ? 'now' : `at ${time(t, timeMode)}`}</> : `none on ${live ? 'now' : `at ${time(t, timeMode)}`}`}
      empty={!!feed?.data && !rows.length && !later.length && 'No contests in the next 7 days.'}>
      <List rows={rows} later={later} axis={axis} t={t} live={live} />
    </Body>
  );
}

interface Lists { rows: Row[]; later: (Contest & { mine: boolean })[]; axis: Axis; t: number; live: boolean }

/** The vertical line at the moment the screen has been moved to. At the present that is the left edge itself. */
const At = ({ axis, t, start, width }: { axis: Axis; t: number; start: number; width: number }) =>
  <i className="contests-at" style={{ left: `${start + share(t, axis.from) * width}rem` }} />;

function Week({ rows, later, axis, t, live }: Lists) {
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box), { bands } = useSettings(), em = rem(), mode = axis.mode;
  const width = w / em, names = Math.max(8.9, Math.min(12, width * 0.38)), track = Math.max(4, width - names - 0.45);
  const tip = adviceFor(rows, bands), space = h / em - 0.95 - (tip ? 1 : 0), room = Math.max(1, Math.floor(space / (space < 5 ? 0.93 : 1.2)));
  // The heaviest that fit, back in order of time; in a quiet week the big ones after it fill up the list
  const keep = new Set([...rows].sort((a, b) => b.weight - a.weight).slice(0, room)), after = later.slice(0, Math.max(0, room - rows.length));
  const group = (n: number): CSSProperties => ({ flex: `${n} 1 0`, maxHeight: `${n * 1.9}rem` });
  const tipOf = (r: Row) => [r.name, r.modes.join(', '),
    ...r.parts.map((c) => `${whole(c, mode)}, ${c.start <= t && c.end > t ? left(c.end - t) : c.start > t ? until(c.start - t) : 'over'}`),
    !r.mine && 'Not in your modes or on your bands'].filter(Boolean).join('\n');

  return (
    <div ref={box} className="contests-week" style={{ '--contests-cols': `${names}rem minmax(0, 1fr)` } as CSSProperties}>
      {w > 0 && (
        <>
          <div className="contests-head"><Credit /><Days axis={axis} width={track} /></div>
          <div className="contests-rows" style={group(keep.size)}>
            {rows.filter((r) => keep.has(r)).map((r) => (
              <div key={r.name} className="contests-row" data-size={r.size} data-other={!r.mine || undefined} data-tip={tipOf(r)}>
                <Name full={r.name} /><Track r={r} axis={axis} t={t} width={track} words="all" />
              </div>
            ))}
            {!live && keep.size > 0 && <At axis={axis} t={t} start={names + 0.45} width={track} />}
          </div>
          {after.length > 0 && (
            <div className="contests-rows" style={group(after.length)}>
              {after.map((c) => (
                <div key={c.id} className="contests-row" data-size={c.size} data-other={!c.mine || undefined} data-tip={[c.name, c.modes.join(', '), whole(c, mode)].filter(Boolean).join('\n')}>
                  <Name full={c.name} /><span className="contests-date">{day(c.start, mode)}, {until(c.start - axis.from)}</span>
                </div>
              ))}
            </div>
          )}
          {tip && <p className="contests-foot">{tip}</p>}
        </>
      )}
    </div>
  );
}

/** Opened large: every session with its exact time, and the big ones after this week. */
function Everything({ rows, later, axis, t, live }: Lists) {
  const box = useRef<HTMLDivElement>(null), { w } = useSize(box), { bands } = useSettings(), mode = axis.mode;
  const width = w / rem() - 0.7, wide = width > 46, names = Math.min(17, width * 0.265), track = width - names - 4.8 - 16 - 4.6 - 4 * 0.8;
  const tip = adviceFor(rows, bands), cols = wide ? `${names}rem 4.8rem 16rem 4.6rem minmax(0, 1fr)` : 'minmax(0, 1fr) auto';
  const facts = (c: Contest, parts: Contest[]) => (
    <>
      <span className="contests-modes" data-tip={c.modes.length ? undefined : 'The calendar doesn’t say which modes'}>{c.modes.join(', ') || '–'}</span>
      <span className="contests-when">{sessions(parts, mode).map((s) => <span key={s}>{s}</span>)}</span>
      <span className="contests-long">{long(c)}{parts.length > 1 && ' each'}</span>
    </>
  );
  return (
    <div ref={box} className="contests-all" data-narrow={!wide || undefined} style={{ '--contests-cols': cols } as CSSProperties}>
      {w > 0 && (
        <>
          <div className="contests-head"><Credit />{wide && <><span /><span /><span /><Days axis={axis} width={track} /></>}</div>
          {tip && <p className="contests-foot">{tip}</p>}
          <div className="contests-rows">
            {rows.map((r) => (
              <div key={r.name} className="contests-row" data-size={r.size} data-other={!r.mine || undefined}>
                <Linked c={r} />{facts(r.parts[0], r.parts)}
                {wide ? <Track r={r} axis={axis} t={t} width={track} words="left" /> : r.on && <span className="contests-date" data-on>{left(r.on.end - t)}</span>}
              </div>
            ))}
            {!live && wide && rows.length > 0 && <At axis={axis} t={t} start={width - track} width={track} />}
          </div>
          {later.length > 0 && <h3>The next big ones</h3>}
          {later.map((c) => (
            <div key={c.id} className="contests-row" data-size={c.size} data-other={!c.mine || undefined}>
              <Linked c={c} />{facts(c, [c])}<span className="contests-date">{until(c.start - axis.from)}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** What stays quiet while a big one is on. */
function adviceFor(rows: Row[], bands: BandId[]): string {
  const on = rows.filter((r) => r.on && r.size === 'major'), single = on.length ? onlyBand(on[0].name) : null;
  if (!on.length) return '';
  if (on.some((r) => !isVhf(r.name) && !onlyBand(r.name))) {
    // By common agreement no contest uses these
    const free = (['30m', '17m', '12m'] as BandId[]).filter((b) => !bands.length || bands.includes(b)).map((b) => bandInfo(b).metres);
    return free.length ? `${free.length > 1 ? `${free.slice(0, -1).join(', ')} and ` : ''}${free[free.length - 1]} m stay${free.length > 1 ? '' : 's'} contest-free` : '';
  }
  return `${nickname(on[0].name)} is on ${single ? `${bandInfo(single).label} only` : '6 m and up only'}`;
}
