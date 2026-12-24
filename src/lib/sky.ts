// The colour of the sky for a given height of the sun, from the horizon up.
// Chosen by eye against photographs of clear skies, then toned down so that the
// brightest noon still sits comfortably beside dark panels.

import { DAY, sunElevation } from './sun.ts';

export type RGB = [number, number, number];

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (t: number) => t * t * (3 - 2 * t);

// In a theme with only one colour the sky has that colour too, as light and as dark as the real one
let tint: RGB | null = null;
/** `white` is what white turns into; #ffffff leaves nature as it is. */
export const dye = (white: string) => { tint = /^#(?!f{6})[0-9a-f]{6}$/i.test(white) ? hex(white) : null; };
export const dyed = (c: RGB): RGB => { if (!tint) return c; const l = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; return [tint[0] * l, tint[1] * l, tint[2] * l]; };
/** A colour of something in the sky, the same in every theme that has more than one. */
export const natural = (h: string, alpha = 1): string => css(dyed(hex(h)), alpha);

// sun elevation, colour at the horizon, about a third of the way up, at the top
const STOPS: [number, RGB, RGB, RGB][] = ([
  [-18, '#0b2029', '#081922', '#06131b'],
  [-12, '#163848', '#0e2736', '#081a27'],
  [-8,  '#4a5866', '#1c3b52', '#0f2a3e'],
  [-4,  '#c98a5c', '#3f6079', '#1b4059'],
  [-1,  '#efae67', '#6c8697', '#2d5a78'],
  [3,   '#f1cd92', '#88adb8', '#396e90'],
  [10,  '#cfd6c0', '#7fabbd', '#3d779c'],
  [25,  '#a9cdd1', '#6ba5bf', '#3a7ba2'],
  [60,  '#9cc8d2', '#5f9fbd', '#3478a1'],
] as [number, string, string, string][]).map(([e, a, b, c]) => [e, hex(a), hex(b), hex(c)]);

/** `up` runs from 0 at the horizon to 1 at the top of the picture. */
export function skyColor(elevation: number, up: number): RGB {
  let i = 0;
  while (i < STOPS.length - 2 && STOPS[i + 1][0] <= elevation) i++;
  const [e0, a0, b0, c0] = STOPS[i], [e1, a1, b1, c1] = STOPS[i + 1];
  const t = Math.max(0, Math.min(1, (elevation - e0) / (e1 - e0)));
  const low = mix(a0, a1, t), mid = mix(b0, b1, t), top = mix(c0, c1, t);
  return dyed(up < 0.3 ? mix(low, mid, smooth(up / 0.3)) : mix(mid, top, smooth((up - 0.3) / 0.7)));
}

/** 0 in full daylight, 1 once the sky is dark: for stars, city lights, shading. */
export const darkness = (elevation: number): number => smooth(Math.max(0, Math.min(1, (-elevation - 1) / 11)));

/** A day of sky over a place as a CSS background, from left to right. */
export const skyStrip = (from: number, lat: number, lon: number): string =>
  `linear-gradient(90deg, ${Array.from({ length: 49 }, (_, i) => css(skyColor(sunElevation(from + (i * DAY) / 48, lat, lon), 0.3))).join(',')})`;

export const css = (c: RGB, alpha = 1): string => `rgb(${c.map(Math.round).join(' ')}${alpha < 1 ? ` / ${alpha}` : ''})`;
