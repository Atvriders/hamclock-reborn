// One shared heartbeat, so a hundred components don't each run a timer.
import { useSyncExternalStore } from 'react';
import { trueNow } from './api.ts';
import { useApp } from './store.ts';

type Beat = { every: number; value: number; subs: Set<() => void>; timer: ReturnType<typeof setTimeout> | null };
const beats = new Map<number, Beat>();

function beat(every: number): Beat {
  let b = beats.get(every);
  if (!b) { b = { every, value: Math.floor(trueNow() / every) * every, subs: new Set(), timer: null }; beats.set(every, b); }
  return b;
}
function run(b: Beat) {
  const now = trueNow();
  b.value = Math.floor(now / b.every) * b.every;
  b.subs.forEach((f) => f());
  b.timer = setTimeout(() => run(b), b.every - (now % b.every) + 4);
}

/** The time, rounded down to a multiple of `every` ms, updating on that beat. */
export function useNow(every = 60_000): number {
  const b = beat(every);
  return useSyncExternalStore((f) => {
    b.subs.add(f);
    if (!b.timer) run(b);
    return () => { b.subs.delete(f); if (!b.subs.size && b.timer) { clearTimeout(b.timer); b.timer = null; } };
  }, () => b.value);
}

/** The moment the screen is showing: the playhead if it has been moved, else now. */
export function useViewTime(every = 60_000): { t: number; live: boolean; now: number } {
  const now = useNow(every), at = useApp((s) => s.at);
  return { t: at ?? now, live: at === null, now };
}
