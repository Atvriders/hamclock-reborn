// The pictures for the banner, each drawn here from nothing, for any width.
// Lengths are in hundredths of the banner's height (`u`), so that a picture looks
// the same on a phone and across a wall; wider banners get more of the landscape.
import { geoContains, geoEquirectangular, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import type { LatLon } from '../data/types.ts';
import type { Atlas } from '../map/atlas.ts';
import type { SceneId } from '../lib/themes.ts';
import { seeded, token } from '../ui/canvas.ts';

type G = CanvasRenderingContext2D;

export interface BannerPicture {
  scene: SceneId | 'plain';
  /** the large words and the line under them; '' = none */
  words: string; line: string;
  /** the operator's own picture, where it goes, and which part shows if it goes all over: 0 = top, 1 = bottom */
  photo: HTMLImageElement | null; place: 'all' | 'left' | 'right' | null; focus: number;
  light: boolean;
  here: LatLon; atlas: Atlas | null;
}
/** What the scenes are given: how much room there is between the ends, and where the words will be. */
interface Stage { w: number; h: number; u: number; left: number; right: number; /** where the words end */ clear: number; words: string; line: string; light: boolean; here: LatLon; atlas: Atlas | null }

const mix = (a: string, b: string, t: number) => `color-mix(in srgb, ${b} ${Math.round(t * 100)}%, ${a})`;
/** See-through. Written out, because fading to `transparent` on a canvas passes through grey. */
const thin = (hex: string, t: number) => `${hex}${Math.round(t * 255).toString(16).padStart(2, '0')}`;
const down = (g: G, from: number, to: number, stops: [number, string][]) => { const f = g.createLinearGradient(0, from, 0, to); for (const [at, c] of stops) f.addColorStop(at, c); return f; };
const line = (g: G, ...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
const disc = (g: G, x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };

export function paintBanner(g: G, w: number, h: number, p: BannerPicture) {
  const u = h / 100, all = p.photo && p.place === 'all', side = p.photo && !all ? Math.min(w * 0.42, (h * p.photo.naturalWidth) / Math.max(1, p.photo.naturalHeight)) : 0;
  const left = p.place === 'left' ? side : 0, right = p.place === 'right' ? side : 0;
  const s: Stage = { w, h, u, left, right, clear: 0, words: p.words, line: p.line, light: p.light, here: p.here, atlas: p.atlas };
  const size = measure(g, s, all ? 'plain' : p.scene);
  s.clear = left + size.pad + size.w;
  g.save();
  if (all) paintPhoto(g, p.photo!, 0, 0, w, h, p.focus);
  else SCENE[p.scene](g, s);
  if (side) paintPhoto(g, p.photo!, left ? 0 : w - side, 0, side, h, 0.5);
  // A theme with one colour has pictures of one colour as well
  const white = token('--tint');
  if (white !== '#ffffff') { g.globalCompositeOperation = 'saturation'; g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'multiply'; g.fillStyle = white; g.fillRect(0, 0, w, h); }
  g.restore();
  if (all && (p.words || p.line)) {
    const veil = g.createLinearGradient(0, 0, s.clear + 60 * u, 0), ground = token('--ground');
    veil.addColorStop(0, thin(ground, 0.8)); veil.addColorStop(0.6, thin(ground, 0.55)); veil.addColorStop(1, thin(ground, 0));
    g.fillStyle = veil; g.fillRect(0, 0, s.clear + 60 * u, h);
  }
  if (all) LETTERS.plain(g, s, size); else (LETTERS[p.scene as keyof typeof LETTERS] ?? LETTERS.plain)(g, s, size);
}

/** Fills the box with the picture; what doesn't fit is cut off, at `focus` from the top. */
function paintPhoto(g: G, i: HTMLImageElement, x: number, y: number, w: number, h: number, focus: number) {
  const k = Math.max(w / i.naturalWidth, h / i.naturalHeight), sw = w / k, sh = h / k;
  g.imageSmoothingQuality = 'high';
  g.drawImage(i, (i.naturalWidth - sw) / 2, (i.naturalHeight - sh) * focus, sw, sh, x, y, w, h);
}

// ── Words ───────────────────────────────────────────────────────────────────

interface Size { w: number; pad: number; big: number; small: number; font: string; under: string; gap: number }

const FACE: Record<SceneId | 'plain', { font: string; space: number; under: number }> = {
  plain: { font: '650', space: 0, under: 450 }, hill: { font: '650', space: 0, under: 450 }, stone: { font: '850', space: 0.04, under: 650 }, neon: { font: 'expanded 600', space: 0.05, under: 550 },
  chart: { font: 'semi-expanded 560', space: 0.09, under: 450 }, waterfall: { font: '800', space: 0.03, under: 600 },
};
const spaced = (g: G, em: number) => { if ('letterSpacing' in g) g.letterSpacing = `${em}px`; };

/** Makes the words as large as the height allows, then smaller until they fit the room beside the picture. */
function measure(g: G, s: Stage, scene: SceneId | 'plain'): Size {
  const { font, space, under } = FACE[scene], pad = Math.max(15 * s.u, 14) + (scene === 'stone' ? 12 * s.u : 0), room = (s.w - s.left - s.right - pad * 2) * (s.w < s.h * 7 ? 0.7 : 0.6);
  let big = s.h * (s.line ? 0.46 : 0.56), small = s.h * 0.175;
  const wide = (text: string, f: string, sp: number) => { g.font = f; spaced(g, sp); const n = g.measureText(text).width; spaced(g, 0); return n; };
  const fontOf = (px: number) => `${font} ${px}px ${token('--display')}`, underOf = (px: number) => `${under} ${px}px ${token('--text')}`;
  const a = s.words ? wide(s.words, fontOf(big), big * space) : 0, b = s.line ? wide(s.line, underOf(small), 0) : 0;
  if (a > room) big *= room / a;
  if (b > room) small *= room / b;
  return { w: Math.min(room, Math.max(a, b)), pad, big, small, font: fontOf(big), under: underOf(small), gap: big * space };
}

type Letters = (g: G, s: Stage, z: Size) => void;
/** Where the two lines stand: middle of the large words, middle of the small ones. */
const rows = (s: Stage, z: Size): [number, number] => (!s.line ? [s.h * 0.52, 0] : !s.words ? [0, s.h * 0.5] : [s.h * 0.5 - z.small * 0.62, s.h * 0.5 + z.big * 0.44 + z.small * 0.1]);

const LETTERS: Record<'plain' | 'stone' | 'neon' | 'waterfall' | 'chart', Letters> = {
  plain(g, s, z) {
    const [y1, y2] = rows(s, z), x = s.left + z.pad;
    g.save(); g.textBaseline = 'middle'; g.shadowColor = token('--ground'); g.shadowBlur = 9 * s.u;
    g.fillStyle = token('--ink'); g.font = z.font; spaced(g, z.gap); g.fillText(s.words, x, y1); spaced(g, 0);
    g.fillStyle = token('--ink-2'); g.font = z.under; g.fillText(s.line, x, y2);
    g.restore();
  },
  // Cut into the slab: dark inside, light where the lower edge catches the sun
  stone(g, s, z) {
    const [y1, y2] = rows(s, z), x = s.left + z.pad, one = token('--tint') !== '#ffffff', cut = one ? token('--ground') : '#33231a', edge = one ? token('--ink') : '#d9bf98', e = Math.max(1, 1.3 * s.u);
    g.save(); g.translate(x, s.h / 2); g.rotate(-0.012); g.translate(-x, -s.h / 2); g.textBaseline = 'middle';
    for (const [text, font, y, sp] of [[s.words, z.font, y1, z.gap], [s.line, z.under, y2, 0]] as const) {
      g.font = font; spaced(g, sp); g.fillStyle = edge; g.fillText(text, x + e, y + e); g.fillStyle = cut; g.fillText(text, x, y); spaced(g, 0);
    }
    g.restore();
  },
  neon(g, s, z) {
    const [y1, y2] = rows(s, z), x = s.left + z.pad, one = token('--tint') !== '#ffffff', a = one ? token('--gold') : '#ff5fc8', b = one ? token('--ink') : '#3be8ff';
    g.save(); g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.font = z.font; spaced(g, z.gap);
    for (const [blur, wide, alpha] of [[26, 0.1, 0.5], [12, 0.07, 0.9]]) { g.shadowColor = a; g.shadowBlur = blur * s.u; g.strokeStyle = a; g.globalAlpha = alpha; g.lineWidth = z.big * wide; g.strokeText(s.words, x, y1); }
    g.globalAlpha = 1; g.shadowBlur = 0; g.fillStyle = mix(a, '#ffffff', 0.82); g.fillText(s.words, x, y1); spaced(g, 0);
    g.font = z.under; g.strokeStyle = 'rgb(11 4 32 / 0.8)'; g.lineWidth = 7 * s.u; g.strokeText(s.line, x, y2); g.shadowColor = b; g.shadowBlur = 14 * s.u; g.fillStyle = mix(b, '#ffffff', 0.35); g.fillText(s.line, x, y2); g.fillText(s.line, x, y2);
    g.restore();
  },
  chart(g, s, z) {
    const [y1, y2] = rows(s, z), x = s.left + z.pad;
    g.save(); g.textBaseline = 'middle'; g.fillStyle = token('--ink'); g.strokeStyle = token('--panel'); g.lineWidth = 7 * s.u; g.lineJoin = 'round';
    g.font = z.font; spaced(g, z.gap); g.strokeText(s.words, x, y1); g.fillText(s.words, x, y1); spaced(g, 0);
    g.font = z.under; g.strokeText(s.line, x, y2); g.fillStyle = token('--ink-2'); g.fillText(s.line, x, y2);
    g.restore();
  },
  // The words are in the waterfall itself; only the small line is written on top
  waterfall(g, s, z) {
    const [, y2] = rows(s, z);
    g.save(); g.textBaseline = 'middle'; g.font = z.under; g.lineJoin = 'round'; g.strokeStyle = thin(token('--ground'), 0.8); g.lineWidth = 6 * s.u; g.strokeText(s.line, s.left + z.pad, y2); g.fillStyle = token('--ink'); g.fillText(s.line, s.left + z.pad, y2);
    g.restore();
  },
};

// ── Things that stand in more than one scene ────────────────────────────────

/** A beam antenna seen from the side: a boom with elements that get shorter towards the front. */
function beam(g: G, x: number, y: number, size: number, thick: number, tilt = -0.05) {
  g.save(); g.translate(x, y); g.rotate(tilt); g.lineCap = 'round';
  g.lineWidth = thick * 1.25; line(g, -size, 0, size * 1.15, 0);
  g.lineWidth = thick;
  for (const [at, half] of [[-0.95, 0.46], [-0.4, 0.42], [0.12, 0.38], [0.62, 0.35], [1.1, 0.32]]) line(g, at * size, -half * size, at * size, half * size);
  g.restore();
}
function tower(g: G, x: number, ground: number, height: number, wide: number, thick: number) {
  g.lineCap = 'round'; g.lineWidth = thick;
  const at = (k: number) => wide * (1 - 0.72 * k), n = Math.max(3, Math.round(height / (wide * 2.6)));
  line(g, x - wide, ground, x - at(1), ground - height); line(g, x + wide, ground, x + at(1), ground - height);
  g.lineWidth = thick * 0.7;
  for (let i = 0; i < n; i++) { const a = i / n, b = (i + 1) / n, f = i % 2 ? 1 : -1; line(g, x + f * at(a), ground - height * a, x - f * at(b), ground - height * b); }
}
/** Rolling land: a line made of a few slow waves, lower under the words, filled down to the bottom. */
function land(g: G, s: Stage, base: number, high: number, seed: number, fill: string): (x: number) => number {
  const r = seeded(seed), waves = [0, 1, 2].map((i) => ({ k: (0.9 + r() * 0.6) / ((150 / (i + 1)) * s.u), at: r() * 7, a: high / (i + 1.4) })), calm = (x: number) => { const t = Math.max(0, Math.min(1, (x - s.clear + 20 * s.u) / (90 * s.u))); return s.line ? 0.35 + 0.65 * t * t * (3 - 2 * t) : 1; };
  const y = (x: number) => base - calm(x) * waves.reduce((n, v) => n + v.a * (0.5 + 0.5 * Math.sin(x * v.k * 2 + v.at)), 0);
  g.beginPath(); g.moveTo(0, s.h); for (let x = 0; x <= s.w + 6; x += 6) g.lineTo(x, y(x)); g.lineTo(s.w, s.h); g.closePath(); g.fillStyle = fill; g.fill();
  return y;
}
function stars(g: G, s: Stage, low: number, seed: number, color: string) {
  const r = seeded(seed);
  for (let i = 0; i < (s.w / s.h) * 14; i++) { const x = r() * s.w, y = r() * low, b = r(); g.fillStyle = thin(color, 0.2 + 0.7 * b ** 3); disc(g, x, y, s.u * (0.5 + 0.9 * b ** 4)); }
}

// ── The scenes ──────────────────────────────────────────────────────────────

const SCENE: Record<SceneId | 'plain', (g: G, s: Stage) => void> = {
  plain(g, s) {
    g.fillStyle = token('--panel'); g.fillRect(0, 0, s.w, s.h);
    g.fillStyle = token('--gold'); g.fillRect(0, s.h - Math.max(2, 2.5 * s.u), s.w, Math.max(2, 2.5 * s.u));
  },

  /** Dusk behind a hill full of antennas, in the colours of the theme. */
  hill(g, s) {
    const { w, h, u } = s, ground = token('--ground'), sea = token('--sea-day'), deep = token('--sea-night'), sun = token('--sun'), sx = Math.max(s.clear + 60 * u, s.left + (w - s.left - s.right) * 0.7);
    g.fillStyle = s.light ? down(g, 0, h, [[0, deep], [0.6, sea], [1, mix(sea, token('--panel'), 0.7)]]) : down(g, 0, h, [[0, deep], [0.55, mix(deep, sea, 0.8)], [0.95, mix(sea, sun, 0.4)]]);
    g.fillRect(0, 0, w, h);
    if (!s.light) stars(g, s, 60 * u, 5, token('--ink'));
    const glow = g.createRadialGradient(sx, 72 * u, 0, sx, 72 * u, 190 * u);
    glow.addColorStop(0, thin(sun, 0.75)); glow.addColorStop(0.3, thin(sun, 0.28)); glow.addColorStop(1, thin(sun, 0));
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.fillStyle = mix(sun, '#ffffff', 0.25); disc(g, sx, 62 * u, 19 * u);
    land(g, s, 88 * u, 22 * u, 21, s.light ? mix(sea, token('--open-2'), 0.35) : mix(sea, ground, 0.45));
    const shade = s.light ? mix(token('--open-4'), sea, 0.25) : mix(ground, sea, 0.28), y = land(g, s, 99 * u, 20 * u, 9, shade);
    g.strokeStyle = g.fillStyle = shade;
    // From the sun outwards; what would stand behind the words or the picture is left out
    const ok = (x: number, half: number) => x - half > s.clear + 10 * u && x + half < w - s.right;
    const main = sx - 14 * u;
    if (ok(main, 30 * u)) {
      tower(g, main, y(main) + 2 * u, 66 * u, 5 * u, 1.7 * u); beam(g, main, y(main) - 65 * u, 17 * u, 1.7 * u);
      g.save(); g.strokeStyle = s.light ? token('--open-3') : token('--open-4'); g.lineCap = 'round';
      for (let i = 0; i < 5; i++) { g.globalAlpha = 0.75 - i * 0.14; g.lineWidth = 1.5 * u; g.beginPath(); g.arc(main + 20 * u, y(main) - 66 * u, (12 + i * 9) * u, -0.62, 0.5); g.stroke(); }
      g.restore();
    }
    const hut = sx + 26 * u;
    if (ok(hut, 14 * u)) {
      const b = y(hut) + 3 * u; g.fillRect(hut - 11 * u, b - 14 * u, 22 * u, 14 * u); g.beginPath(); g.moveTo(hut - 14 * u, b - 13 * u); g.lineTo(hut, b - 24 * u); g.lineTo(hut + 14 * u, b - 13 * u); g.fill();
      g.fillStyle = token('--lights'); g.fillRect(hut + 1 * u, b - 9.5 * u, 4.6 * u, 4.6 * u); g.fillStyle = shade;
    }
    // Farther out: a wire between two poles, a vertical with its guys, a dish
    const wire = sx + 90 * u;
    if (ok(wire, 40 * u)) { const a = wire - 34 * u, b = wire + 34 * u, ya = y(a) - 40 * u, yb = y(b) - 44 * u; g.lineWidth = 1.5 * u; line(g, a, y(a) + 2 * u, a, ya); line(g, b, y(b) + 2 * u, b, yb); g.lineWidth = Math.max(0.8, 0.8 * u); g.beginPath(); g.moveTo(a, ya); g.quadraticCurveTo(wire, ya + 13 * u, b, yb); g.stroke(); line(g, wire, (ya + yb) / 2 + 6.5 * u, wire - 6 * u, y(wire)); }
    const pole = sx + 160 * u;
    if (ok(pole, 26 * u)) { const b = y(pole); g.lineWidth = 1.7 * u; line(g, pole, b + 2 * u, pole, b - 62 * u); g.lineWidth = Math.max(0.7, 0.6 * u); for (const [f, k] of [[-20, 40], [20, 40], [-15, 56], [15, 56]]) line(g, pole, b - k * u, pole + f * u, y(pole + f * u)); }
    for (const dish of [sx - 95 * u, sx + 225 * u, sx - 300 * u, sx + 420 * u]) if (ok(dish, 26 * u)) {
      const b = y(dish) + 2 * u; g.lineWidth = 2 * u; line(g, dish - 6 * u, b, dish, b - 16 * u, dish + 6 * u, b);
      g.save(); g.translate(dish, b - 24 * u); g.rotate(-0.7); g.beginPath(); g.ellipse(0, 0, 17 * u, 6.5 * u, 0, 0, Math.PI); g.fill(); g.lineWidth = 1.2 * u; line(g, -12 * u, 0, 0, -13 * u, 12 * u, 0); disc(g, 0, -13 * u, 1.8 * u); g.restore();
    }
    for (const mast of [sx - 190 * u, sx + 320 * u, sx - 420 * u, sx + 540 * u]) if (ok(mast, 24 * u)) { tower(g, mast, y(mast) + 2 * u, 46 * u, 3.6 * u, 1.4 * u); beam(g, mast, y(mast) - 45 * u, 12 * u, 1.4 * u, 0.04); }
  },

  /** A radio station of the stone age, with a beam that walks. */
  stone(g, s) {
    const { w, h, u } = s, r = seeded(77), from = s.clear + 24 * u, to = w - s.right;
    g.fillStyle = s.light ? down(g, 0, 80 * u, [[0, '#7fb0b0'], [0.55, '#f3cf94'], [1, '#f7b56b']]) : down(g, 0, 80 * u, [[0, '#2b3140'], [0.45, '#7a4a42'], [0.8, '#d17c40'], [1, '#f0a955']]);
    g.fillRect(0, 0, w, h);
    const sx = from + (to - from) * 0.46; g.fillStyle = s.light ? '#fff0c4' : '#ffd88c'; disc(g, sx, 52 * u, 25 * u);
    g.fillStyle = s.light ? '#f6d9a4' : '#b8683f'; for (const [x, y, l] of [[-34, 47, 44], [-8, 58, 52], [6, 38, 30]]) { g.beginPath(); g.roundRect(sx + x * u, y * u, l * u, 3 * u, 2 * u); g.fill(); }
    // Table mountains, far away
    const far = s.light ? '#d19b6c' : '#7d4a3c', x0 = -20 * u; g.fillStyle = far;
    for (let x = x0; x < w; ) { const l = (50 + r() * 90) * u, t = (10 + r() * 16) * u, e = (4 + r() * 6) * u; g.beginPath(); g.moveTo(x, 80 * u); g.lineTo(x + e, 78 * u - t); g.lineTo(x + l - e, 78 * u - t * (0.92 + r() * 0.1)); g.lineTo(x + l, 80 * u); g.fill(); x += l + r() * 80 * u; }

    if (to - from > 330 * u) volcano(g, s, to - 84 * u);
    // The ground, and tracks across it
    g.fillStyle = s.light ? down(g, 76 * u, h, [[0, '#e0a867'], [1, '#b97a43']]) : down(g, 76 * u, h, [[0, '#8a5630'], [1, '#4d2f1c']]);
    g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w + 8; x += 8) g.lineTo(x, (78 + 1.6 * Math.sin(x / (31 * u)) + 1.1 * Math.sin(x / (13 * u) + 2)) * u); g.lineTo(w, h); g.fill();
    g.fillStyle = s.light ? '#c98d55' : '#5f3a21'; for (let i = 0; i < w / (26 * u); i++) { g.beginPath(); g.ellipse(r() * w, (84 + r() * 13) * u, (2 + r() * 5) * u, (0.8 + r() * 1.2) * u, 0, 0, 7); g.fill(); }

    // Who stands where, from the most to the least important, as far as there is room
    const room = to - from, places: [number, number, (x: number) => void][] = [[0.5, 72, (x) => dinosaur(g, s, x)], [0.16, 34, (x) => hut(g, s, x, 1, true)], [0.3, 20, (x) => palm(g, s, x, 1, 1)], [0.7, 34, (x) => hut(g, s, x, 0.86, false)], [0.06, 18, (x) => palm(g, s, x, 0.8, -1)], [0.77, 18, (x) => palm(g, s, x, 0.92, -1)], [0.4, 12, (x) => fire(g, s, x)]];
    const taken: [number, number][] = [];
    // Little room: the animal walks in from the side
    if (room < 160 * u && room > 84 * u) { places.length = 0; dinosaur(g, s, to - 27 * u); }
    for (const [at, half, draw] of places) {
      const x = Math.max(from + half * u, Math.min(to - half * u - 4 * u, from + room * at));
      if (x - half * u < from - 1 || x + half * u > to || taken.some(([a, b]) => x + half * u * 0.8 > a && x - half * u * 0.8 < b)) continue;
      taken.push([x - half * u, x + half * u]); draw(x);
    }
    if (s.words || s.line) slab(g, s);
  },

  /** A sunset that never was, over a grid without end. */
  neon(g, s) {
    const { w, h, u } = s, low = 64 * u, sx = Math.max(s.clear + 60 * u, s.left + (w - s.left - s.right) * 0.68), r = seeded(31);
    g.fillStyle = down(g, 0, low, [[0, '#0b0420'], [0.6, '#341064'], [1, '#a81f8d']]); g.fillRect(0, 0, w, low + 1);
    stars(g, s, 40 * u, 12, '#e9d9ff');
    const f = down(g, low - 52 * u, low, [[0, '#ffe45c'], [0.45, '#ff8a5a'], [1, '#ff3fa8']]);
    g.save(); g.shadowColor = '#ff4fb0'; g.shadowBlur = 30 * u; g.fillStyle = f; g.beginPath(); g.arc(sx, low - 14 * u, 38 * u, Math.PI - 0.38, 0.38); g.fill(); g.restore();
    g.save(); g.beginPath(); g.rect(sx - 45 * u, 0, 90 * u, low); g.clip(); g.fillStyle = '#64177a'; for (let i = 0; i < 6; i++) { const y = low - (3 + i * 7.2) * u; g.fillRect(sx - 45 * u, y - (4.4 - i * 0.62) * u, 90 * u, (4.4 - i * 0.62) * u); } g.restore();
    // Mountains of glass on both sides of the sun
    for (const side of [-1, 1]) for (let x = sx + side * 52 * u, n = 0; side < 0 ? x > -60 * u : x < w + 60 * u; n++) {
      const l = (26 + r() * 34) * u, t = (13 + r() * 22) * u * Math.min(1, 0.55 + n * 0.12), a = side < 0 ? x - l : x, top = a + l * (0.35 + r() * 0.3);
      g.beginPath(); g.moveTo(a, low); g.lineTo(top, low - t); g.lineTo(a + l, low); g.closePath(); g.fillStyle = '#1b0838'; g.fill(); g.lineWidth = Math.max(1, 1.1 * u); g.lineJoin = 'round'; g.strokeStyle = n % 2 ? '#3be8ff' : '#c06bff'; g.globalAlpha = 0.85; g.stroke(); g.globalAlpha = 0.4; line(g, top, low - t, a + l * 0.52, low); g.globalAlpha = 1;
      x += side * l * 0.82;
    }
    g.strokeStyle = '#15052b'; tower(g, sx + 2 * u, low, 47 * u, 3.6 * u, 1.5 * u); beam(g, sx + 2 * u, low - 47 * u, 14 * u, 1.5 * u);
    g.fillStyle = down(g, low, h, [[0, '#240a48'], [1, '#0b0420']]); g.fillRect(0, low, w, h - low);
    g.strokeStyle = '#35dcf7'; g.lineWidth = Math.max(1, 0.9 * u);
    for (let i = 0; i < 6; i++) { const y = low + (h - low) * (i / 6) ** 1.8; g.globalAlpha = i ? 0.3 + i * 0.05 : 1; line(g, 0, y, w, y); }
    g.globalAlpha = 1;
    // Lines towards the sun: they fade before they get so close together that they'd fill the ground
    const fade = down(g, low, h, [[0, 'rgb(53 220 247 / 0)'], [0.25, 'rgb(53 220 247 / 0.25)'], [1, 'rgb(53 220 247 / 0.75)']]), reach = Math.ceil(Math.max(sx, w - sx) / (34 * u)) * 3; g.strokeStyle = fade;
    for (let i = -reach; i <= reach; i++) line(g, sx + i * 11 * u, low, sx + i * 40 * u, h);
    g.globalAlpha = 1;
  },

  /** An old sea chart of the station's own part of the world, with the lines of bearing from its roses. */
  chart(g, s) {
    const { w, h, u } = s, paper = token('--panel'), ink = token('--coast'), dark = token('--ink-2'), red = token('--coral');
    g.fillStyle = paper; g.fillRect(0, 0, w, h);
    const R = 39 * u, east = w - s.right - 12 * u - R, west = east - 2 * R - 5 * u, both = west - R > s.clear + 14 * u, one = east - R > s.clear + 8 * u;
    const from = s.clear + 14 * u, to = both ? west - R - 10 * u : one ? east - R - 10 * u : w - s.right;
    // The world once across the banner, the station just right of the words
    const p = geoEquirectangular().scale(w / 2 / Math.PI).rotate([-s.here.lon, 0]).translate([from + (to - from) * 0.22, 50 * u]), lat = Math.max(-50, Math.min(50, s.here.lat));
    p.translate([p.translate()[0], 50 * u + (w / 2 / Math.PI) * ((lat * Math.PI) / 180)]).clipExtent([[-4, -4], [w + 4, h + 4]]);
    if (s.atlas) for (const turn of [0, w]) { // the second time for what lies beyond the date line
      g.save(); g.translate(turn, 0); p.clipExtent([[-4 - turn, -4], [w + 4 - turn, h + 4]]);
      g.beginPath(); geoPath(p, g)(s.atlas.land); g.fillStyle = token('--raised'); g.fill(); g.beginPath(); geoPath(p, g)(s.atlas.coast); g.strokeStyle = ink; g.lineWidth = Math.max(0.8, 0.9 * u); g.stroke(); g.restore();
    }
    // Free water for the roses, a ship and what lives below it
    const things: [number, (x: number) => void][] = [[30, (x) => rose(g, x, 50 * u, 28 * u, paper, dark, red)], [27, (x) => ship(g, x, 78 * u, u, paper, dark, red)], [27, (x) => serpent(g, x, 72 * u, u, paper, dark)], [30, (x) => rose(g, x, 50 * u, 28 * u, paper, dark, red)]], roses: number[] = [], drawn: (() => void)[] = [];
    const sea = (x: number, half: number) => !s.atlas || [-0.9, 0, 0.9].every((f) => [30, 52, 74].every((y) => { const at = p.invert!([x + f * half * u, y * u]); return at && !geoContains(s.atlas!.land, at); }));
    for (let x = from, gap = from; x < to && things.length; x += 9 * u) {
      const [half, draw] = things[0]; if (x < gap + half * u || x + half * u > to || !sea(x, half)) continue;
      const at = x; drawn.push(() => draw(at)); if (half === 30) roses.push(x); gap = x + half * u + 70 * u; things.shift();
    }
    g.lineWidth = Math.max(0.7, 0.55 * u);
    for (const x of roses.length ? roses : [s.left + (w - s.left - s.right) * 0.62]) for (let i = 0; i < 32; i++) { const a = (i * Math.PI) / 16; g.strokeStyle = i % 8 === 0 ? red : ink; g.globalAlpha = i % 8 === 0 ? 0.45 : i % 2 ? 0.16 : 0.32; line(g, x, 50 * u, x + Math.sin(a) * w, 50 * u - Math.cos(a) * w); }
    g.globalAlpha = 1;
    if (s.words || s.line) { const calm = g.createLinearGradient(s.left, 0, s.clear + 24 * u, 0); calm.addColorStop(0, thin(paper, 0.86)); calm.addColorStop(0.7, thin(paper, 0.7)); calm.addColorStop(1, thin(paper, 0)); g.fillStyle = calm; g.fillRect(s.left, 0, s.clear + 24 * u - s.left, h); }
    for (const draw of drawn) draw();
    if (one) for (const [x, turn] of both ? [[west, 0], [east, 180]] : [[east, 0]]) half(g, s, x, 50 * u, R, turn);
    // The border every chart had, a degree dark, a degree light
    g.fillStyle = paper; g.fillRect(0, 0, w, 7 * u); g.fillRect(0, 93 * u, w, 7 * u);
    g.strokeStyle = g.fillStyle = dark; g.lineWidth = Math.max(0.8, 0.8 * u);
    for (const y of [3.2, 93.6]) { for (let x = 0, i = 0; x < w; x += 15 * u, i++) if (i % 2) g.fillRect(x, y * u, 15 * u, 3.2 * u); g.globalAlpha = 0.8; line(g, 0, y * u, w, y * u); line(g, 0, (y + 3.2) * u, w, (y + 3.2) * u); g.globalAlpha = 1; }
  },

  /** What a receiver shows of a busy band, with a message in it. */
  waterfall(g, s) {
    const cell = Math.max(1.5, s.h / 62), cols = Math.ceil(s.w / cell), lines = Math.ceil(s.h / cell), r = seeded(404), z = measure(g, s, 'waterfall');
    const words = new OffscreenCanvas(cols, lines).getContext('2d', { willReadFrequently: true })!;
    words.scale(1 / cell, 1 / cell); words.textBaseline = 'middle'; words.font = z.font; if ('letterSpacing' in words) words.letterSpacing = `${z.gap}px`; words.fillStyle = '#fff'; words.fillText(s.words, s.left + z.pad, rows(s, z)[0]);
    const mask = words.getImageData(0, 0, cols, lines).data, clear = Math.ceil(s.clear / cell);
    const power = new Float32Array(cols * lines); for (let i = 0; i < power.length; i++) power[i] = 0.1 + 0.16 * r() * r() + 0.05 * Math.sin((i % cols) / 23);
    // CW, digital signals in their time slots, and voices, denser towards one end of the band as on the air
    for (let n = 0; n < s.w / (15 * s.u); n++) {
      const x = Math.floor(r() * cols), kind = r(), weak = x < clear + 6 && x > s.left / cell ? 0.3 : 0.55 + 0.45 * r();
      let on = r() < 0.5, left = 0, drift = 0;
      for (let y = 0; y < lines; y++) {
        if (left-- <= 0) { on = !on; left = kind < 0.5 ? (r() < 0.6 ? 1 : 3) : kind < 0.8 ? (on ? 13 : 3) : 2 + r() * 9; }
        if (!on) continue;
        if (kind < 0.5) power[y * cols + x] += weak * 0.85;
        else if (kind < 0.8) { drift = Math.floor(r() * 5); power[y * cols + Math.min(cols - 1, x + drift)] += weak * 0.9; power[y * cols + Math.min(cols - 1, x + ((drift + 2) % 5))] += weak * 0.35; }
        else for (let k = 0; k < 17 && x + k < cols; k++) power[y * cols + x + k] += weak * r() * (0.8 - k * 0.03);
      }
    }
    const stops = (s.light ? ['--panel', '--sea-day', '--open-2', '--open-3', '--open-4', '--ink'] : ['--ground', '--sea-day', '--open-2', '--open-3', '--open-4', '--gold']).map((n) => { const c = token(n); return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); });
    const img = new ImageData(cols, lines);
    for (let i = 0; i < power.length; i++) {
      const m = mask[i * 4 + 3] / 255, p = Math.max(0, Math.min(0.999, m > 0.35 ? 0.74 + 0.26 * r() : power[i])) * (stops.length - 1), a = stops[Math.floor(p)], b = stops[Math.floor(p) + 1], t = p - Math.floor(p);
      for (let c = 0; c < 3; c++) img.data[i * 4 + c] = a[c] + (b[c] - a[c]) * t; img.data[i * 4 + 3] = 255;
    }
    const c = new OffscreenCanvas(cols, lines); c.getContext('2d')!.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'low'; g.drawImage(c, 0, 0, cols * cell, lines * cell);
  },
};

