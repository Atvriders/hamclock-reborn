// From everything that was found to a short list worth reading.
import type { BriefItem } from '../../data/types.ts';
import { HOUR } from '../sun.ts';
import type { Candidate } from './context.ts';

export const PLACES = 14;
/** No kind may crowd out the others, however good its day is. */
const MOST: Partial<Record<BriefItem['kind'], number>> = {
  opening: 5, dx: 5, dxpedition: 3, contest: 3, closing: 2, satellite: 2, space: 2, vhf: 2, weather: 3,
};
/** Below this an item is only noise, even as the best of its kind. */
const FLOOR = 18;
/** Each further item of a kind counts a little less, so the top of the list is a mixture. */
const STEP = 4;

const better = (a: Candidate, b: Candidate): number => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function choose(found: Candidate[], now: number): BriefItem[] {
  // What is open now and what opens later are two different questions
  const sort = (c: Candidate) => (c.kind === 'opening' && c.start !== null && c.start > now ? 'opening later' : c.kind);
  const counter = () => { const n = new Map<string, number>(); return { of: (k: string) => n.get(k) ?? 0, add: (k: string) => { n.set(k, (n.get(k) ?? 0) + 1); } }; };

  const seen = counter();
  const list = found.sort(better).map((c) => {
    const nth = seen.of(sort(c));
    seen.add(sort(c));
    return c.must || c.tone === 'warn' ? c : { ...c, score: c.score - STEP * nth };
  }).filter((c) => c.must || c.score >= FLOOR).sort(better);

  const taken = new Map<string, Candidate>(), kinds = counter(), sorts = counter();
  const take = (c: Candidate) => {
    if (taken.size >= PLACES || taken.has(c.id)) return;
    taken.set(c.id, c); kinds.add(c.kind); sorts.add(sort(c));
  };
  // What can't be left out, then the best of every kind, then whatever is best
  list.filter((c) => c.tone === 'warn' || c.must).forEach(take);
  list.forEach((c) => { if (!sorts.of(sort(c))) take(c); });
  list.forEach((c) => { if (kinds.of(c.kind) < (MOST[c.kind] ?? 1)) take(c); });

  return [...taken.values()].sort(better).map(({ must: _, when, ...c }): BriefItem => ({
    ...c,
    score: Math.round(Math.max(0, Math.min(100, c.score))),
    when: when ?? (c.start === null || c.start <= now ? 'now' : c.start - now <= 3 * HOUR ? 'soon' : 'later'),
  }));
}
