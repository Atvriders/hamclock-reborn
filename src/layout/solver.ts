// Fits the panels to whatever window there is.
//
// Everything is in rem, and the root font grows gently with the window, so a
// bigger screen gets both larger type and more panels. The rules:
//   * the map always has the middle (or the top, on a tall window)
//   * every column is filled exactly from top to bottom
//   * no panel is ever smaller than it can be read at
//   * nothing is dropped: panels that don't fit share a cell and take turns
import type { PanelId } from '../data/types.ts';

export interface Rect { x: number; y: number; w: number; h: number }
/** One place on the screen. More than one panel means they take turns. */
export interface Cell extends Rect { ids: PanelId[] }
export interface Layout {
  mode: 'wide' | 'tall' | 'scroll';
  map: Rect | null;
  cells: Cell[];
  /** total height; larger than the window only in scroll mode */
  height: number;
}

interface Spec {
  /** smallest readable size, comfortable height, and appetite for spare height */
  w: number; h: number; ideal: number; grow: number;
  /** preferred place: beside the map or underneath it */
  at: 'left' | 'right' | 'under';
}

/** Everything with a place of its own. The map always has one, the log is a tab on another panel. */
type Id = Exclude<PanelId, 'map' | 'log'>;

export const SPECS: Record<Id, Spec> = {
  brief:       { w: 21, h: 14,  ideal: 25,   grow: 4,   at: 'left' },
  planner:     { w: 30, h: 12,  ideal: 18,   grow: 2,   at: 'under' },
  bands:       { w: 21, h: 12,  ideal: 20,   grow: 2,   at: 'under' },
  dx:          { w: 21, h: 10,  ideal: 17,   grow: 4,   at: 'right' },
  space:       { w: 21, h: 12,  ideal: 14.5, grow: 0.7, at: 'left' },
  dxpeditions: { w: 21, h: 8.5, ideal: 12,   grow: 1.5, at: 'right' },
  contests:    { w: 21, h: 7.5, ideal: 10,   grow: 1.2, at: 'right' },
  satellites:  { w: 21, h: 8,   ideal: 11,   grow: 1.2, at: 'right' },
  outlook:     { w: 21, h: 8.5, ideal: 10,   grow: 0.7, at: 'left' },
  activators:  { w: 21, h: 8,   ideal: 12,   grow: 1.5, at: 'right' },
  greyline:    { w: 21, h: 8.5, ideal: 10,   grow: 0.7, at: 'left' },
  vhf:         { w: 21, h: 8,   ideal: 10,   grow: 0.7, at: 'left' },
  xray:        { w: 21, h: 8,   ideal: 9.5,  grow: 0.7, at: 'left' },
  weather:     { w: 21, h: 8,   ideal: 9.5,  grow: 0.5, at: 'left' },
  nets:        { w: 21, h: 7.5, ideal: 10,   grow: 1,   at: 'right' },
  beacons:     { w: 21, h: 8,   ideal: 10,   grow: 0.5, at: 'left' },
  moon:        { w: 21, h: 8.5, ideal: 10,   grow: 0.5, at: 'left' },
  sun:         { w: 21, h: 9,   ideal: 13,   grow: 0.7, at: 'left' },
};

/** Most useful first; settings can change it. */
export const DEFAULT_ORDER = Object.keys(SPECS) as Id[];

export const GAP = 0.625;