// ── Pieces of the stone age ─────────────────────────────────────────────────

const OUT = '#3a261a';

function slab(g: G, s: Stage) {
  const { u } = s, a = s.left + 9 * u, b = s.clear + 15 * u, t = 11 * u, e = 86 * u;
  g.save(); g.translate(a, s.h / 2); g.rotate(-0.012); g.translate(-a, -s.h / 2);
  // Two trunks hold it up
  for (const x of [a + 16 * u, b - 20 * u]) { g.fillStyle = s.light ? '#8b5e39' : '#5a3b25'; g.beginPath(); g.roundRect(x - 3.4 * u, 40 * u, 6.8 * u, 62 * u, 2 * u); g.fill(); }
  const shape = () => { g.beginPath(); g.moveTo(a + 5 * u, t + 4 * u); g.lineTo(a + 26 * u, t - 1 * u); g.lineTo(a + (b - a) * 0.45, t + 2.5 * u); g.lineTo(b - 18 * u, t - 2 * u); g.lineTo(b - 1 * u, t + 8 * u); g.lineTo(b + 2 * u, t + 34 * u); g.lineTo(b - 5 * u, e - 5 * u); g.lineTo(b - 30 * u, e + 1 * u); g.lineTo(a + (b - a) * 0.4, e - 2.5 * u); g.lineTo(a + 14 * u, e + 1 * u); g.lineTo(a - 1 * u, e - 12 * u); g.lineTo(a + 2 * u, t + 30 * u); g.closePath(); };
  shape(); g.fillStyle = OUT; g.save(); g.translate(1.6 * u, 3 * u); g.globalAlpha = 0.55; g.fill(); g.restore();
  shape(); g.fillStyle = down(g, t, e, s.light ? [[0, '#d8bd95'], [1, '#b2936c']] : [[0, '#bfa27b'], [1, '#8b6f51']]); g.fill();
  g.save(); shape(); g.clip(); const r = seeded(8);
  for (let i = 0; i < (b - a) / (5 * u); i++) { g.fillStyle = r() < 0.5 ? 'rgb(70 45 25 / 0.14)' : 'rgb(255 240 210 / 0.13)'; g.beginPath(); g.ellipse(a + r() * (b - a), t + r() * (e - t), (1 + r() * 5) * u, (0.7 + r() * 1.7) * u, r() * 3, 0, 7); g.fill(); }
  g.strokeStyle = 'rgb(60 38 22 / 0.42)'; g.lineWidth = Math.max(0.8, 0.8 * u); line(g, b - 9 * u, t, b - 14 * u, t + 13 * u, b - 10 * u, t + 21 * u, b - 15 * u, t + 30 * u); line(g, a + 3 * u, e - 17 * u, a + 10 * u, e - 13 * u, a + 13 * u, e - 3 * u); g.restore();
  shape(); g.strokeStyle = OUT; g.lineWidth = 1.5 * u; g.lineJoin = 'round'; g.stroke();
  g.restore();
}

