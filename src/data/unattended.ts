// What a screen on the wall has to do for itself: come back to the present when somebody
// leaves it showing another hour, and pick up a new version of this page once one is installed.
import { trueNow } from './api.ts';
import { useApp } from './store.ts';

const MINUTE = 60_000, TRIED = 'hamclock_updated_to';

/** The script a page loads; its name changes with every version. */
export const scriptOf = (html: string): string | null => /<script[^>]*\ssrc="([^"]*\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? null;

/** Is this a moment when changing the screen disturbs nobody? */
export const quiet = (idle: number, s: { dialog: unknown; big: unknown; target: unknown }): boolean =>
  !s.dialog && idle > (s.big || s.target ? 30 : 5) * MINUTE;

let started = false;
export function startUnattended() {
  if (started) return;
  started = true;
  let touched = Date.now();
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove']) {
    window.addEventListener(e, () => { touched = Date.now(); }, { passive: true, capture: true });
  }
  setInterval(() => {
    const { at, look } = useApp.getState();
    if (at !== null && (at <= trueNow() || Date.now() - touched > 10 * MINUTE)) look(null);
  }, MINUTE / 2);

  // While developing there is no built script, and nothing to do
  const running = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src');
  if (!running) return;
  const tried = { get: () => { try { return sessionStorage.getItem(TRIED); } catch { return null; } }, set: (v: string) => { try { sessionStorage.setItem(TRIED, v); return true; } catch { return false; } } };
  setInterval(async () => {
    if (!quiet(Date.now() - touched, useApp.getState())) return;
    try {
      const page = await fetch('/index.html', { cache: 'no-store' });
      const newer = page.ok ? scriptOf(await page.text()) : null;
      // Once per version: if something between here and the server keeps handing out the old page, leave it
      if (!newer || newer === running || tried.get() === newer) return;
      // A reload in the middle of an installation would leave an error page nobody is there to clear
      if (!(await fetch(newer)).ok || !tried.set(newer)) return;
      window.location.reload();
    } catch { /* the server is away; look again later */ }
  }, 10 * MINUTE);
}
