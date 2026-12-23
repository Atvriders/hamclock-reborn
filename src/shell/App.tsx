import { useEffect, useState } from 'react';
import { startData, useData } from '../data/api.ts';
import { useSettings, useStation } from '../data/store.ts';
import { startUnattended } from '../data/unattended.ts';
import { useNow } from '../data/clock.ts';
import { rootSize } from '../layout/solver.ts';
import { sunElevation } from '../lib/sun.ts';
import { ago } from '../lib/format.ts';
import { Tip } from '../ui/Tip.tsx';
import { Large, Stage } from './Stage.tsx';
import { Sky } from './Sky.tsx';
import { Dialogs } from './Dialogs.tsx';

/** Header height in rem; the stage gets the rest. */
const HEAD = { phone: 15.7, normal: 9.25 };

export function App() {
  const { text, theme } = useSettings(), here = useStation(), now = useNow(60_000);
  const [win, setWin] = useState(() => ({ w: document.documentElement.clientWidth, h: window.innerHeight }));
  useEffect(() => { startData(); startUnattended(); }, []);
  useEffect(() => {
    let id = 0;
    const read = () => { cancelAnimationFrame(id); id = requestAnimationFrame(() => setWin({ w: document.documentElement.clientWidth, h: window.innerHeight })); };
    window.addEventListener('resize', read);
    return () => { cancelAnimationFrame(id); window.removeEventListener('resize', read); };
  }, []);

  const em = rootSize(win.w, win.h, text);
  const day = theme === 'day' || (theme === 'sun' && sunElevation(now, here.lat, here.lon) > -2);
  document.documentElement.style.fontSize = `${em}px`;
  document.documentElement.dataset.theme = day ? 'day' : 'night';

  const phone = win.w < 700, head = phone ? HEAD.phone : HEAD.normal, pad = 0.625;
  return (
    <div className="app" data-phone={phone || undefined} style={{ '--head': `${head}rem`, '--pad': `${pad}rem` } as React.CSSProperties}>
      <Sky />
      <Offline />
      <Stage w={win.w - 2 * pad * em} h={win.h - (head + 2 * pad) * em} em={em} pad={pad * em} />
      <Large />
      <Dialogs />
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