/** A mountain on fire, calling CQ in smoke: long and short puffs. */
function volcano(g: G, s: Stage, x: number) {
  const { u } = s, y = 81 * u;
  g.beginPath(); g.moveTo(x - 74 * u, y); g.quadraticCurveTo(x - 24 * u, 66 * u, x - 10 * u, 31 * u); g.lineTo(x - 4 * u, 34 * u); g.lineTo(x + 3 * u, 32 * u); g.lineTo(x + 9 * u, 30 * u); g.quadraticCurveTo(x + 24 * u, 68 * u, x + 74 * u, y); g.closePath();
  g.fillStyle = s.light ? '#a0684f' : '#54302b'; g.fill();
  g.strokeStyle = '#ff9a3f'; g.lineCap = g.lineJoin = 'round'; g.lineWidth = 2.6 * u; line(g, x - 8 * u, 32 * u, x - 3 * u, 35 * u, x + 3 * u, 33 * u, x + 8 * u, 31.5 * u);
  g.lineWidth = 2 * u; line(g, x + 1 * u, 34 * u, x + 4 * u, 44 * u, x + 1 * u, 52 * u, x + 7 * u, 62 * u); g.lineWidth = 1.4 * u; line(g, x - 5 * u, 34 * u, x - 9 * u, 46 * u, x - 8 * u, 53 * u);
  g.fillStyle = s.light ? 'rgb(255 248 236 / 0.86)' : 'rgb(236 206 178 / 0.62)';
  // Written from its far end, so that it reads from the left
  let sx = x - 104 * u, sy = 9 * u;
  for (const c of '-.-. --.-') { if (c === ' ') { sx += 8 * u; continue; } const l = c === '-' ? 14 * u : 5.4 * u, t = (3 + (sx - x + 104 * u) / (60 * u)) * u; g.beginPath(); g.roundRect(sx, sy - t, l, t * 2, t); g.fill(); sx += l + 3.4 * u; sy += (c === '-' ? 2.2 : 1.2) * u; }
}

