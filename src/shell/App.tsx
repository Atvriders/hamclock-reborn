import { useEffect, useMemo, useState } from 'react';
import { startData, useData } from '../data/api.ts';
import { useSettings } from '../data/store.ts';
import { startUnattended } from '../data/unattended.ts';
import { useNow } from '../data/clock.ts';
import { useTheme } from '../data/theme.ts';
import { bannerRoom, rootSize } from '../layout/solver.ts';
import { ago } from '../lib/format.ts';
import { dye } from '../lib/sky.ts';
import type { Theme } from '../lib/themes.ts';
import { token } from '../ui/canvas.ts';
import { Tip } from '../ui/Tip.tsx';
import { Large, Stage, usePanels } from './Stage.tsx';
import { Sky } from './Sky.tsx';
import { Banner, BannerHeight, bannerWanted } from './Banner.tsx';
import { Dialogs } from './Dialogs.tsx';
import { Failsafe } from './Failsafe.tsx';
import './banner.css';

/** Header height in rem; the stage gets the rest. */
const HEAD = { phone: 15.7, normal: 9.25 };

/** Dresses the page. Done before anything below is put together, so that every drawing already finds the new colours. */
function wear(t: Theme) {
  const root = document.documentElement;
  if (root.dataset.theme === t.id && root.dataset.tone === (t.light ? 'light' : 'dark')) return;
  root.dataset.theme = t.id; root.dataset.tone = t.light ? 'light' : 'dark';
  dye(token('--tint'));
}
/** The browser's own bars, and the colour the page starts in next time (see index.html). */
function rememberGround() {
  const ground = token('--ground');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground);
  try { localStorage.setItem('hamhq_ground', ground); } catch { /* private window */ }
}

export function App() {
  const { text, banner } = useSettings(), look = useTheme(), { panels } = usePanels();
  const [win, setWin] = useState(() => ({ w: document.documentElement.clientWidth, h: window.innerHeight }));
  useEffect(() => { startData(); startUnattended(); }, []);
  useEffect(() => {
    let id = 0;
    const read = () => { cancelAnimationFrame(id); id = requestAnimationFrame(() => setWin({ w: document.documentElement.clientWidth, h: window.innerHeight })); };
    window.addEventListener('resize', read);
    return () => { cancelAnimationFrame(id); window.removeEventListener('resize', read); };
  }, []);

  const em = rootSize(win.w, win.h, text);
  document.documentElement.style.fontSize = `${em}px`;
  wear(look);
  useEffect(rememberGround, [look]);

  const phone = win.w < 700, head = phone ? HEAD.phone : HEAD.normal, pad = 0.625;
  const w = win.w / em - 2 * pad, h = win.h / em - head - 2 * pad, wanted = bannerWanted(banner, win.h / em, phone);
  // Rounded down: half a pixel too much can cost the layout
  const strip = useMemo(() => Math.floor((phone ? wanted : bannerRoom(wanted, w, h, panels)) * em), [phone, wanted, w, h, panels, em]);
  return (
    <div className="app" data-phone={phone || undefined} style={{ '--head': `${head}rem`, '--strip': `${strip}px`, '--pad': `${pad}rem` } as React.CSSProperties}>
      {strip > 0 && <Failsafe name="The banner"><Banner h={strip} /></Failsafe>}
      <Sky />
      <Offline />
      <Stage w={w * em} h={h * em - strip} em={em} pad={pad * em} />
      <Large />
      <BannerHeight.Provider value={strip}><Dialogs /></BannerHeight.Provider>
      <Tip />
    </div>
  );
}

/** Says so when the server has been silent for a while, instead of pretending. */
function Offline() {
  const since = useData((s) => s.silentSince), last = useData((s) => s.lastAnswer), now = useNow(30_000), off = useData((s) => s.clockOff);
  if (since !== null && now - since > 60_000) return <p className="notice" role="status">No answer from the server for {ago(now - since)}. {last ? 'Showing the last data received.' : 'Trying again.'}</p>;
  if (off) return <p className="notice" role="status">This device&rsquo;s clock is {ago(Math.abs(off))} {off > 0 ? 'slow' : 'fast'}. Times here are corrected; digital modes need the clock itself set right.</p>;
  return null;
}
