// The operator's own contacts on the map: a line to every place, and a mark where
// it ends. The mode is told by colour and by shape.
import { geoPath } from 'd3-geo';
import type { LatLon, ModeGroup } from '../data/types.ts';
import type { Place } from '../lib/log.ts';
import type { View } from './view.ts';
import { token } from '../ui/canvas.ts';

type Kind = ModeGroup | 'other';
const COLOUR: Record<Kind, string> = { voice: '--log-voice', cw: '--log-cw', digital: '--log-digital', other: '--ink-2' };
/** With more lines than this nobody sees where one goes; the older places are marks only. */
const LINES = 220;

export interface LogLayer { lines: [Kind, Path2D][]; marks: { x: number; y: number; kind: Kind; place: Place }[]; thick: number }

/** Works out everything that only changes with the view or the log. */
export function layLog(v: View, g: CanvasRenderingContext2D, here: LatLon, list: Place[]): LogLayer {
  const lines = new Map<Kind, Path2D>(), last = list.slice(-LINES);
  for (const p of last) if (!lines.has(p.group ?? 'other')) lines.set(p.group ?? 'other', new Path2D());
  v.each((_, projection) => {
    for (const p of last) geoPath(projection, lines.get(p.group ?? 'other') as unknown as CanvasRenderingContext2D)({ type: 'LineString', coordinates: [[here.lon, here.lat], [p.lon, p.lat]] });
  }, g);
  const marks = list.flatMap((place) => v.spots(place.lat, place.lon).map(([x, y]) => ({ x, y, kind: place.group ?? 'other' as Kind, place })));
  // A handful of lines can be plain to see; hundreds have to stay out of each other's way
  return { lines: [...lines], marks, thick: Math.max(0.34, Math.min(0.85, 5 / Math.sqrt(Math.max(1, last.length)))) };
}

/** Voice a disc, CW a diamond, digital a square: all of the same area. */
export function shape(g: CanvasRenderingContext2D | Path2D, kind: Kind, x: number, y: number, r: number) {
  if (kind === 'cw') { const d = r * 1.25; g.moveTo(x, y - d); g.lineTo(x + d, y); g.lineTo(x, y + d); g.lineTo(x - d, y); g.closePath(); }
  else if (kind === 'digital') { const s = r * 0.89; g.rect(x - s, y - s, s * 2, s * 2); }
  else { g.moveTo(x + r, y); g.arc(x, y, r, 0, 7); }
}

export function paintLog(g: CanvasRenderingContext2D, layer: LogLayer, mark: number) {
  const halo = token('--ground');
  g.save(); g.lineCap = 'round';
  for (const [kind, path] of layer.lines) { g.globalAlpha = layer.thick; g.strokeStyle = token(COLOUR[kind]); g.lineWidth = Math.max(1, mark * 0.075); g.stroke(path); }
  g.globalAlpha = 1; g.strokeStyle = halo; g.lineWidth = Math.max(1.5, mark * 0.12); g.lineJoin = 'round';
  const r = mark * (layer.marks.length > 500 ? 0.2 : 0.25);
  // Each with its own rim, one after another, so that the newest lies whole on top
  for (const m of layer.marks) { g.fillStyle = token(COLOUR[m.kind]); g.beginPath(); shape(g, m.kind, m.x, m.y, r); g.stroke(); g.fill(); }
  g.restore();
}

/** Words beside a point, kept on the open part of the map. */
export function paintName(g: CanvasRenderingContext2D, v: View, x: number, y: number, text: string, em: number, color: string) {
  // Where the world comes round again, the mark may lie beyond the edge and only its name reach in
  if (x < v.free.x || x > v.free.x + v.free.w || y < v.free.y || y > v.free.y + v.free.h) return;
  g.save(); g.font = `650 ${em * 0.86}px ${token('--display')}`; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const w = g.measureText(text).width, right = x + em * 0.6 + w < v.free.x + v.free.w, at = right ? x + em * 0.6 : x - em * 0.6 - w;
  g.strokeStyle = token('--ground'); g.lineWidth = em * 0.26; g.strokeText(text, at, y); g.fillStyle = color; g.fillText(text, at, y);
  g.restore();
}