function hut(g: G, s: Stage, x: number, k: number, antenna: boolean) {
  const u = s.u * k, y = 82 * s.u, wall = s.light ? '#d9bd97' : '#a98a68', dark = s.light ? '#a9835c' : '#6f5239';
  g.save(); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = OUT; g.lineWidth = 1.4 * u;
  g.beginPath(); g.moveTo(x - 25 * u, y); g.bezierCurveTo(x - 29 * u, y - 20 * u, x - 21 * u, y - 33 * u, x - 13 * u, y - 36 * u); g.lineTo(x + 13 * u, y - 36 * u); g.bezierCurveTo(x + 21 * u, y - 33 * u, x + 29 * u, y - 20 * u, x + 25 * u, y); g.closePath(); g.fillStyle = wall; g.fill(); g.stroke();
  // Stones in the wall
  g.fillStyle = dark; for (const [a, b, l, t] of [[-19, 9, 7, 4], [14, 24, 7, 4], [-17, 25, 6, 4], [16, 8, 6, 3.5], [-3, 30, 7, 3]]) { g.beginPath(); g.ellipse(x + a * u, y - b * u, (l / 2) * u, (t / 2) * u, 0.15, 0, 7); g.fill(); }
  // A flat stone for a roof
  g.fillStyle = s.light ? '#a57b55' : '#7c5b40'; g.beginPath(); g.moveTo(x - 31 * u, y - 35 * u); g.lineTo(x - 26 * u, y - 43 * u); g.lineTo(x + 4 * u, y - 46 * u); g.lineTo(x + 29 * u, y - 42 * u); g.lineTo(x + 32 * u, y - 36 * u); g.lineTo(x + 5 * u, y - 33.5 * u); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#2a1a12'; g.beginPath(); g.moveTo(x - 7 * u, y); g.lineTo(x - 7 * u, y - 13 * u); g.arc(x, y - 13 * u, 7 * u, Math.PI, 0); g.lineTo(x + 7 * u, y); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#ffc35e'; disc(g, x + 15.5 * u, y - 16 * u, 3.6 * u); g.stroke();
  if (antenna) { g.lineWidth = 2 * u; line(g, x - 6 * u, y - 44 * u, x - 6 * u, y - 66 * u); bones(g, x - 6 * u, y - 66 * u, 17 * u, u); }
  g.restore();
}

