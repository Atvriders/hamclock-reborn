import { useMemo, useRef } from 'react';
import type { Net, NetAhead } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { band as bandInfo } from '../lib/bands.ts';
import { ago, mhz, time, when } from '../lib/format.ts';
import { HOUR } from '../lib/sun.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './nets.css';

export const about = 'Nets whose check-in list is open on NetLogger at this moment, so nearly all of them are North American. The number counts the stations following the list there; more take part by radio only. The nets to come are the ones that met at the same hour on most days of the past week: nobody publishes a timetable, but most of them turn up again.';

/** On at least this many of the past seven days: a habit, not a coincidence */
const HABIT = 4;

/** The frequency and the mode have their own columns, so the name needn't repeat them. */
function shortName(n: { name: string; band: Net['band']; mode: string }): string {
  const m = n.band ? bandInfo(n.band).metres : 0, mode = n.mode.replace(/[^\w]/g, '');
  const s = n.name.replace(new RegExp(`\\b${m}\\s?-?(?:m|meters?|metres?)\\b`, 'i'), ' ').replace(mode ? new RegExp(`\\b${mode}\\b`, 'i') : /$^/, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 4 && !/^nets?$/i.test(s) ? s : n.name;
}
const short = (ms: number) => ago(ms).replace(' min', 'm').replace(' h', 'h');
const habit = (n: NetAhead) => (n.days > 1 ? `on ${n.days} of the last 7 days` : 'a week ago');

export function Nets({ big }: PanelProps) {
  const feed = useData((s) => s.now?.nets), coming = useData((s) => s.now?.netsAhead.data ?? null), now = useNow(60_000);
  const { bands, timeMode } = useSettings(), pick = useApp((s) => s.pickBand), picked = useApp((s) => s.band), look = useApp((s) => s.look);
  const box = useRef<HTMLDivElement>(null), { h } = useSize(box);
  const can = (n: Net | NetAhead) => !bands.length || (n.band !== null && bands.includes(n.band));
  const live = useMemo(() => [...(feed?.data ?? [])].sort((a, b) => Number(can(b)) - Number(can(a)) || b.listeners - a.listeners || a.since - b.since),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feed, bands]);
  const next = (coming ?? []).filter((n) => n.start > now && (big || (n.days >= HABIT && can(n) && n.start < now + 12 * HOUR)));

  const row = (n: Net) => (
    <button type="button" className="nets-row" data-off={!can(n) || undefined} data-on={picked === n.band || undefined} onClick={() => n.band && pick(picked === n.band ? null : n.band)}
      data-tip={[n.name, `${mhz(n.khz)} MHz ${n.mode}`, n.control && `Net control ${n.control}`, `${n.listeners} ${n.listeners === 1 ? 'station follows' : 'stations follow'} it on NetLogger`, `Since ${time(n.since, timeMode)}`, !can(n) && 'Not on one of your bands'].filter(Boolean).join('\n')}>
      <span className="nets-freq">{mhz(n.khz)}</span>
      <span className="nets-name">{roomy ? n.name : shortName(n)}</span>
      <span className="nets-mode">{n.mode}</span>
      <span className="nets-count">{n.listeners}</span>
      <span className="nets-time">{short(now - n.since)}</span>
      {roomy && <span className="nets-more">{n.control && `Net control ${n.control}, `}since {time(n.since, timeMode)}</span>}
    </button>
  );
  const ahead = (n: NetAhead) => (
    <button type="button" className="nets-row" data-next data-off={(big && (n.days < HABIT || !can(n))) || undefined} onClick={() => { if (n.band) pick(n.band); look(n.start); }}
      data-tip={`${n.name}\n${mhz(n.khz)} MHz ${n.mode}\nMet at this hour ${habit(n)}\nThe list usually opens at ${when(n.start, timeMode, now)}, the net some minutes later`}>
      <span className="nets-freq">{mhz(n.khz)}</span>
      <span className="nets-name">{roomy ? n.name : shortName(n)}</span>
      <span className="nets-mode">{n.mode}</span>
      <span className="nets-start">{n.start - now < HOUR ? `in ${short(n.start - now)}` : time(n.start, timeMode)}</span>
      {roomy && <span className="nets-more">{`${big ? 'Met' : 'Expected: met'} ${habit(n)}`}</span>}
    </button>
  );

  // Whatever is on the air comes first, but a list with some room always says what comes next
  const room = h / rem(), roomy = big || (h > 0 && (live.length + Math.min(3, next.length)) * 2.5 <= room);
  const rows = Math.max(1, Math.floor(room / (roomy ? 2.5 : 1.58))), kept = next.length && rows >= 4 ? Math.min(next.length, 1 + Math.floor((rows - 4) / 3)) : 0;
  const items: (Net | NetAhead)[] = [...live.slice(0, Math.max(live.length ? 1 : 0, rows - kept)), ...next];

  return (
    <Body feeds={[feed]} empty={!!feed?.data && !live.length && !next.length && 'No nets on the air right now.'}
      note={live.length ? `${live.length} on the air` : next.length ? `next at ${time(next[0].start, timeMode)}` : undefined}>
      {big ? (
        <div className="columns">
          <section><h3>On the air</h3>{live.length ? <Rows big items={live} height={2.5} id={(n) => n.id} className="nets" render={row} /> : <p className="fine">None right now.</p>}</section>
          <section><h3>Expected in the next 24 hours</h3>{next.length ? <Rows big items={next} height={2.5} id={(n) => n.id} className="nets" render={ahead} /> : <p className="fine">The past week is still being read.</p>}</section>
        </div>
      ) : (
        <div ref={box} className="nets-box">
          <Rows items={items} height={roomy ? 2.5 : 1.58} id={(n) => n.id} className="nets" render={(n) => ('start' in n ? ahead(n) : row(n))} />
        </div>
      )}
    </Body>
  );
}
