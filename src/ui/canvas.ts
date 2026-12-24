// Small helpers for the drawn parts: sharp at any pixel ratio, sized by CSS.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTheme } from '../data/theme.ts';

/** The size of an element in CSS px, following it as it changes, even if it appears later. */
export function useSize<T extends HTMLElement>(ref: RefObject<T | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const watch = useRef<{ el: T | null; ro: ResizeObserver | null }>({ el: null, ro: null });
  useLayoutEffect(() => {
    const el = ref.current, seen = watch.current;
    if (el === seen.el) return;
    seen.ro?.disconnect(); seen.el = el; seen.ro = null;
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    seen.ro = new ResizeObserver(read);
    seen.ro.observe(el);
  });
  useEffect(() => { const seen = watch.current; return () => { seen.ro?.disconnect(); seen.el = null; seen.ro = null; }; }, []);
  return size;
}

/** Physical pixels per CSS pixel, capped: beyond 2 nobody sees the difference but everybody pays. */
export const pixelRatio = (): number => Math.min(2, Math.max(1, window.devicePixelRatio || 1));

/** `scale` below 1 draws coarser than the screen shows, for pictures that have to follow a hand. */
export function fit(canvas: HTMLCanvasElement, w: number, h: number, scale = 1): CanvasRenderingContext2D {
  const r = pixelRatio() * scale, W = Math.max(1, Math.round(w * r)), H = Math.max(1, Math.round(h * r));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

/** Goes up by one whenever a drawing may have been lost: a graphics reset, or waking from sleep. */
export function useRevived(ref: RefObject<HTMLCanvasElement | null>): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const c = ref.current, again = () => setN((v) => v + 1), woke = () => { if (!document.hidden) again(); };
    c?.addEventListener('contextrestored', again);
    document.addEventListener('visibilitychange', woke);
    return () => { c?.removeEventListener('contextrestored', again); document.removeEventListener('visibilitychange', woke); };
  }, [ref]);
  return n;
}

/** Draws when anything in `deps` or the theme changes, and again once the fonts have loaded. */
export function useDraw(ref: RefObject<HTMLCanvasElement | null>, size: { w: number; h: number }, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const fonts = useFontsReady(), revived = useRevived(ref), look = useTheme().id;
  useEffect(() => {
    if (ref.current && size.w > 0 && size.h > 0) draw(fit(ref.current, size.w, size.h), size.w, size.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, fonts, revived, look, ...deps]);
}

let ready = typeof document === 'undefined' || !document.fonts, loading: Promise<void> | null = null;
/** Asks for the two typefaces by name. A canvas alone doesn't make the browser fetch them, and what is drawn first would keep the wrong letters. */
const loadFonts = () => (loading ??= Promise.all(['--display', '--text'].map((name) => document.fonts.load(`600 16px ${token(name)}`))).then(() => {}, () => {}).then(() => { ready = true; }));
export function useFontsReady(): boolean {
  const [ok, setOk] = useState(ready);
  useEffect(() => { if (!ok) void loadFonts().then(() => setOk(true)); }, [ok]);
  return ok;
}

const cache = new Map<string, string>();
/** A colour or font from the stylesheet, by name: token('--ink'). */
export function token(name: string): string {
  const key = `${document.documentElement.dataset.theme || ''}${name}`;
  let v = cache.get(key);
  if (v === undefined) { v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); if (v) cache.set(key, v); }
  return v;
}
export const rem = (): number => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** A little randomness that is the same every time, for stars and textures. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const useLatest = <T,>(v: T) => { const r = useRef(v); r.current = v; return r; };
