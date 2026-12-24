// Paints the strip of sky across the top: the station's sky from a few hours ago
// at the left edge to a day ahead at the right, with the sun and moon where they
// will really be.
import type { LatLon } from '../data/types.ts';
import { css, darkness, natural, skyColor } from '../lib/sky.ts';
import { sunElevation } from '../lib/sun.ts';
import { seeded, token } from '../ui/canvas.ts';

export interface SkySpec {
  here: LatLon;
  /** time at the left edge and ms per px */
  from: number;
  msPerPx: number;
  /** y of the horizon */
  horizon: number;
  /** elevation of the moon at a time, or null while its library is loading */
  moon: ((t: number) => number) | null;
  em: number;
}

/** Height above the horizon in the picture: low sun gets more room, that's where things happen. */
export const lift = (elevation: number, horizon: number, em: number): number =>
  horizon - Math.sign(elevation) * Math.pow(Math.min(1, Math.abs(elevation) / 78), 0.72) * (horizon - em * 0.9);

const GRAIN = 4; // px per painted column; the canvas smooths between them

export function paintSky(g: CanvasRenderingContext2D, w: number, h: number, s: SkySpec) {
  const cols = Math.ceil(w / GRAIN) + 1, rows = 48;
  const sky = new OffscreenCanvas(cols, rows), k = sky.getContext('2d')!;
  const img = k.createImageData(cols, rows);
  const sun: number[] = [];
  for (let x = 0; x < cols; x++) {
    const e = sunElevation(s.from + x * GRAIN * s.msPerPx, s.here.lat, s.here.lon);
    sun.push(e);
    for (let y = 0; y < rows; y++) {
      const c = skyColor(e, 1 - y / (rows - 1)), i = (y * cols + x) * 4;
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
    }
  }
  k.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(sky, 0, 0, cols, rows, -GRAIN / 2, 0, cols * GRAIN, s.horizon + 1);

  // Stars keep their place in time, so they drift left with the night
  const cell = s.em * 1.15, slot = cell * s.msPerPx, first = Math.floor(s.from / slot);
  for (let n = first; n * slot < s.from + w * s.msPerPx; n++) {
    const r = seeded(n * 7919 + 13);
    for (let i = 0; i < 3; i++) {
      const t = (n + r()) * slot, x = (t - s.from) / s.msPerPx, up = r(), bright = r(), y = (1 - 0.16 - up * 0.82) * s.horizon;
      const a = darkness(sunElevation(t, s.here.lat, s.here.lon));
      if (a <= 0.05 || x < 0 || x > w) continue;
      g.fillStyle = natural('#e2eef0', +(a * (0.16 + 0.62 * bright ** 3)).toFixed(3));
      const size = s.em * (0.045 + 0.06 * bright ** 4);
      g.beginPath(); g.arc(x, y, size, 0, 7); g.fill();
    }
  }

  // Everything below the horizon is ground
  g.fillStyle = token('--ground');
  g.fillRect(0, s.horizon, w, h - s.horizon);

  const curve = (f: (t: number) => number) => {
    g.beginPath();
    let pen = false;
    for (let x = 0; x <= w; x += 3) {
      const e = f(s.from + x * s.msPerPx);
      if (e < 0) { pen = false; continue; }
      const y = lift(e, s.horizon, s.em);
      if (pen) g.lineTo(x, y); else g.moveTo(x, y);
      pen = true;
    }
  };
  g.lineWidth = 1.5;
  curve((t) => sunElevation(t, s.here.lat, s.here.lon));
  g.strokeStyle = natural('#ffe9b2', 0.5); g.stroke();
  if (s.moon) {
    curve(s.moon);
    g.strokeStyle = natural('#bedcf5', 0.34); g.setLineDash([2, 4]); g.stroke(); g.setLineDash([]);
  }

  // A thin bright seam where the day meets the ground
  for (let x = 0; x < cols; x++) {
    g.fillStyle = css(skyColor(sun[x], 0), 0.55);
    g.fillRect(x * GRAIN - GRAIN / 2, s.horizon, GRAIN, 1);
  }
}

/** The sun, with a glow that belongs to the light around it. */
export function paintSun(g: CanvasRenderingContext2D, x: number, y: number, r: number, elevation: number) {
  const warm = elevation < 8;
  const glow = g.createRadialGradient(x, y, 0, x, y, r * 6);
  glow.addColorStop(0, warm ? natural('#ffc470', 0.65) : natural('#fff4d0', 0.6));
  glow.addColorStop(0.25, warm ? natural('#ffb05c', 0.25) : natural('#fff0c8', 0.22));
  glow.addColorStop(1, natural('#ffc878', 0));
  g.fillStyle = glow;
  g.fillRect(x - r * 6, y - r * 6, r * 12, r * 12);
  g.fillStyle = natural(warm ? '#ffd28a' : '#fff3cf');
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}

/** The moon with its real phase: 0 new, 0.5 full, lit on the right while it grows. */
export function paintMoon(g: CanvasRenderingContext2D, x: number, y: number, r: number, phase: number) {
  g.fillStyle = natural('#33505c');
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  const lit = (1 - Math.cos(phase * 2 * Math.PI)) / 2, grows = phase < 0.5;
  if (lit < 0.015) return;
  g.fillStyle = natural('#e9f1f4');
  g.beginPath();
  g.arc(x, y, r, -Math.PI / 2, Math.PI / 2, !grows);
  g.ellipse(x, y, r * Math.abs(1 - 2 * lit), r, 0, Math.PI / 2, -Math.PI / 2, grows ? lit < 0.5 : lit >= 0.5);
  g.fill();
}

/** A small tower with a beam antenna, standing where "now" meets the horizon. */
export function paintStation(g: CanvasRenderingContext2D, x: number, ground: number, em: number) {
  const h = em * 2.7, w = em * 0.2, shade = token('--chip-raised');
  g.strokeStyle = shade; g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = Math.max(1.4, em * 0.085);
  const line = (...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  line(x - w, ground + 1, x - w * 0.35, ground - h); line(x + w, ground + 1, x + w * 0.35, ground - h);
  for (let i = 0; i < 6; i++) {
    const a = i / 6, b = (i + 1) / 6, wa = w * (1 - 0.65 * a), wb = w * (1 - 0.65 * b), s = i % 2 ? 1 : -1;
    line(x + s * wa, ground - h * a, x - s * wb, ground - h * b);
  }
  line(x, ground - h, x, ground - h - em * 0.32);
  const top = ground - h - em * 0.26;
  g.lineWidth = Math.max(1.6, em * 0.1);
  line(x - em * 0.95, top + em * 0.05, x + em * 1.15, top - em * 0.05);
  g.lineWidth = Math.max(1.2, em * 0.075);
  for (const [dx, len] of [[-0.9, 0.42], [-0.32, 0.38], [0.3, 0.35], [0.75, 0.32], [1.1, 0.29]]) line(x + dx * em, top - len * em, x + dx * em, top + len * em);
  g.fillStyle = shade;
  g.beginPath(); g.roundRect(x + em * 0.75, ground - em * 0.72, em * 1.35, em * 0.75, [em * 0.08, em * 0.08, 0, 0]); g.fill();
  g.beginPath(); g.moveTo(x + em * 0.6, ground - em * 0.68); g.lineTo(x + em * 1.42, ground - em * 1.18); g.lineTo(x + em * 2.24, ground - em * 0.68); g.fill();
  g.fillStyle = natural('#ffd38a');
  g.fillRect(x + em * 1.25, ground - em * 0.5, em * 0.22, em * 0.24);
}
