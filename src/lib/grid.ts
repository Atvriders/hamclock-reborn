// Reads the grids the server sends: one printable character per cell, on a log
// scale, layer after layer. Same alphabet as server/src/feeds/forecast.js.
import type { PackedGrid } from '../data/types.ts';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** '#' is 0 and '~' is 90; the backslash is skipped because JSON would escape it. */
const LEVELS = 91;
const index = (code: number) => code - 35 - (code > 92 ? 1 : 0);

export interface Grid {
  from: number;
  to: number;
  /** smooth in space and time; times outside the grid use the nearest layer */
  at(lat: number, lon: number, t: number): number;
}

export function unpack(g: PackedGrid): Grid {
  const { rows, cols, hours } = g, layer = rows * cols;
  if (g.cells.length !== layer * hours.length) throw new Error('grid size does not match');
  const scale = Float32Array.from({ length: LEVELS }, (_, n) => g.lo * (g.hi / g.lo) ** (n / (LEVELS - 1)));
  const v = new Float32Array(g.cells.length);
  for (let i = 0; i < v.length; i++) v[i] = scale[index(g.cells.charCodeAt(i))];
  const from = hours[0], to = hours[hours.length - 1];

  return {
    from, to,
    at(lat, lon, t) {
      const y = clamp((lat - g.lat0) / g.dLat, 0, rows - 1.0001), y0 = Math.floor(y), fy = y - y0;
      const x = ((((lon - g.lon0) / g.dLon) % cols) + cols) % cols, x0 = Math.floor(x) % cols, x1 = (x0 + 1) % cols, fx = x - Math.floor(x);
      const plane = (h: number) => {
        const p = h * layer + y0 * cols, q = p + cols;
        return (v[p + x0] * (1 - fx) + v[p + x1] * fx) * (1 - fy) + (v[q + x0] * (1 - fx) + v[q + x1] * fx) * fy;
      };
      const tt = clamp(t, from, to);
      let h = 0; while (h < hours.length - 1 && hours[h + 1] <= tt) h++;
      if (h === hours.length - 1) return plane(h);
      const w = (tt - hours[h]) / (hours[h + 1] - hours[h]);
      return w > 0 ? plane(h) * (1 - w) + plane(h + 1) * w : plane(h);
    },
  };
}