/** Root font size in px for a window: 16 at 1920 x 1080, gently more or less elsewhere. */
export function rootSize(width: number, height: number, text = 1): number {
  if (width < 700) return 16 * text;
  const s = Math.sqrt(Math.min(width / 1920, height / 1080));
  const tall = height > width ? Math.sqrt(width / 1080) * 0.9 : 0;
  return Math.max(13, Math.min(32, 16 * Math.max(s, tall))) * text;
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const minH = (ids: Id[]) => Math.max(...ids.map((i) => SPECS[i].h));

/** Give a column's cells their heights: minimum, then up to comfortable, then by appetite. */
function share(cells: Id[][], total: number): number[] {
  const h = cells.map(minH);
  let left = total - sum(h) - GAP * (cells.length - 1);
  for (const target of [(i: number) => Math.max(...cells[i].map((p) => SPECS[p].ideal)), () => Infinity]) {
    for (let round = 0; round < 12 && left > 0.001; round++) {
      const hungry = cells.map((_, i) => i).filter((i) => h[i] < target(i) - 0.001);
      if (!hungry.length) break;
      const appetite = sum(hungry.map((i) => Math.max(...cells[i].map((p) => SPECS[p].grow))));
      let used = 0;
      for (const i of hungry) {
        const more = Math.min(target(i) - h[i], (left * Math.max(...cells[i].map((p) => SPECS[p].grow))) / appetite);
        h[i] += more; used += more;
      }
      left -= used;
    }
  }
  return h;
}

interface Column { rect: Rect; prefer: Spec['at'][]; cells: Id[][] }

/** Between smallest and comfortable: what a panel should get before another one is squeezed in. */
const cozy = (id: Id) => SPECS[id].h + 0.6 * (SPECS[id].ideal - SPECS[id].h);
const cozyCell = (ids: Id[]) => Math.max(...ids.map(cozy));

/** Put panels into columns in order of importance; the rest take turns in the least important cells. */
function fill(columns: Column[], order: Id[]): Cell[] {
  const taken = (c: Column, size: (ids: Id[]) => number) => sum(c.cells.map(size)) + GAP * c.cells.length;
  const wide = (c: Column, id: Id) => SPECS[id].w <= c.rect.w + 0.01;
  const place = (ids: Id[], size: (ids: Id[]) => number): Id[] => ids.filter((id) => {
    const able = columns.filter((c) => wide(c, id) && taken(c, size) + size([id]) <= c.rect.h + 0.01);
    const liked = able.filter((c) => c.prefer.includes(SPECS[id].at));
    const pick = (liked.length ? liked : able).sort((a, b) => taken(a, size) / a.rect.h - taken(b, size) / b.rect.h)[0];
    pick?.cells.push([id]);
    return !pick;
  });
  let waiting = place(order, cozyCell);
  // Taking turns is fine for two or three panels; beyond that squeeze some in
  const lead = new Set(order.slice(0, 2));
  const shareable = () => columns.reduce((n, c) => n + c.cells.filter((ids) => !lead.has(ids[0])).length, 0);
  if (waiting.length > shareable() * 1.5) waiting = place(waiting, minH);

  if (waiting.length) {
    const all = columns.flatMap((c) => c.cells.map((ids) => ({ c, ids })));
    const byRank = all.filter((x) => !lead.has(x.ids[0])).sort((a, b) => order.indexOf(b.ids[0]) - order.indexOf(a.ids[0]));
    const some = byRank.slice(0, Math.max(1, Math.ceil(waiting.length / 2)));
    const room = ({ c, ids }: { c: Column; ids: Id[] }, id: Id) =>
      wide(c, id) && taken(c, minH) - GAP - minH(ids) + Math.max(minH(ids), SPECS[id].h) <= c.rect.h + 0.01;
    for (const id of waiting) {
      const pool = [some, byRank, all].map((list) => list.filter((x) => room(x, id))).find((list) => list.length) ?? all;
      pool.sort((a, b) => a.ids.length - b.ids.length)[0]?.ids.push(id);
    }
  }
  return columns.flatMap((c) => {
    if (!c.cells.length) return [];
    const heights = share(c.cells, c.rect.h);
    let y = c.rect.y;
    return c.cells.map((ids, i) => {
      const cell = { ids: ids as PanelId[], x: c.rect.x, y, w: c.rect.w, h: heights[i] };
      y += heights[i] + GAP;
      return cell;
    });
  });
}

const column = (x: number, y: number, w: number, h: number, ...prefer: Spec['at'][]): Column => ({ rect: { x, y, w, h }, prefer, cells: [] });

/** Everything on one long page: phones, and windows too small for the whole picture. */
function scroll(W: number, order: Id[], withMap: boolean): Layout {
  const n = Math.max(1, Math.min(3, Math.floor((W + GAP) / (22 + GAP))));
  const w = (W - GAP * (n - 1)) / n;
  const map = withMap ? { x: 0, y: 0, w: W, h: Math.min(W * 0.66, 34) } : null;
  const top = map ? map.h + GAP : 0;
  const bottoms = Array.from({ length: n }, () => top);
  const cells: Cell[] = [];
  for (const id of order) {
    const wide = n > 1 && SPECS[id].w > w ? n : 1, h = SPECS[id].ideal;
    if (wide > 1) {
      const y = Math.max(...bottoms);
      cells.push({ ids: [id], x: 0, y, w: W, h }); bottoms.fill(y + h + GAP);
    } else {
      const c = bottoms.indexOf(Math.min(...bottoms));
      cells.push({ ids: [id], x: c * (w + GAP), y: bottoms[c], w, h }); bottoms[c] += h + GAP;
    }
  }
  // Square off the bottom edge
  const height = Math.max(...bottoms) - GAP;
  for (let c = 0; c < n; c++) {
    const last = cells.filter((k) => k.w <= w + 0.01 && Math.abs(k.x - c * (w + GAP)) < 0.01).pop();
    if (last && bottoms[c] - GAP < height && last.y + last.h + GAP >= bottoms[c] - 0.01) last.h = height - last.y;
  }
  return { mode: 'scroll', map, cells, height };
}

/** With more than this many panels taking turns in one place, a scrolling page serves better. */
const LONGEST_QUEUE = 4;

/**
 * @param W @param H  room below the header, in rem
 * @param panels  what to show, most important first
 */
export function solve(W: number, H: number, panels: PanelId[]): Layout {
  const fixed = onOneScreen(W, H, panels);
  const crowded = fixed.cells.some((c) => c.ids.length > LONGEST_QUEUE || c.ids.some((id) => c.h < SPECS[id as Id].h - 0.01 || c.w < SPECS[id as Id].w - 0.01));
  return crowded ? scroll(W, panels.filter((p): p is Id => p !== 'map' && p in SPECS), panels.includes('map')) : fixed;
}

/**
 * How high a banner may be, in rem, above panels that would have W x H to themselves:
 * as high as wanted, or as much lower as it takes to keep everything on one screen.
 * 0 when not even a narrow strip can be spared.
 */
export function bannerRoom(wanted: number, W: number, H: number, panels: PanelId[]): number {
  const whole = (h: number) => solve(W, H - h, panels).mode !== 'scroll';
  if (!wanted || !whole(0)) return wanted;
  for (let h = wanted; h >= 2.5; h -= 0.25) if (whole(h)) return h;
  return 0;
}

function onOneScreen(W: number, H: number, panels: PanelId[]): Layout {
  const withMap = panels.includes('map');
  const order = panels.filter((p): p is Id => p !== 'map' && p in SPECS);
  if (!order.length) return { mode: 'wide', map: withMap ? { x: 0, y: 0, w: W, h: H } : null, cells: [], height: H };
  if (W < 52 || H < 34 || W * H < 3200) return scroll(W, order, withMap);

  if (!withMap) {
    const n = Math.max(1, Math.floor((W + GAP) / (24 + GAP))), w = (W - GAP * (n - 1)) / n;
    const under = order.filter((i) => SPECS[i].w > w);
    if (!under.length) {
      const cols = Array.from({ length: n }, (_, i) => column(i * (w + GAP), 0, w, H, 'left', 'right', 'under'));
      return { mode: 'wide', map: null, cells: fill(cols, order).filter((c) => c.h > 0), height: H };
    }
  }

  const under = order.filter((i) => SPECS[i].at === 'under');
  const beside = order.filter((i) => SPECS[i].at !== 'under');

  if (W < H * 1.05 || (W < 78 && W < H * 1.3)) {
    // Tall: map across the top, the 24-hour panels under it, the rest in columns
    const n = Math.max(2, Math.floor((W + GAP) / (25 + GAP))), w = (W - GAP * (n - 1)) / n;
    const mapH = withMap ? Math.min(W * 0.56, H * 0.36) : 0;
    const rowH = under.length ? Math.max(14, Math.min(20, H * 0.14)) : 0;
    const map = withMap ? { x: 0, y: 0, w: W, h: mapH } : null;
    const y1 = mapH + (withMap ? GAP : 0), y2 = y1 + rowH + (rowH ? GAP : 0);
    const cells = under.length ? row(under, 0, y1, W, rowH) : [];
    const cols = Array.from({ length: n }, (_, i) => column(i * (w + GAP), y2, w, H - y2, ...(i < n / 2 ? ['left'] as const : ['right'] as const)));
    return { mode: 'tall', map, cells: [...cells, ...fill(cols, beside)], height: H };
  }

  // Wide: columns either side, map in the middle, 24-hour panels under it. The
  // map keeps nearly half the width: it is the picture people look at first.
  const colW = (n: number) => Math.max(21.5, Math.min(29, W * (n > 2 ? 0.176 : 0.21)));
  const middle = (n: number) => W - n * (colW(n) + GAP);
  const wanted = Math.max(1, Math.ceil(sum(beside.map((i) => SPECS[i].ideal + GAP)) / H));
  let sides = beside.length ? 1 : 0;
  while (sides < Math.min(6, wanted) && middle(sides + 1) >= Math.max(44, W * 0.45)) sides++;
  const w = colW(sides), left = Math.floor(sides / 2), right = sides - left;
  const cx = left * (w + GAP), cw = W - sides * (w + GAP);
  const rowH = under.length ? Math.max(13, Math.min(H * 0.36, 30)) : 0;
  const map = withMap ? { x: cx, y: 0, w: cw, h: H - rowH - (rowH ? GAP : 0) } : null;
  const cells = under.length ? row(under, cx, withMap ? H - rowH : 0, cw, withMap ? rowH : H) : [];
  const cols = [
    ...Array.from({ length: left }, (_, i) => column(i * (w + GAP), 0, w, H, 'left')),
    ...Array.from({ length: right }, (_, i) => column(cx + cw + GAP + i * (w + GAP), 0, w, H, 'right')),
  ];
  return { mode: 'wide', map, cells: [...cells, ...fill(cols, beside)], height: H };
}

/** The wide panels side by side, or taking turns when there is no room for that. */
function row(ids: Id[], x: number, y: number, w: number, h: number): Cell[] {
  const need = sum(ids.map((i) => SPECS[i].w)) + GAP * (ids.length - 1);
  if (need > w) return [{ ids: ids as PanelId[], x, y, w, h }];
  const spare = w - need, total = sum(ids.map((i) => SPECS[i].w));
  let at = x;
  return ids.map((id) => {
    const cell = { ids: [id] as PanelId[], x: at, y, w: SPECS[id].w + (spare * SPECS[id].w) / total, h };
    at += cell.w + GAP;
    return cell;
  });
}
