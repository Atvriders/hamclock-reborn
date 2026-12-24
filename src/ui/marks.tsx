// Small drawn signs. One stroke weight, round ends, 24-unit grid.
import type { BriefItem, ModeGroup } from '../data/types.ts';
import { heading } from '../lib/format.ts';

/** Which way to turn the antenna, readable at a glance. */
export function Dial({ deg }: { deg: number }) {
  return (
    <svg className="dial" viewBox="-20 -20 40 40" role="img" aria-label={`Heading ${heading(deg)}`}>
      <circle r="15.5" />
      <g transform={`rotate(${deg})`}><path className="gap" d="M-7.500-13.600A15.500 15.500 0 0 1 7.500-13.600" /><path className="needle" d="M0-20 5.200-11.200 0-13-5.200-11.200Z" /></g>
      <text y="3.900">{Math.round(deg) % 360}</text>
    </svg>
  );
}

const SIGNS: Record<string, string> = {
  opening: 'M4 14c4-9 12-9 16 0M4 19h16', closing: 'M4 14c4-9 12-9 16 0M4 19h16',
  dx: 'M12 21V9M12 9 7 4m5 5 5-5M8 21h8', dxpedition: 'M4 20h16M7 20 12 6l5 14M12 6V3l5 1.7L12 6',
  contest: 'M12 7v5.5l3.5 2M12 21a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM9.5 2h5',
  satellite: 'm9.5 9.5 5 5M7 12l5-5 5 5-5 5-5-5ZM3 8l5-5 2.5 2.5-5 5L3 8Zm10.500 10.500 5-5L21 16l-5 5-2.500-2.500Z',
  greyline: 'M3 17h18M6.500 17a5.500 5.500 0 0 1 11 0M12 5v3M4.600 9.600l2 1.700M19.400 9.600l-2 1.700M8 21h8',
  activator: 'm3 19 6-11 4 7 2.500-4L21 19H3Z', vhf: 'M5 12h14M8 7v10M12 5v14M16 8v8M4 12v0',
  space: 'M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9ZM12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.700 1.700M17.300 17.300 19 19M5 19l1.700-1.700M17.300 6.700 19 5',
  weather: 'M13 2 6 13.500h5L10 22l8-12h-5.500L13 2Z', moon: 'M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10Z',
  meteor: 'M14 14 4 4M17 11l-6-6M11 17l-6-6M18.500 18.500a2.500 2.500 0 1 0-3.500-3.500 2.500 2.500 0 0 0 3.500 3.500Z',
  net: 'M4 6h16v10H11l-4 4v-4H4V6Z',
};
export function Sign({ kind }: { kind: BriefItem['kind'] }) {
  return <svg className="sign" viewBox="0 0 24 24" aria-hidden><path d={SIGNS[kind]} /></svg>;
}

/**
 * The name. The H of HQ is two masts with the sun coming up between them, drawn on the
 * typeface's own grid (1000 to the em, capitals 688 high); public/icon.svg is the same H.
 */
export function Brand() {
  return (
    <h1 className="brand" aria-label="HamHQ">
      <span aria-hidden>Ham<b><svg viewBox="0 0 764 688"><path className="sun" d="M244 316a138 138 0 0 1 276 0Z" /><path className="land" d="M232 316h300v136H232Z" /><path d="M60 0h172v688H60ZM532 0h172v688H532Z" /></svg>Q</b></span>
    </h1>
  );
}

/** Voice a disc, CW a diamond, digital a square: the same signs as on the map. */
export const ModeMark = ({ group }: { group: ModeGroup | null }) => (
  <svg className="mode-mark" data-group={group ?? 'other'} viewBox="0 0 10 10" aria-hidden>
    {group === 'cw' ? <path d="M5 .2 9.800 5 5 9.800 .2 5Z" /> : group === 'digital' ? <rect x="1.600" y="1.600" width="6.800" height="6.800" /> : <circle cx="5" cy="5" r="3.800" />}
  </svg>
);

/** The openness colours, as a small square with words beside it in a list. */
export const Reach = ({ level, tip }: { level: number; tip?: string }) => <i className="reach" data-level={level} data-tip={tip} role="img" aria-label={tip ?? ''} />;