/** A beam made of bones. */
function bones(g: G, x: number, y: number, size: number, u: number) {
  const bone = (x1: number, y1: number, x2: number, y2: number, t: number) => {
    g.strokeStyle = OUT; g.lineWidth = t + 1.7 * u; line(g, x1, y1, x2, y2);
    const a = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2, d = t * 0.62; const knobs = (r: number) => { for (const [px, py] of [[x1, y1], [x2, y2]]) for (const f of [-1, 1]) disc(g, px + Math.cos(a) * d * f, py + Math.sin(a) * d * f, r); };
    g.fillStyle = OUT; knobs(t * 0.72 + 0.85 * u); g.strokeStyle = '#f6ead2'; g.lineWidth = t; line(g, x1, y1, x2, y2); g.fillStyle = '#f6ead2'; knobs(t * 0.72);
  };
  g.save(); g.translate(x, y); g.rotate(-0.06); g.lineCap = 'round';
  bone(-size, 0, size, 0, 1.9 * u); for (const [at, half] of [[-0.78, 0.62], [-0.05, 0.54], [0.72, 0.46]]) bone(at * size, -half * size, at * size, half * size, 1.6 * u);
  g.restore();
}

function palm(g: G, s: Stage, x: number, k: number, lean: number) {
  const u = s.u * k, y = 83 * s.u, tx = x + 9 * u * lean, ty = y - 50 * u;
  g.save(); g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = OUT; g.lineWidth = 6.4 * u; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x - 3 * u * lean, y - 28 * u, tx, ty); g.stroke();
  g.strokeStyle = s.light ? '#a87648' : '#7d5432'; g.lineWidth = 4 * u; g.stroke();
  g.strokeStyle = 'rgb(50 30 18 / 0.5)'; g.lineWidth = 0.9 * u; for (let i = 1; i < 8; i++) { const t = i / 8, a = (1 - t) ** 2 * x + 2 * t * (1 - t) * (x - 3 * u * lean) + t * t * tx, b = (1 - t) ** 2 * y + 2 * t * (1 - t) * (y - 28 * u) + t * t * ty; line(g, a - 1.9 * u, b, a + 1.9 * u, b - 0.8 * u); }
  for (const [n, [a, l, f]] of ([[-2.9, 25, 13], [-2.35, 25, 7], [-1.75, 21, 2], [-1.2, 23, -3], [-0.62, 26, -8], [-0.12, 24, -13]] as const).entries()) {
    const ex = tx + Math.cos(a) * l * u, ey = ty + Math.sin(a) * l * 0.62 * u + 9 * u, cx = tx + Math.cos(a) * l * 0.55 * u, cy = ty + Math.sin(a) * l * 0.95 * u - 5 * u;
    g.beginPath(); g.moveTo(tx, ty); g.quadraticCurveTo(cx, cy - 3 * u, ex, ey); g.quadraticCurveTo(cx - f * 0.12 * u, cy + 6.5 * u, tx, ty + 2 * u); g.closePath();
    g.fillStyle = n % 2 ? (s.light ? '#6f9a3f' : '#5d7a33') : (s.light ? '#84ad4c' : '#718f3f'); g.fill(); g.strokeStyle = OUT; g.lineWidth = 1.1 * u; g.stroke();
  }
  g.fillStyle = '#7a4a2a'; for (const [a, b] of [[-3, 3], [2.5, 4]]) { disc(g, tx + a * u, ty + b * u, 2.6 * u); }
  g.restore();
}

