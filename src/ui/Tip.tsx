// One tooltip for the whole page. Anything with data-tip="…" gets it, on hover,
// touch and keyboard focus; drawn parts call showTip themselves.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Spot = { text: string; x: number; y: number } | null;
let put: (s: Spot) => void = () => {};
export const showTip = (text: string | null, x = 0, y = 0) => put(text ? { text, x, y } : null);

export function Tip() {
  const [spot, setSpot] = useState<Spot>(null), box = useRef<HTMLDivElement>(null);
  put = setSpot;

  useEffect(() => {
    let from: Element | null = null;
    const find = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null);
    const over = (e: PointerEvent) => {
      const el = find(e);
      if (el) { from = el; setSpot({ text: el.dataset.tip!, x: e.clientX, y: e.clientY }); } else if (from) { from = null; setSpot(null); }
    };
    const focus = (e: FocusEvent) => {
      const el = find(e);
      if (!el || !el.matches(':focus-visible')) return;
      const r = el.getBoundingClientRect(); from = el;
      setSpot({ text: el.dataset.tip!, x: r.left + r.width / 2, y: r.bottom });
    };
    const off = () => { from = null; setSpot(null); };
    document.addEventListener('pointermove', over, { passive: true });
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', off);
    document.addEventListener('pointerdown', off);
    document.documentElement.addEventListener('pointerleave', off);
    return () => {
      document.removeEventListener('pointermove', over); document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', off); document.removeEventListener('pointerdown', off);
      document.documentElement.removeEventListener('pointerleave', off);
    };
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !spot) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 10;
    const x = Math.max(m, Math.min(window.innerWidth - w - m, spot.x + 14));
    const y = spot.y + 18 + h > window.innerHeight - m ? spot.y - h - 12 : spot.y + 18;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(m, y))}px)`;
  }, [spot]);

  return spot ? <div ref={box} className="tip" role="tooltip">{spot.text}</div> : null;
}
