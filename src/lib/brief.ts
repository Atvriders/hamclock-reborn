// The brief: what to do with the next half hour, and what to be ready for.
//
// Every part looks at one kind of opportunity and gives each find a score from
// 0 to 100; choose() picks at most 14 of them, best first. Roughly:
//
//   95-100  lightning, a blackout on your side of the Earth
//   89-95   stations and places on the operator's watch list
//   65-89   a rare country that can be worked from here now
//   62-90   a geomagnetic storm going on
//   30-78   openings: the farther and the less usual, the higher
//   20-65   everything planned: contests, DXpeditions, passes, nets
//
// Same input, same output: nothing here reads a clock or rolls dice.
import type { BriefItem } from '../data/types.ts';
import { choose } from './brief/choose.ts';
import { localWeather, spaceWeather } from './brief/conditions.ts';
import { makeContext, type BriefInput, type Candidate, type Context } from './brief/context.ts';
import { contests } from './brief/contests.ts';
import { dx, dxpeditions } from './brief/dx.ts';
import { activators, nets } from './brief/local.ts';
import { openings } from './brief/openings.ts';
import { greyline, meteors, moon, satellites, vhf } from './brief/sky.ts';

export type { BriefInput, BriefPrefs } from './brief/context.ts';

export function makeBrief(input: BriefInput): BriefItem[] {
  const c = makeContext(input);
  // A part that trips over a strange row costs its own items, not the whole list
  const run = (find: (c: Context) => Candidate[]): Candidate[] => {
    try { return find(c); } catch (e) { console.error('Part of the brief is missing:', e); return []; }
  };
  const stations = run(dx);
  return choose([
    ...stations, ...run((x) => dxpeditions(x, stations)),
    ...[localWeather, spaceWeather, openings, contests, satellites, greyline, vhf, meteors, moon, activators, nets].flatMap(run),
  ], input.now);
}