function fire(g: G, s: Stage, x: number) {
  const { u } = s, y = 86 * u;
  g.save(); g.lineCap = 'round'; const glow = g.createRadialGradient(x, y - 6 * u, 0, x, y - 6 * u, 24 * u); glow.addColorStop(0, 'rgb(255 180 80 / 0.55)'); glow.addColorStop(1, 'rgb(255 160 60 / 0)'); g.fillStyle = glow; g.fillRect(x - 24 * u, y - 30 * u, 48 * u, 40 * u);
  g.strokeStyle = OUT; g.lineWidth = 3 * u; line(g, x - 8 * u, y + 1 * u, x + 8 * u, y - 3 * u); line(g, x - 8 * u, y - 3 * u, x + 8 * u, y + 1 * u);
  for (const [k, c] of [[1, '#ff7a2f'], [0.62, '#ffd35c']] as const) { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - 20 * k * u); g.bezierCurveTo(x + 3 * k * u, y - 13 * k * u, x + 9 * k * u, y - 9 * k * u, x + 5.5 * k * u, y - 1 * u); g.lineTo(x - 5.5 * k * u, y - 1 * u); g.bezierCurveTo(x - 9 * k * u, y - 8 * k * u, x - 2 * k * u, y - 11 * k * u, x, y - 20 * k * u); g.fill(); }
  g.restore();
}

