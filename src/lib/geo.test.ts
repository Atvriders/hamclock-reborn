import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LatLon } from '../data/types.ts';
import { regionOf as serverRegionOf } from '../../server/src/shared/regions.js';
import { bearingDeg, compass, destination, distanceKm, EARTH_KM, gridToLatLon, latLonToGrid, regionOf, wrapLon } from './geo.ts';

const near = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, expected ${want} within ${within}`);
/** The same for headings and longitudes, where 359.9 and 0.1 are neighbours */
const nearAngle = (got: number, want: number, within: number, what: string) =>
  assert.ok(Math.abs(wrapLon(got - want)) <= within, `${what}: ${got}, expected ${want} within ${within}`);
const at = (lat: number, lon: number): LatLon => ({ lat, lon });
const kansas = at(39.1, -96.6), tokyo = at(35.68, 139.77);

test('distances and headings agree with the true shape of the Earth', () => {
  // From GeographicLib on the WGS84 ellipsoid. A sphere can't be better than about half a percent
  const reference: [string, LatLon, LatLon, number, number][] = [
    ['Kansas to London', kansas, at(51.5, -0.12), 7131, 43.52],
    ['Kansas to Tokyo', kansas, tokyo, 9910, 317.47],
    ['Kansas to Sydney', kansas, at(-33.87, 151.21), 14060, 253.20],
    ['Kansas to Cape Town', kansas, at(-33.92, 18.42), 14298, 105.55],
    ['Kansas to Buenos Aires', kansas, at(-34.6, -58.38), 9059, 148.90],
    ['Kansas to Honolulu', kansas, at(21.31, -157.86), 6099, 270.06],
    ['Auckland to Papeete', at(-36.85, 174.76), at(-17.54, -149.57), 4095, 68.24],
    ['Suva to Apia', at(-18.14, 178.44), at(-13.83, -171.77), 1151, 66.94],
    ['Tokyo to San Francisco', tokyo, at(37.77, -122.42), 8285, 54.41],
  ];
  for (const [what, a, b, km, heading] of reference) {
    near(distanceKm(a, b), km, km * 0.005, what);
    near(distanceKm(b, a), distanceKm(a, b), 1e-6, `${what} and back`);
    nearAngle(bearingDeg(a, b), heading, 0.25, `${what}, heading`);
  }
});

test('the worked example of the Aviation Formulary comes out', () => {
  // Los Angeles to New York: 0.623585 radians, setting out on 1.150035. After 100 nautical miles: 34°37'N 116°33'W
  const lax = at(33.95, -118.4), jfk = at(40 + 38 / 60, -(73 + 47 / 60)), rad = Math.PI / 180;
  near(distanceKm(lax, jfk) / EARTH_KM, 0.623585, 1e-6, 'distance');
  near(bearingDeg(lax, jfk) * rad, 1.150035, 1e-6, 'course');
  const p = destination(lax, bearingDeg(lax, jfk), (100 / 60) * rad * EARTH_KM);
  near(p.lat, 34 + 37 / 60, 0.01, 'latitude'); near(p.lon, -(116 + 33 / 60), 0.01, 'longitude');
});

test('going the measured way arrives at the place', () => {
  const places = [kansas, tokyo, at(0, 0), at(0, 180), at(-17, 179.9), at(-17, -179.9), at(64.1, -21.9), at(-54.8, -68.3), at(89.9, 40), at(-89.9, -100)];
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    const p = destination(a, bearingDeg(a, b), distanceKm(a, b));
    near(distanceKm(p, b), 0, 0.001, `from ${a.lat} ${a.lon} to ${b.lat} ${b.lon}`);
    assert.ok(p.lon >= -180 && p.lon < 180, `longitude ${p.lon}`);
  }
});

test('the same spot, the far side of the Earth and the poles', () => {
  assert.equal(distanceKm(kansas, kansas), 0);
  assert.equal(bearingDeg(kansas, kansas), 0);
  near(distanceKm(kansas, at(-39.1, 83.4)), Math.PI * EARTH_KM, 0.001, 'antipode');
  near(distanceKm(at(90, 0), at(90, 137)), 0, 1e-6, 'the pole is one place at any longitude');
  nearAngle(bearingDeg(kansas, at(90, 77)), 0, 1e-6, 'to the North Pole');
  nearAngle(bearingDeg(kansas, at(-90, 77)), 180, 1e-6, 'to the South Pole');
  near(destination(kansas, 0, distanceKm(kansas, at(90, 0))).lat, 90, 1e-6, 'arriving at the pole');
});

test('from the exact pole every heading runs down its own meridian', () => {
  // bearingDeg() gets this right: from the North Pole, longitude 90 E is on heading 90
  nearAngle(bearingDeg(at(90, 0), at(45, 90)), 90, 1e-6, 'heading');
  for (const [pole, heading, lon] of [[90, 90, 90], [90, 180, 0], [90, 270, -90], [-90, 0, 0], [-90, 90, 90], [-90, 200, -160]]) {
    nearAngle(destination(at(pole, 0), heading, 5000).lon, lon, 0.001, `from ${pole} on heading ${heading}`);
  }
});

test('longitudes wrap at the date line', () => {
  assert.deepEqual([0, 180, -180, 181, -181, 540, -540, 359, 720].map(wrapLon), [0, -180, -180, -179, 179, -180, -180, -1, 0]);
});

test('compass points', () => {
  assert.deepEqual([0, 11.2, 11.3, 43, 90, 180, 270, 348.7, 348.8, 360, 405, -45].map(compass),
    ['N', 'N', 'NNE', 'NE', 'E', 'S', 'W', 'NNW', 'N', 'N', 'NE', 'NW']);
});

test('locators of known places', () => {
  const known: [string, number, number][] = [
    ['FN31pr', 41.71478, -72.72726], // W1AW
    ['JN58td', 48.14666, 11.60833], // Munich
    ['FM18lw', 38.92, -77.065], // Washington
    ['GF15vc', -34.91, -56.21166], // Montevideo
    ['RE78ir', -41.28333, 174.745], // Wellington
    ['CM87wj', 37.41371, -122.10732], // Palo Alto
  ];
  for (const [grid, lat, lon] of known) {
    assert.equal(latLonToGrid(lat, lon, 6), grid);
    assert.equal(latLonToGrid(lat, lon), grid.slice(0, 4));
    const six = gridToLatLon(grid)!, four = gridToLatLon(grid.slice(0, 4))!;
    near(six.lat, lat, 1 / 48 + 1e-9, grid); near(six.lon, lon, 1 / 24 + 1e-9, grid);
    near(four.lat, lat, 0.5, grid); near(four.lon, lon, 1, grid);
  }
  assert.deepEqual(gridToLatLon(' fn31PR '), gridToLatLon('FN31pr'), 'small letters and spaces are fine');
});

test('the centre of a locator lies in that locator, all round the world', () => {
  const letters = 'ABCDEFGHIJKLMNOPQR';
  for (const a of letters) for (const b of letters) for (const rest of ['00', '99', '47', '00aa', '99xx', '52lm']) {
    const p = gridToLatLon(a + b + rest)!;
    assert.equal(latLonToGrid(p.lat, p.lon, rest.length === 2 ? 4 : 6), a + b + rest);
  }
  // The edges of the world still belong to a square
  assert.deepEqual([[-90, -180], [90, 179.999], [90, 180], [0, 180]].map(([lat, lon]) => latLonToGrid(lat, lon, 6)), ['AA00aa', 'RR99xx', 'AR09ax', 'AJ00aa']);
});

test('what is no locator gives null', () => {
  for (const s of ['', ' ', 'EM', 'EM1', 'EM19a', 'EM19yy', 'SM19', 'ES19', '19EM', 'EM19aa5', 'EM19aa55', 'K1ABC', 'EM 19']) assert.equal(gridToLatLon(s), null, s);
});

test('the screen and the server put every place in the same region', () => {
  for (let lat = -90; lat <= 90; lat += 2.5) for (let lon = -180; lon <= 180; lon += 2.5) assert.equal(regionOf(lat, lon), serverRegionOf(lat, lon), `${lat} ${lon}`);
  const cities: [string, number, number][] = [
    ['nae', 40.7, -74], ['nac', 41.9, -87.6], ['naw', 47.6, -122.3], ['car', 18, -76.8], ['sa', -22.9, -43.2], ['euw', 51.5, -0.1], ['eue', 55.75, 37.6],
    ['me', 25.2, 55.3], ['afn', 30, 31.2], ['afs', -33.9, 18.4], ['ins', 28.6, 77.2], ['sea', 1.35, 103.8], ['jas', 35.7, 139.8], ['cas', 55, 82.9],
    ['aus', -33.9, 151.2], ['nzp', -36.85, 174.8], ['nzp', -17.5, -149.6], ['pac', 21.3, -157.9],
    // Islands and far ends
    ['euw', 39.4, -31.2], ['afs', -15.9, -5.7], ['afs', -37.1, -12.3], ['sa', -0.9, -90.9], ['nae', 60.7, -46], ['aus', -9.4, 147.2], ['cas', 64.4, -173.2], ['naw', 51.9, -176.6],
  ];
  for (const [id, lat, lon] of cities) {
    assert.equal(regionOf(lat, lon), id, `${lat} ${lon}`);
    assert.equal(regionOf(lat, lon + 360), id, 'counted once more round the world');
  }
});
