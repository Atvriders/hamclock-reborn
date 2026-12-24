import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { PanelId } from '../data/types.ts';
import { useLog, useLogFeed, useShownLog } from '../data/log.ts';
import { useApp, useSettings } from '../data/store.ts';
import { bandsIn } from '../lib/log.ts';
import { solve, type Cell as Place } from '../layout/solver.ts';
import { PANELS } from '../panels/index.ts';
import { NoteContext } from '../ui/Panel.tsx';
import { WorldMap } from '../map/WorldMap.tsx';
import { Failsafe } from './Failsafe.tsx';

const TURN = 20_000;
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Where the log goes: on the wide panel under the map, or the next best one that is on the screen. */
const HOSTS: PanelId[] = ['planner', 'bands', 'brief', 'dx'];

/** What there is to lay out, the most important first. `alone`: only the map, and the log in a place of its own. */
export function usePanels(): { panels: PanelId[]; alone: boolean } {
  const { order, hidden } = useSettings();
  return useMemo(() => {
    const shown = order.filter((p) => !hidden.includes(p)), alone = !shown.length && !hidden.includes('log');
    return { panels: ['map', ...(alone ? ['planner' as const] : shown)], alone };
  }, [order, hidden]);
}

/**
 * Everything below the sky: the map in the middle and the panels around it. On wide
 * windows the world carries on underneath the panels, out to the window's edges.
 */
export function Stage({ w, h, em, pad }: { w: number; h: number; em: number; pad: number }) {
  const { hidden, logFront } = useSettings(), { panels, alone } = usePanels(), key = useApp((s) => s.qrzKey), large = useApp((s) => s.big === 'log');
  // The log is a tab on another panel; with every one of them switched off it has the place under the map to itself
  const withLog = !hidden.includes('log'), front = withLog && (logFront || alone);
  const plan = useMemo(() => solve(w / em, h / em, panels), [w, h, em, panels]);
  const beside = HOSTS.find((p) => panels.includes(p)), host = withLog ? plan.cells.find((c) => beside && c.ids.includes(beside)) ?? plan.cells[0] : null;
  const tall = plan.height * em;
  useLogFeed(front || large);
  const contacts = useShownLog(), all = useLog((s) => s.contacts), fresh = useLog((s) => s.fresh);
  const log = useMemo(() => (front && key ? { contacts, fresh, bands: bandsIn(all) } : null), [front, key, contacts, fresh, all]);
  return (
    <main className="stage" data-mode={plan.mode} style={{ height: tall }}>
      {plan.map && (
        <WorldMap width={w + 2 * pad} height={plan.mode === 'wide' ? tall + 2 * pad : plan.map.h * em + pad}
          free={{ x: plan.map.x * em + pad, y: plan.map.y * em + pad, w: plan.map.w * em, h: plan.map.h * em }} log={log} />
      )}
      {plan.cells.map((c) => <Cell key={c.ids[0]} place={alone ? { ...c, ids: [] } : c} log={c === host} front={c === host && front} />)}
    </main>
  );
}

const box = (c: Place): CSSProperties => ({ left: `${c.x}rem`, top: `${c.y}rem`, width: `${c.w}rem`, height: `${c.h}rem` });

/** One place on the stage. Panels that share it take turns, unless someone is looking at one. The log doesn't: it comes when it is picked, and stays. */
function Cell({ place, log, front }: { place: Place; log: boolean; front: boolean }) {
  const { ids } = place, set = useApp((s) => s.set);
  const [turn, setTurn] = useState(0), [note, setNote] = useState<HTMLElement | null>(null);
  const [paused, setPaused] = useState(false), until = useRef(0);
  const open = useApp((s) => s.open);
  const names: PanelId[] = log ? [...ids, 'log'] : ids, i = front ? ids.length : turn % ids.length, id = names[i];

  useEffect(() => {
    if (ids.length < 2 || front || paused || calm()) return;
    const wait = Math.max(TURN, until.current - Date.now());
    const t = setTimeout(() => setTurn((n) => n + 1), wait);
    return () => clearTimeout(t);
  }, [ids.length, front, paused, turn]);

  const { title, Component } = PANELS[id as keyof typeof PANELS];
  return (
    <section className="panel" data-panel={id} style={box(place)} aria-label={title}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setPaused(true)} onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}>
      <header className="panel-top">
        <div className="panel-names">
          {names.map((p, n) => {
            const name = PANELS[p as keyof typeof PANELS].title;
            return n === i
              ? <h2 key={p}><button type="button" onClick={() => open(p)} data-tip="Open large">{name}</button></h2>
              : <button key={p} type="button" className="other" onClick={() => { if (p === 'log') { set({ logFront: true }); return; } until.current = Date.now() + 180_000; setTurn(n); if (front) set({ logFront: false }); }}>{name}</button>;
          })}
        </div>
        <span className="panel-note" ref={setNote} />
      </header>
      <NoteContext.Provider value={note}>
        <Failsafe key={id} name={title}><Component big={false} /></Failsafe>
      </NoteContext.Provider>
    </section>
  );
}

/** One panel over everything else, with room for the whole list. */
export function Large() {
  const big = useApp((s) => s.big), open = useApp((s) => s.open);
  const [note, setNote] = useState<HTMLElement | null>(null), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (big && d && !d.open) d.showModal(); }, [big]);
  if (!big || big === 'map') return null;
  const { title, Component, about } = PANELS[big as keyof typeof PANELS];
  return (
    <dialog ref={ref} className="large" aria-label={title} onClose={() => open(null)} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <section className="panel" data-panel={big}>
        <header className="panel-top">
          <h2>{title}</h2><span className="panel-note" ref={setNote} />
          <button type="button" className="close" onClick={() => ref.current?.close()}>Close</button>
        </header>
        <NoteContext.Provider value={note}>
          <Failsafe key={big} name={title}><Component big /></Failsafe>
        </NoteContext.Provider>
        <p className="about">{about}</p>
      </section>
    </dialog>
  );
}