/** Long in the neck, slow on its feet, and an excellent mast. It looks towards the words. */
function dinosaur(g: G, s: Stage, x: number) {
  const { u } = s, skin = s.light ? '#5fa39a' : '#4d8f88', belly = s.light ? '#cfe0c0' : '#a9c4a4', spot = s.light ? '#3f7f7b' : '#336b68', far = s.light ? '#437f79' : '#35665f';
  const p = (a: number) => x + a * u, q = (b: number) => b * u;
  g.save(); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = OUT; g.lineWidth = 1.6 * u;
  // Legs on the other side
  g.fillStyle = far; for (const a of [-13, 17]) { g.beginPath(); g.moveTo(p(a - 4), q(62)); g.lineTo(p(a - 4.5), q(83)); g.quadraticCurveTo(p(a), q(86), p(a + 5), q(83)); g.lineTo(p(a + 5), q(62)); g.closePath(); g.fill(); g.stroke(); }
  // Tail, body, neck and head in one line
  g.beginPath();
  g.moveTo(p(70), q(79)); g.quadraticCurveTo(p(52), q(80), p(36), q(66)); g.quadraticCurveTo(p(26), q(74), p(4), q(75)); g.quadraticCurveTo(p(-16), q(76), p(-23), q(66));
  g.bezierCurveTo(p(-33), q(54), p(-31), q(36), p(-37), q(27)); g.quadraticCurveTo(p(-42), q(30), p(-50), q(29)); g.quadraticCurveTo(p(-56), q(27.5), p(-54), q(22)); g.quadraticCurveTo(p(-50), q(13), p(-38), q(13)); g.quadraticCurveTo(p(-27), q(13), p(-24), q(24));
  g.bezierCurveTo(p(-20), q(38), p(-18), q(46), p(-6), q(45)); g.quadraticCurveTo(p(22), q(42), p(36), q(55)); g.quadraticCurveTo(p(50), q(71), p(70), q(79)); g.closePath();
  g.fillStyle = skin; g.fill(); g.save(); g.clip();
  g.fillStyle = belly; g.beginPath(); g.ellipse(p(4), q(77), 27 * u, 9 * u, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(p(-37), q(43), 7 * u, 22 * u, -0.12, 0, 7); g.fill();
  g.fillStyle = spot; for (const [a, b, r1] of [[24, 53, 4], [33, 60, 3], [-23, 33, 2.6], [-19, 43, 3], [-28, 20, 2.2], [43, 68, 2.4], [15, 49, 2.5]]) { g.beginPath(); g.ellipse(p(a), q(b), r1 * u, r1 * 0.72 * u, 0.3, 0, 7); g.fill(); }
  g.restore(); g.stroke();
  // Legs on this side, with toes
  g.fillStyle = skin; for (const a of [-19, 24]) { g.beginPath(); g.moveTo(p(a - 6), q(60)); g.quadraticCurveTo(p(a - 5), q(74), p(a - 6.5), q(86)); g.quadraticCurveTo(p(a), q(89.5), p(a + 6.5), q(86)); g.quadraticCurveTo(p(a + 5), q(74), p(a + 7), q(60)); g.fill(); g.stroke(); g.fillStyle = '#f2e6cc'; for (const t of [-4, 0, 4]) { g.beginPath(); g.ellipse(p(a + t), q(86.3), 1.7 * u, 1.3 * u, 0, 0, 7); g.fill(); } g.fillStyle = skin; }
  g.fillStyle = skin; g.beginPath(); g.ellipse(p(-15), q(62), 8 * u, 7 * u, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(p(26), q(62), 9 * u, 7 * u, 0, 0, 7); g.fill();
  // Face
  g.fillStyle = '#fff8e8'; disc(g, p(-42), q(19.5), 3 * u); g.lineWidth = 1 * u; g.stroke(); g.fillStyle = '#20140d'; disc(g, p(-42.9), q(19.8), 1.4 * u); g.beginPath(); g.moveTo(p(-52.5), q(25.5)); g.quadraticCurveTo(p(-46), q(27.5), p(-41), q(24.5)); g.stroke(); disc(g, p(-51.5), q(20.5), 0.7 * u);
  // The station: strapped on, with a rope to turn it by
  g.strokeStyle = OUT; g.lineWidth = 7.4 * u; g.beginPath(); g.moveTo(p(3), q(46)); g.quadraticCurveTo(p(7), q(60), p(4), q(75)); g.stroke(); g.strokeStyle = '#c9643a'; g.lineWidth = 4.8 * u; g.stroke();
  g.strokeStyle = OUT; g.lineWidth = 3.6 * u; line(g, p(4), q(45), p(5), q(16)); g.strokeStyle = '#9a6a3e'; g.lineWidth = 2.1 * u; line(g, p(4), q(45), p(5), q(16));
  g.strokeStyle = thin(OUT, 0.8); g.lineWidth = 0.9 * u; g.beginPath(); g.moveTo(p(14), q(15)); g.quadraticCurveTo(p(34), q(34), p(31), q(55)); g.stroke();
  bones(g, p(5), q(15), 20 * u, u);
  g.restore();
}

// ── Pieces of the chart ─────────────────────────────────────────────────────

function rose(g: G, x: number, y: number, r: number, paper: string, ink: string, red: string) {
  g.save(); g.translate(x, y); g.lineWidth = Math.max(0.7, r * 0.03); g.strokeStyle = ink;
  g.fillStyle = thin(paper, 0.8); disc(g, 0, 0, r * 0.8); g.beginPath(); g.arc(0, 0, r * 0.74, 0, 7); g.stroke(); g.beginPath(); g.arc(0, 0, r * 0.66, 0, 7); g.stroke();
  for (const [n, from, wide] of [[8, r * 0.7, 0.13], [4, r, 0.17]] as const) for (let i = 0; i < n; i++) {
    g.save(); g.rotate((i * 2 * Math.PI) / n + (n === 8 ? Math.PI / 8 : 0));
    for (const f of [-1, 1]) { g.beginPath(); g.moveTo(0, -from); g.lineTo(f * r * wide, -r * wide); g.lineTo(0, 0); g.closePath(); g.fillStyle = f < 0 ? paper : n === 4 && i === 0 ? red : ink; g.fill(); g.stroke(); }
    g.restore();
  }
  g.restore();
}

const waves = (g: G, x: number, y: number, wide: number, u: number) => { for (const [dx, dy, l] of [[-0.5, 0, 0.42], [0.12, 0, 0.4], [-0.28, 5, 0.34], [0.3, 5, 0.26]]) { const a = x + dx * wide, n = l * wide; g.beginPath(); g.moveTo(a, y + dy * u); g.quadraticCurveTo(a + n * 0.25, y + (dy - 2.6) * u, a + n * 0.5, y + dy * u); g.quadraticCurveTo(a + n * 0.75, y + (dy + 2.6) * u, a + n, y + dy * u); g.stroke(); } };

/** Three masts, wind from astern, and an aerial between them. */
function ship(g: G, x: number, y: number, u: number, paper: string, ink: string, red: string) {
  const p = (a: number) => x + a * u, q = (b: number) => y + b * u;
  g.save(); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = ink; g.lineWidth = Math.max(0.9, 1.1 * u);
  for (const [a, top] of [[-13, -44], [1, -53], [14, -42]]) line(g, p(a), q(-6), p(a), q(top));
  line(g, p(20), q(-10), p(32), q(-19));
  g.fillStyle = paper;
  for (const [a, top, foot, half] of [[-13, -40, -27, 6], [-13, -25, -12, 7.5], [1, -49, -34, 7], [1, -32, -13, 9], [14, -38, -26, 5.5], [14, -24, -12, 7]]) { g.beginPath(); g.moveTo(p(a - half), q(top)); g.lineTo(p(a + half), q(top)); g.quadraticCurveTo(p(a + half + 6), q((top + foot) / 2), p(a + half + 1), q(foot)); g.quadraticCurveTo(p(a + 3), q(foot - 3), p(a - half + 1), q(foot)); g.quadraticCurveTo(p(a - half + 5), q((top + foot) / 2), p(a - half), q(top)); g.closePath(); g.fill(); g.stroke(); }
  g.fillStyle = red; for (const [a, top] of [[-13, -44], [1, -53], [14, -42]]) { g.beginPath(); g.moveTo(p(a), q(top)); g.lineTo(p(a + 9), q(top + 1.5)); g.lineTo(p(a), q(top + 4)); g.fill(); }
  g.beginPath(); g.moveTo(p(-25), q(-15)); g.lineTo(p(-14), q(-13)); g.lineTo(p(-12), q(-8)); g.lineTo(p(12), q(-8)); g.lineTo(p(15), q(-11)); g.lineTo(p(25), q(-12)); g.quadraticCurveTo(p(23), q(1), p(14), q(3)); g.lineTo(p(-16), q(3)); g.quadraticCurveTo(p(-24), q(0), p(-25), q(-15)); g.closePath(); g.fillStyle = ink; g.fill();
  g.fillStyle = paper; for (let i = -14; i <= 13; i += 6.75) g.fillRect(p(i), q(-5), 2.4 * u, 2.4 * u);
  waves(g, x, y + 5 * u, 58 * u, u); g.restore();
}
function serpent(g: G, x: number, y: number, u: number, paper: string, ink: string) {
  const p = (a: number) => x + a * u, q = (b: number) => y + b * u;
  g.save(); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = ink; g.fillStyle = paper; g.lineWidth = Math.max(0.9, 1.2 * u);
  for (const [a, r] of [[1, 11], [17, 7.5]]) { g.beginPath(); g.arc(p(a), q(0), r * u, Math.PI, 0); g.lineTo(p(a + r - 4.5), q(0)); g.arc(p(a), q(0), (r - 4.5) * u, 0, Math.PI, true); g.closePath(); g.fill(); g.stroke(); for (let i = 1; i < 5; i++) { const t = Math.PI + (i * Math.PI) / 5; line(g, p(a) + Math.cos(t) * r * u, q(0) + Math.sin(t) * r * u, p(a) + Math.cos(t) * (r + 3) * u, q(0) + Math.sin(t) * (r + 3) * u); } }
  g.beginPath(); g.moveTo(p(26.5), q(0)); g.quadraticCurveTo(p(29), q(-7), p(26), q(-12)); g.quadraticCurveTo(p(32), q(-11), p(34), q(-14)); g.quadraticCurveTo(p(33), q(-4), p(30), q(0)); g.fill(); g.stroke();
  // Neck and head
  g.beginPath(); g.moveTo(p(-13), q(0)); g.bezierCurveTo(p(-10), q(-14), p(-22), q(-18), p(-16), q(-30)); g.quadraticCurveTo(p(-14), q(-36), p(-21), q(-37)); g.quadraticCurveTo(p(-26), q(-37), p(-33), q(-30)); g.lineTo(p(-26), q(-29.5)); g.lineTo(p(-31), q(-26)); g.quadraticCurveTo(p(-25), q(-25), p(-22), q(-27)); g.bezierCurveTo(p(-26), q(-16), p(-17), q(-12), p(-19.5), q(0)); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = ink; disc(g, p(-22.5), q(-33), 1.2 * u); line(g, p(-18), q(-37), p(-14), q(-42), p(-14.5), q(-35)); line(g, p(-33), q(-28), p(-38), q(-27)); for (const [a, b] of [[-14.5, -26], [-15.5, -20], [-13, -14], [-11.5, -8]]) line(g, p(a), q(b), p(a + 3.5), q(b - 2));
  waves(g, x, y + 2 * u, 66 * u, u); g.restore();
}

/** Half the globe, with the station's side in the first one. */
function half(g: G, s: Stage, x: number, y: number, r: number, turn: number) {
  const p = geoOrthographic().rotate([-s.here.lon + turn, turn ? s.here.lat * 0.6 : -s.here.lat * 0.6]).translate([x, y]).scale(r).clipAngle(90).precision(0.5), path = geoPath(p, g);
  g.save(); g.fillStyle = token('--sea-day'); disc(g, x, y, r);
  g.strokeStyle = token('--coast'); g.lineWidth = Math.max(0.5, 0.5 * s.u); g.globalAlpha = 0.4; g.beginPath(); path(geoGraticule10()); g.stroke(); g.globalAlpha = 1;
  if (s.atlas) { g.beginPath(); path(s.atlas.land); g.fillStyle = token('--land-day'); g.fill(); g.lineWidth = Math.max(0.7, 0.7 * s.u); g.stroke(); }
  g.strokeStyle = token('--ink-2'); g.lineWidth = 1.2 * s.u; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.lineWidth = 0.6 * s.u; g.beginPath(); g.arc(x, y, r + 2.6 * s.u, 0, 7); g.stroke();
  if (!turn) { const [a, b] = p([s.here.lon, s.here.lat])!; g.fillStyle = token('--gold'); g.strokeStyle = token('--panel'); g.lineWidth = 1.2 * s.u; g.beginPath(); g.arc(a, b, 3 * s.u, 0, 7); g.fill(); g.stroke(); }
  g.restore();
}
