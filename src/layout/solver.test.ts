import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerRoom, DEFAULT_ORDER, GAP, rootSize, solve, SPECS, type Layout, type Rect } from './solver.ts';
import type { PanelId } from '../data/types.ts';

const ALL: PanelId[] = ['map', ...DEFAULT_ORDER];
const HEADER = 9;

function check(l: Layout, W: number, H: number, panels: PanelId[], label: string) {
  const rects: (Rect & { name: string })[] = l.cells.map((c) => ({ ...c, name: c.ids.join('+') }));
  if (l.map) rects.push({ ...l.map, name: 'map' });
  for (const r of rects) {
    assert.ok(r.x >= -0.01 && r.x + r.w <= W + 0.01, `${label}: ${r.name} sticks out sideways`);
    assert.ok(r.y >= -0.01 && r.y + r.h <= l.height + 0.01, `${label}: ${r.name} sticks out below`);
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    const over = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01;
    assert.ok(!over, `${label}: ${a.name} overlaps ${b.name}`);
  }
  const shown = l.cells.flatMap((c) => c.ids).concat(l.map ? ['map'] : []);
  assert.deepEqual([...shown].sort(), [...panels].sort(), `${label}: every panel appears exactly once`);
  for (const c of l.cells) for (const id of c.ids) {
    const s = SPECS[id as keyof typeof SPECS];
    assert.ok(c.h >= s.h - 0.01, `${label}: ${id} is ${c.h.toFixed(1)} high, needs ${s.h}`);
    if (l.mode !== 'scroll') assert.ok(c.w >= s.w - 0.01, `${label}: ${id} is ${c.w.toFixed(1)} wide, needs ${s.w}`);
  }
  if (l.mode !== 'scroll') {
    const used = rects.reduce((s, r) => s + r.w * r.h, 0);
    assert.ok(used / (W * H) > 0.9, `${label}: only ${Math.round((100 * used) / (W * H))}% of the window is used`);
  }
}

const SCREENS = [[1366, 768], [1440, 900], [1920, 1080], [2560, 1440], [3840, 2160], [3440, 1440], [1280, 1024], [1024, 768], [1080, 1920], [820, 1180], [390, 844], [844, 390], [2160, 3840], [5120, 1440]];

test('real screens: nothing overlaps, sticks out, is too small or goes missing', () => {
  for (const [w, h] of SCREENS) for (const text of [0.85, 1, 1.25]) {
    const rem = rootSize(w, h, text), W = w / rem - 1.25, H = h / rem - HEADER - 0.6;
    check(solve(W, H, ALL), W, H, ALL, `${w}x${h} text ${text}`);
  }
});

test('any window size in between', () => {
  for (let W = 24; W <= 260; W += 7) for (let H = 20; H <= 170; H += 7) check(solve(W, H, ALL), W, H, ALL, `${W}x${H} rem`);
});

test('fewer panels still fill the window', () => {
  const sets: PanelId[][] = [['map'], ['map', 'brief'], ['map', 'brief', 'dx', 'space'], ['brief', 'dx'], ['map', 'planner'], ['map', 'bands', 'planner', 'contests'], ['map', 'moon', 'nets', 'sun', 'vhf', 'dx']];
  for (const [w, h] of SCREENS) for (const set of sets) {
    const rem = rootSize(w, h), W = w / rem - 1.25, H = h / rem - HEADER - 0.6;
    const l = solve(W, H, set);
    const shown = l.cells.flatMap((c) => c.ids).concat(l.map ? ['map'] : []);
    assert.deepEqual([...shown].sort(), [...set].sort(), `${w}x${h} ${set}`);
    for (const c of l.cells) assert.ok(c.w > 0 && c.h > 0);
  }
});

test('order decides who gets a place of their own', () => {
  const l = solve(118, 57, ALL);
  const alone = l.cells.filter((c) => c.ids.length === 1).map((c) => c.ids[0]);
  for (const id of ['brief', 'dx', 'space', 'planner', 'bands'] as PanelId[]) assert.ok(alone.includes(id), `${id} should not share`);
  const first: PanelId[] = ['map', 'moon', ...DEFAULT_ORDER.filter((p) => p !== 'moon')];
  assert.ok(solve(118, 57, first).cells.some((c) => c.ids.length === 1 && c.ids[0] === 'moon'));
});

test('columns are filled to the last pixel', () => {
  for (const [W, H] of [[118, 57], [137, 68], [168, 85]]) {
    const l = solve(W, H, ALL);
    const xs = new Set(l.cells.map((c) => c.x.toFixed(3)));
    for (const x of xs) {
      const col = l.cells.filter((c) => c.x.toFixed(3) === x);
      const bottom = Math.max(...col.map((c) => c.y + c.h));
      assert.ok(Math.abs(bottom - H) < 0.02, `column at ${x} ends at ${bottom}, window is ${H}`);
    }
    assert.ok(GAP > 0);
  }
});

test('type size follows the window', () => {
  assert.equal(rootSize(1920, 1080), 16);
  assert.ok(rootSize(3840, 2160) > 22 && rootSize(3840, 2160) < 23);
  assert.equal(rootSize(390, 844), 16);
  assert.ok(rootSize(1366, 768) >= 13);
  assert.equal(rootSize(1920, 1080, 1.25), 20);
});

test('a banner never costs the one-screen layout, and gets what it asks for on ordinary screens', () => {
  const rooms = (w: number, h: number) => { const rem = rootSize(w, h), W = w / rem - 1.25, H = h / rem - HEADER - 1.5; return { W, H, wanted: [5, 6.5, 8.5].map((r) => Math.min(r, (0.15 * h) / rem)) }; };
  for (let w = 900; w <= 2600; w += 61) for (let h = 560; h <= 1500; h += 47) {
    const { W, H, wanted } = rooms(w, h), whole = solve(W, H, ALL).mode !== 'scroll';
    for (const want of wanted) {
      const got = bannerRoom(want, W, H, ALL);
      if (!whole) { assert.equal(got, want, `${w}x${h}`); continue; }
      assert.ok(got === 0 || (got >= 2.5 && got <= want), `${w}x${h}: ${got}`);
      assert.notEqual(solve(W, H - got, ALL).mode, 'scroll', `${w}x${h}: ${got}`);
    }
  }
  // A browser on a small laptop: lower than asked. Lower still, and there is nothing to spare
  { const { W, H, wanted } = rooms(1366, 650), got = bannerRoom(wanted[1], W, H, ALL); assert.ok(got >= 4 && got < wanted[1], String(got)); }
  { const { W, H, wanted } = rooms(1280, 600); assert.equal(bannerRoom(wanted[1], W, H, ALL), 0); }
  for (const [w, h] of [[1366, 768], [1440, 900], [1600, 900], [1920, 1080], [2560, 1440], [3840, 2160], [1080, 1920]]) { const { W, H, wanted } = rooms(w, h); assert.deepEqual(wanted.map((r) => bannerRoom(r, W, H, ALL)), wanted, `${w}x${h}`); }
  assert.equal(bannerRoom(0, 100, 50, ALL), 0);
});
