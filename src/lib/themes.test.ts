import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCENES, THEMES, theme } from './themes.ts';

// The colours as the page gets them, straight from the stylesheet
const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const colours = new Map<string, Record<string, string>>();
for (const [, who, what] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const id = /\[data-theme='(\w+)'\]/.exec(who)?.[1];
  if (id) colours.set(id, Object.fromEntries([...what.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])));
}

type Three = [number, number, number];
const rgb = (h: string) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as Three;
const light = (h: string) => { const [r, g, b] = rgb(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** WCAG contrast */
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// How red- and green-blind eyes see a colour (Machado, Oliveira and Fernandes 2009)
const EYES: Record<string, Three[]> = {
  usual: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const lab = (h: string, eyes: string): Three => {
  const l = rgb(h), [r, g, b] = EYES[eyes].map((m) => Math.max(0, Math.min(1, m[0] * l[0] + m[1] * l[1] + m[2] * l[2])));
  const x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z, 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z, 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z];
};
/** how different two colours look, 0 to 100 (OKLab) */
const apart = (a: string, b: string, eyes = 'usual') => { const p = lab(a, eyes), q = lab(b, eyes); return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

const base = colours.get('night')!;
const one = (c: Record<string, string>) => c.tint !== '#ffffff';

test('every theme has its colours, all of them, and every block of colours is a theme', () => {
  assert.deepEqual([...colours.keys()].sort(), THEMES.map((t) => t.id).sort());
  for (const [id, c] of colours) {
    assert.deepEqual(Object.keys(c).sort(), Object.keys(base).sort(), id);
    assert.equal(c.photo, one(c) ? 'grayscale(1)' : 'none', id);
    for (const [name, v] of Object.entries(c)) if (!['edge', 'radius', 'photo'].includes(name)) assert.match(v, /^#[0-9a-f]{6}$/, `${id} ${name}: the map can only read six figures`);
  }
  for (const t of THEMES) {
    assert.equal(light(colours.get(t.id)!.panel) > 0.5, t.light, `${t.id} is said to be ${t.light ? 'light' : 'dark'}`);
    assert.ok(SCENES.some((s) => s.id === t.scene));
  }
  assert.equal(new Set(THEMES.map((t) => t.name)).size, THEMES.length);
  assert.equal(theme('nothing' as never).id, 'night');
});

test('words can be read on every theme', () => {
  for (const [id, c] of colours) {
    // Red light is never as bright as white; it still has to be readable
    const dim = id === 'red', at = (words: string, on: string, least: number) => { const k = contrast(c[words], c[on]); assert.ok(k >= least, `${id}: ${words} on ${on} is only ${k.toFixed(2)}`); };
    for (const on of ['panel', 'ground']) {
      at('ink', on, dim ? 6 : 11); at('ink-2', on, dim ? 4.5 : 6.5); at('ink-3', on, dim ? 3.5 : 4.4);
      for (const accent of ['gold', 'coral', 'sky', 'open-4']) at(accent, on, 4.4);
    }
    at('ink-3', 'raised', dim ? 3.2 : 4.5); at('on-open', 'open-3', dim ? 4 : 4.5); at('on-open', 'open-4', 7); at('on-open-2', 'open-2', 4.2); at('on-gold', 'gold', 4.5);
  }
});

test('the four steps of openness go one way and can be told apart', () => {
  for (const [id, c] of colours) {
    const steps = [c.panel, c['open-1'], c['open-2'], c['open-3'], c['open-4']], up = light(c['open-4']) > light(c.panel) ? 1 : -1;
    for (let i = 1; i < steps.length; i++) {
      assert.ok((light(steps[i]) - light(steps[i - 1])) * up > 0, `${id}: step ${i} goes the wrong way`);
      assert.ok(contrast(steps[i], steps[i - 1]) >= 1.3, `${id}: step ${i} is hard to tell from the one before, ${contrast(steps[i], steps[i - 1]).toFixed(2)}`);
    }
    assert.ok(contrast(c['open-3'], c.panel) >= 3, id);
  }
});

test('the three modes on the map can be told apart, by colour-blind eyes too, and from your own station', () => {
  for (const [id, c] of colours) {
    const m = [c['log-voice'], c['log-cw'], c['log-digital']];
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
      for (const eyes of ['protan', 'deutan']) assert.ok(apart(m[a], m[b], eyes) >= 8, `${id}: ${m[a]} and ${m[b]}, ${eyes}: ${apart(m[a], m[b], eyes).toFixed(1)}`);
      assert.ok(apart(m[a], m[b]) >= (one(c) ? 10 : 15), `${id}: ${m[a]} and ${m[b]}: ${apart(m[a], m[b]).toFixed(1)}`);
    }
    for (const x of m) {
      assert.ok(contrast(x, c['sea-day']) >= 2.7, `${id}: ${x} on the sea`);
      assert.ok(contrast(x, c.panel) >= 3, `${id}: ${x} in the list`);
      if (!one(c)) assert.ok(apart(x, c.gold) >= 10, `${id}: ${x} looks like your own station`);
    }
  }
});

test('themes with one colour keep to it', () => {
  const hue = (h: string) => { const [, a, b] = lab(h, 'usual'); return (Math.atan2(b, a) * 180) / Math.PI; };
  for (const [id, c] of colours) {
    if (!one(c)) continue;
    for (const [name, v] of Object.entries(c)) {
      if (!v.startsWith('#') || light(v) < 0.01 || light(v) > 0.8) continue; // nearly black and nearly white have no hue to speak of
      const off = Math.abs(((hue(v) - hue(c.tint) + 540) % 360) - 180);
      assert.ok(off <= 40, `${id} ${name} ${v} is ${off.toFixed(0)}° away from ${c.tint}`);
    }
  }
  // Red light is for eyes used to the dark: little green and no blue to speak of
  for (const [name, v] of Object.entries(colours.get('red')!)) if (v.startsWith('#')) { const [r, g, b] = rgb(v); assert.ok(g <= 0.4 * r + 0.001 && b <= 0.3 * r + 0.001, `red ${name} ${v}`); }
});
