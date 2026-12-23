// Where a band should reach from here at a given time, as a field from 0 to 1.
import type { BandId, LatLon } from '../data/types.ts';
import type { Forecast } from '../lib/prop.ts';
import { band } from '../lib/bands.ts';

export interface Field { rows: number; cols: number; v: Float32Array; at(lat: number, lon: number): number }

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** The same limits as openness() in prop.ts, with soft edges instead of steps. */
function strength(mhz: number, muf: number, luf: number): number {
  return Math.min(clamp((1.35 - mhz / muf) / 0.35), clamp((mhz / luf - 0.85) / 0.15));
}

/** `step` degrees between points: 4 when still, 8 while the time is being dragged. */
export function coverage(f: Forecast, here: LatLon, id: BandId, t: number, step: number): Field {
  const rows = Math.round(180 / step) + 1, cols = Math.round(360 / step), v = new Float32Array(rows * cols), mhz = band(id).khz / 1000;
  if (band(id).f2) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const p = f.path(here, { lat: Math.max(-89.5, Math.min(89.5, -90 + r * step)), lon: -180 + c * step }, t);
      v[r * cols + c] = strength(mhz, p.muf, p.luf);
    }
  }
  // Hop counts change in jumps; the ionosphere doesn't, so round the corners off
  for (let pass = 0; pass < (step < 6 ? 2 : 1); pass++) {
    const a = v.slice();
    for (let r = 1; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols, e = i + ((c + 1) % cols), w = i + ((c + cols - 1) % cols);
      v[i + c] = (4 * a[i + c] + 2 * (a[e] + a[w] + a[i + c + cols] + a[i + c - cols]) + a[e + cols] + a[w + cols] + a[e - cols] + a[w - cols]) / 16;
    }
  }
  return {
    rows, cols, v,
    at(lat, lon) {
      const y = Math.max(0, Math.min(rows - 1.001, (lat + 90) / step)), x = ((((lon + 180) / step) % cols) + cols) % cols;
      const y0 = Math.floor(y), x0 = Math.floor(x) % cols, x1 = (x0 + 1) % cols, u = x - Math.floor(x), w = y - y0, p = y0 * cols;
      return (v[p + x0] * (1 - u) + v[p + x1] * u) * (1 - w) + (v[p + cols + x0] * (1 - u) + v[p + cols + x1] * u) * w;
    },
  };
}
