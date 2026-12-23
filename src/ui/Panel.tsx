// What every panel body is built from. The frame around it (title, turns, opening
// large) belongs to the stage, so a panel only says what's inside.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Feed } from '../data/types.ts';
import { useNow } from '../data/clock.ts';
import { ago } from '../lib/format.ts';
import { rem, useFontsReady, useSize } from './canvas.ts';

export interface PanelProps {
  /** opened large: show everything, scrolling is fine */
  big: boolean;
}

/** The right end of the panel's title bar, where it can write a few words. */
export const NoteContext = createContext<HTMLElement | null>(null);
export function Note({ children }: { children: ReactNode }) {
  const at = useContext(NoteContext);
  return at ? createPortal(children, at) : null;
}

type AnyFeed = Pick<Feed<unknown>, 'data' | 'at' | 'freshMs' | 'error' | 'source'>;

/**
 * Shows its children once there is something to show. Before that it says what it's
 * waiting for; when the newest data is old it says how old, in the title bar.
 */
export function Body({ feeds, note, empty, children, className = '' }: {
  /** the feeds this panel can't do without */
  feeds: (AnyFeed | null | undefined)[];
  note?: ReactNode;
  /** set when the data is fine but there is nothing in it, e.g. "No nets on the air." */
  empty?: string | false | null;
  children: ReactNode;
  className?: string;
}) {
  const now = useNow(60_000);
  const missing = feeds.filter((f) => !f || f.data === null);
  const old = feeds.filter((f) => f && f.data !== null && f.at !== null && now - f.at > f.freshMs).map((f) => f!.at!);
  const oldest = old.length ? Math.min(...old) : null;
  const text = oldest !== null ? <em className="old">{ago(now - oldest)} old</em> : note;

  if (missing.length === feeds.length && feeds.length) {
    const why = missing.find((f) => f?.error);
    return (
      <div className="waiting" role="status">
        {why ? <p>{why.source} {why.error}. Trying again.</p> : <><i /><i /><i /></>}
      </div>
    );
  }
  return (
    <>
      {text != null && <Note>{text}</Note>}
      {empty ? <div className="waiting"><p>{empty}</p></div> : <div className={`body ${className}`}>{children}</div>}
    </>
  );
}

/**
 * A list that fills its space exactly: as many rows as fit, spread evenly, and the
 * number left out handed to `onHidden`. Opened large it shows all and scrolls.
 */
export function Rows<T>({ items, height, render, id, big, onHidden, className = '', max = 1.45 }: {
  items: T[];
  /** smallest row height in rem; a row must never need more */
  height: number;
  render: (item: T, i: number) => ReactNode;
  id: (item: T) => string;
  big?: boolean;
  onHidden?: (n: number) => void;
  className?: string;
  /** how much a row may stretch to fill the space */
  max?: number;
}) {
  const ref = useRef<HTMLUListElement>(null), { h } = useSize(ref);
  const fit = big ? items.length : Math.max(1, Math.floor((h + 1) / (height * rem())));
  const shown = h || big ? items.slice(0, fit) : [];
  const hidden = items.length - shown.length;
  useEffect(() => { if (h || big) onHidden?.(hidden); }, [hidden, h, big, onHidden]);
  return (
    <ul ref={ref} className={`rows ${className}`} data-big={big || undefined} style={{ '--row': `${height}rem`, '--row-max': `${height * max}rem` } as CSSProperties}>
      {shown.map((it, i) => <li key={id(it)}>{render(it, i)}</li>)}
    </ul>
  );
}

/** A few sentences, the most important first. One that doesn't fit the lines there are is left out whole. */
export function Say({ parts, lines = 2, className = '' }: { parts: string[]; lines?: number; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null), { w } = useSize(ref), text = parts.join(' '), fonts = useFontsReady();
  const [fit, setFit] = useState<{ key: string; n: number }>({ key: '', n: parts.length }), key = `${text}/${lines}/${w}/${fonts}`, n = fit.key === key ? fit.n : parts.length;
  // Before the screen is drawn: take away the last sentence until the rest fits
  useLayoutEffect(() => { const el = ref.current; if (el && w && el.scrollHeight > el.clientHeight + 1 && n > 1) setFit({ key, n: n - 1 }); }, [key, n, w]);
  return <p ref={ref} className={`say ${className}`} style={{ WebkitLineClamp: lines }} data-tip={n < parts.length ? text : undefined}>{parts.slice(0, n).join(' ')}</p>;
}

/** A number people look for first, with its name and a word on what it means. */
export function Stat({ label, value, unit, hint, tone, tip }: {
  label: string; value: ReactNode; unit?: string; hint?: ReactNode; tone?: 'good' | 'watch' | 'bad'; tip?: string;
}) {
  return (
    <div className="stat" data-tone={tone} data-tip={tip}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value ?? '–'}{value != null && unit && <small>{unit}</small>}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}
