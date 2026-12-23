import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packGrid } from '../../server/src/feeds/forecast.js';
import type { PackedGrid } from '../data/types.ts';
import { unpack } from './grid.ts';
import { HOUR } from './sun.ts';

const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);

// A coarse world: every 30 degrees, 7 rows from pole to pole, 12 columns
const shape = { lat0: -90, lon0: -180, step: 30, rows: 7, cols: 12, lo: 2, hi: 60 };
const world = (f: (lat: number, lon: number) => number): number[] =>
  Array.from({ length: shape.rows * shape.cols }, (_, n) => f(-90 + 30 * Math.floor(n / shape.cols), -180 + 30 * (n % shape.cols)));
/** The 91 steps of the scale: values on it come through exactly */
const step = (n: number): number => 2 * 30 ** (n / 90);

test('what the server packs is what the screen reads', () => {
  // Every step of the scale once, in a grid of 7 x 13
  const wide = { ...shape, cols: 13 }, values = Array.from({ length: 91 }, (_, n) => step(n));
  const packed: PackedGrid = packGrid([0], [values], wide), g = unpack(packed);
  assert.equal(packed.cells.length, 91);
  assert.ok(!/["\\\s]/.test(packed.cells), 'nothing JSON would have to escape');
  for (let n = 0; n < 78; n++) near(g.at(-90 + 30 * Math.floor(n / 13), -180 + 30 * (n % 13), 0) / values[n], 1, 1e-6, `step ${n}`);
  for (let n = 78; n < 91; n++) near(g.at(90, -180 + 30 * (n - 78), 0) / values[n], 1, 1e-3, `step ${n}, at the pole`);
});

test('any value comes back within two percent, and never outside the scale', () => {
  for (let mhz = 2; mhz <= 60; mhz += 0.37) near(unpack(packGrid([0], [world(() => mhz)], shape)).at(10, 20, 0) / mhz, 1, 0.02, `${mhz} MHz`);
  near(unpack(packGrid([0], [world(() => 0.5)], shape)).at(0, 0, 0), 2, 1e-6, 'below the scale');
  near(unpack(packGrid([0], [world(() => 99)], shape)).at(0, 0, 0), 60, 1e-4, 'above the scale');
});

test('between the points and between the hours it runs in a straight line', () => {
  const a = step(10), b = step(40), c = step(70);
  const byLon = unpack(packGrid([0], [world((_, lon) => (lon === 0 ? a : lon === 30 ? b : c))], shape));
  for (const [lon, want] of [[0, a], [15, (a + b) / 2], [10, (2 * a + b) / 3], [30, b], [45, (b + c) / 2]]) near(byLon.at(12, lon, 0), want, 1e-4, `longitude ${lon}`);
  const byLat = unpack(packGrid([0], [world((lat) => (lat <= 0 ? a : c))], shape));
  for (const [lat, want] of [[-20, a], [0, a], [15, (a + c) / 2], [30, c], [80, c]]) near(byLat.at(lat, 77, 0), want, 1e-4, `latitude ${lat}`);
  const byTime = unpack(packGrid([0, HOUR, 3 * HOUR], [a, b, c].map((v) => world(() => v)), shape));
  for (const [h, want] of [[0, a], [0.5, (a + b) / 2], [1, b], [2, (b + c) / 2], [3, c]]) near(byTime.at(5, 5, h * HOUR), want, 1e-4, `hour ${h}`);
});

test('before the first and after the last hour the nearest map counts', () => {
  const g = unpack(packGrid([HOUR, 2 * HOUR], [step(20), step(60)].map((v) => world(() => v)), shape));
  assert.deepEqual([g.from, g.to], [HOUR, 2 * HOUR]);
  for (const t of [-1e12, 0, HOUR]) near(g.at(0, 0, t), step(20), 1e-4, `${t}`);
  for (const t of [2 * HOUR, 1e13]) near(g.at(0, 0, t), step(60), 1e-4, `${t}`);
});

test('there is no seam at the date line and no hole at the poles', () => {
  const g = unpack(packGrid([0], [world((lat, lon) => step(45 + Math.round(20 * Math.cos((lon * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180))))], shape));
  for (const lat of [-90, -89.99, -61, 0, 33.3, 89.99, 90]) {
    near(g.at(lat, 180, 0), g.at(lat, -180, 0), 1e-9, 'both names of the line');
    near(g.at(lat, 179.999, 0), g.at(lat, -179.999, 0), 1e-2, 'either side of it');
    near(g.at(lat, 200, 0), g.at(lat, -160, 0), 1e-4, 'counted on past 180');
    for (let lon = -180; lon <= 180; lon += 7.5) { const v = g.at(lat, lon, 0); assert.ok(v >= 2 && v <= 60, `${lat} ${lon}: ${v}`); }
  }
});

test('a grid with cells missing is refused', () => {
  const g = packGrid([0, HOUR], [world(() => 9), world(() => 9)], shape);
  assert.throws(() => unpack({ ...g, cells: g.cells.slice(1) }), /size/);
  assert.throws(() => unpack({ ...g, hours: [0] }), /size/);
});
