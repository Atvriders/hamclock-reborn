// Both APIs over real HTTP, with stand-ins for the feeds: /api/v2 for the
// screen, and the first version's addresses for everybody else.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import express from 'express';
import { mountApi } from '../src/api.js';
import { mountLegacy, callsignLookup, nextPass, usable } from '../src/legacy.js';

const HOUR = 3_600_000;
const T = Date.UTC(2026, 11, 22, 14, 30); // when all the pretend data was fetched
const feed = (data, more) => ({ data, at: data === null ? null : T, freshMs: 60_000, error: null, source: 'Somebody', ...more });

/** Starts an app on a free port; `ask` returns { status, headers, text, json }. */
async function serve(mount, from) {
  const app = express();
  mount(app, from);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
    async ask(path, headers = {}) {
      const res = await fetch(base + path, { headers }), text = await res.text();
      let json; try { json = JSON.parse(text); } catch { /* a picture, or nothing */ }
      return { status: res.status, headers: res.headers, text, json };
    },
  };
}

// ── /api/v2 ─────────────────────────────────────────────────────────────────

const PARTS = ['space', 'outlook', 'notices', 'ratings', 'aurora', 'contests', 'dxpeditions', 'events', 'nets', 'netsAhead'];

describe('/api/v2', () => {
  let site, from, complaints;
  before(async () => {
    from = {};
    // Look each source up when it is called, so that a test can swap one
    const names = [...PARTS, 'spots', 'forecast', 'sats', 'weather', 'reception', 'sunImage', 'status'];
    site = await serve(mountApi, Object.fromEntries(names.map((n) => [n, (...args) => from[n](...args)])));
    mock.method(console, 'error', (...args) => complaints.push(args.join(' ')));
  });
  after(async () => { mock.restoreAll(); await site.stop(); });
  beforeEach(() => {
    complaints = [];
    for (const n of PARTS) from[n] = () => feed([n]);
    from.spots = () => feed([{ id: 'x', call: 'K1ABC' }]);
    from.forecast = () => feed({ ssn: 23 });
    from.sats = () => feed([{ norad: 25544 }]);
    from.weather = async (here) => feed({ here });
    from.reception = (here) => feed({ here });
    from.sunImage = async (kind) => (kind === 'aia193' ? { buf: Buffer.from([0xff, 0xd8, 1]), type: 'image/jpeg', at: T } : null);
    from.status = () => [{ key: 'wspr', source: 'WSPR.live', at: T, fresh: true, error: null, everyMs: 600_000 }];
  });

  test('/now: the clock and all its parts', async () => {
    const start = Date.now(), r = await site.ask('/api/v2/now');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^application\/json/);
    assert.deepEqual(Object.keys(r.json), ['now', ...PARTS]);
    assert.ok(r.json.now >= start && r.json.now <= Date.now());
    for (const n of PARTS) assert.deepEqual(r.json[n], feed([n]));
  });

  test('/spots has the clock too; /forecast and /sats are just the feed', async () => {
    const spots = (await site.ask('/api/v2/spots')).json;
    assert.deepEqual(Object.keys(spots), ['now', 'spots']);
    assert.deepEqual(spots.spots, from.spots());
    assert.deepEqual((await site.ask('/api/v2/forecast')).json, from.forecast());
    assert.deepEqual((await site.ask('/api/v2/sats')).json, from.sats());
  });

  test('nothing is sent twice: 304 until something changes, whatever the clock says', async () => {
    for (const path of ['now', 'spots', 'forecast', 'sats']) {
      const url = `/api/v2/${path}`, first = await site.ask(url), tag = first.headers.get('etag');
      assert.equal(first.headers.get('cache-control'), 'no-cache', path);
      assert.ok(tag, path);
      await new Promise((r) => setTimeout(r, 3));
      // fetch marks a request with a tag as "no-cache", which must not count as "send it all again"
      const again = await site.ask(url, { 'If-None-Match': tag });
      assert.deepEqual([again.status, again.text, again.headers.get('etag')], [304, '', tag], path);
      for (const same of [tag.replace(/^W\//, ''), `"old", ${tag}`]) assert.equal((await site.ask(url, { 'If-None-Match': same })).status, 304, same);
      assert.equal((await site.ask(url, { 'If-None-Match': '"old"' })).status, 200, path);

      const name = path === 'now' ? 'nets' : path, old = from[name];
      from[name] = () => ({ ...old(), at: T + 60_000 }); // fetched again, same content: the age matters
      const changed = await site.ask(url, { 'If-None-Match': tag });
      assert.equal(changed.status, 200, path);
      assert.notEqual(changed.headers.get('etag'), tag, path);
      from[name] = () => ({ ...old(), at: T + 60_000, error: 'could not be reached' });
      assert.equal((await site.ask(url, { 'If-None-Match': changed.headers.get('etag') })).status, 200, `${path}: a new error is news`);
    }
  });

  test('the text is made once, not once per visitor', async () => {
    let made = 0;
    from.forecast = () => feed({ toJSON: () => { made += 1; return {}; } }, { at: T + 5 });
    for (let i = 0; i < 20; i++) await site.ask('/api/v2/forecast');
    assert.ok(made <= 2, `${made} times`); // twice if the minute changed meanwhile
  });

  test('/reception and /weather get the place, rounded to a tenth of a degree', async () => {
    for (const path of ['reception', 'weather']) {
      const r = await site.ask(`/api/v2/${path}?lat=39.18361&lon=-96.57167`);
      assert.deepEqual(r.json, feed({ here: { lat: 39.2, lon: -96.6 } }));
      assert.equal(r.headers.get('cache-control'), 'private, no-cache');
      assert.equal((await site.ask(`/api/v2/${path}?lat=39.21&lon=-96.6`, { 'If-None-Match': r.headers.get('etag') })).status, 304);
      assert.deepEqual((await site.ask(`/api/v2/${path}?lat=-90&lon=180`)).json.data.here, { lat: -90, lon: 180 });
      assert.deepEqual((await site.ask(`/api/v2/${path}?lat=-0.01&lon=0`)).text.match(/"here":\{.*?\}/)[0], '"here":{"lat":0,"lon":0}');
    }
  });

  test('a place that is none is refused before anything is asked', async () => {
    let asked = 0;
    from.reception = from.weather = () => { asked += 1; return feed(1); };
    const wrong = ['', '?lat=39', '?lon=1', '?lat=&lon=', '?lat=91&lon=0', '?lat=0&lon=-180.1', '?lat=abc&lon=1', '?lat=1&lat=2&lon=3',
      '?lat=Infinity&lon=0', '?lat=NaN&lon=0', '?lat=1e1&lon=0', '?lat=0x10&lon=0', '?lat[a]=1&lon=0', '?lat=null&lon=null'];
    for (const path of ['reception', 'weather']) for (const query of wrong) {
      const r = await site.ask(`/api/v2/${path}${query}`);
      assert.equal(r.status, 400, query);
      assert.deepEqual(Object.keys(r.json), ['error']);
    }
    assert.equal(asked, 0);
  });

  test('a broken module costs its own endpoint and nothing else', async () => {
    from.spots = () => { throw new TypeError("Cannot read properties of undefined (reading 'map')"); };
    from.weather = async () => { throw new Error('failed: https://example.org/?latitude=39.2&longitude=-96.6'); };
    from.sunImage = () => Promise.reject(new Error('no'));
    from.status = () => undefined.x;
    for (const path of ['spots', 'weather?lat=39.2&lon=-96.6', 'sun/aia193', 'status']) {
      const r = await site.ask(`/api/v2/${path}`);
      assert.equal(r.status, 500, path);
      assert.deepEqual(r.json, { error: 'Something went wrong on our side. Please try again in a minute.' }, path);
      assert.equal(r.headers.get('cache-control'), 'no-store', path);
    }
    for (const path of ['now', 'forecast', 'sats', 'reception?lat=1&lon=1']) assert.equal((await site.ask(`/api/v2/${path}`)).status, 200, path);
    assert.ok(complaints.some((c) => c.includes('/api/v2/spots') && c.includes('api.test.js')), 'the log says what and where');
    assert.ok(complaints.every((c) => !/39\.2|96\.6/.test(c)), 'but never where the visitor is');

    from.spots = () => feed([]);
    assert.equal((await site.ask('/api/v2/spots')).status, 200, 'and it recovers');
  });

  test('a broken part of /now keeps its last data, says so, and leaves its neighbours alone', async () => {
    await site.ask('/api/v2/now');
    from.nets = () => { throw new Error('bug'); };
    const r = await site.ask('/api/v2/now');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.nets, feed(['nets'], { error: 'this part of the server has a problem' }));
    assert.deepEqual(r.json.space, feed(['space']));
  });

  test('sun pictures', async () => {
    const r = await site.ask('/api/v2/sun/aia193');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.equal(r.headers.get('cache-control'), 'public, max-age=600');
    assert.equal(r.headers.get('content-length'), '3');
    for (const kind of ['nope', '..%2f..%2fetc', '__proto__']) assert.equal((await site.ask(`/api/v2/sun/${kind}`)).status, 404, kind);
  });

  test('/country: what a callsign belongs to, and nothing for what is none', async () => {
    const of = async (query) => { const r = await site.ask(`/api/v2/country${query}`); assert.equal(r.status, 200, query); return r.json; };
    const none = { entity: null, dxcc: null };
    assert.deepEqual(await of('?call=w1aw%2Fp'), { entity: 'United States', dxcc: 291 });
    assert.equal((await of('?call=DL1ABC')).dxcc, 230);
    // Nothing given, given twice, no callsign, on a ship, far too long
    for (const q of ['', '?call=', '?call=W1AW&call=DL1ABC', '?call=HELLO', '?call=DL1ABC%2FMM', `?call=${'W1AW'.repeat(500)}`, '?call=%3Cb%3E']) assert.deepEqual(await of(q), none, q.slice(0, 40));
    // One operator's answer: nobody in between may keep it
    assert.match((await site.ask('/api/v2/country?call=W1AW')).headers.get('cache-control'), /^private/);
    assert.deepEqual(complaints, []);
  });

  test('/status, and addresses that do not exist', async () => {
    assert.deepEqual((await site.ask('/api/v2/status')).json, from.status());
    const r = await site.ask('/api/v2/nothing');
    assert.equal(r.status, 404);
    assert.ok(r.json.error);
  });
});

// ── The first version's addresses ───────────────────────────────────────────

const ISS = {
  name: 'ISS', norad: 25544, label: 'ISS', kind: 'fm', up: null, down: null, how: '', heard24h: 3,
  line1: '1 25544U 98067A   26356.22095566  .00004199  00000-0  81655-4 0  9999',
  line2: '2 25544  51.6325  89.4313 0006828 155.0755 205.0565 15.49947863600908',
};
const calls = JSON.parse(readFileSync(new URL('./fixtures/api-callsigns.json', import.meta.url), 'utf8'));
const USA = { entity: 'United States', dxcc: 291, lat: 37.6, lon: -91.9 };

/** The same MUF everywhere and at all times, packed like the forecast feed does it. */
function flatForecast(mhz, now) {
  const step = Math.round((Math.log(mhz / 2) / Math.log(30)) * 90), hours = [0, 24].map((h) => now + h * HOUR);
  const char = String.fromCharCode(35 + step + (step > 56 ? 1 : 0));
  return { muf: { hours, lat0: -90, lon0: -180, dLat: 2, dLon: 2, rows: 91, cols: 180, lo: 2, hi: 60, cells: char.repeat(2 * 91 * 180) }, ssn: 20 };
}

const space = {
  kp: { value: 3.33, at: T }, sfi: { value: 152, at: T }, ssn: { value: 98, at: T }, ap: { value: 11, at: T },
  wind: { speed: 431.6, bz: -2.1, bt: 5, at: T - 60_000 }, xray: { flux: 2.3e-6, cls: 'C2.3', at: T },
};
const ratings = { day: { '80m': 'Poor', '20m': 'Good' }, night: { '80m': 'Good' }, noise: 'S2-S3', vhf: [] };
const spot = (more) => ({
  id: 'OY9JD-80m-digital-dx', kind: 'dx', call: 'OY9JD', khz: 3573, band: '80m', mode: 'FT8', modeGuessed: false, t: T, entity: 'Faroe Islands', dxcc: 222, rank: 180,
  region: 'euw', lat: 62, lon: -7, exact: false, by: 'XE2X', byLat: null, byLon: null, spotters: 1, ref: null, refName: null, comment: 'FT8 -13 TNX', ...more,
});
const spots = [
  spot(),
  spot({ id: 'K1ABC-20m-voice-pota', kind: 'pota', call: 'K1ABC', khz: 14244.5, band: '20m', mode: 'SSB', ref: 'US-1234', refName: 'Some Park', by: 'N1XX', comment: '' }),
  spot({ id: 'K2ABC-40m-cw-pota', kind: 'pota', call: 'K2ABC', khz: 7032, band: '40m', mode: 'CW', modeGuessed: true, ref: 'US-1', by: null }),
  spot({ id: 'W6BFT-2m-voice-sota', kind: 'sota', call: 'W6BFT', khz: 146550, band: '2m', mode: 'FM', ref: 'W6/CT-150', refName: '4202' }),
  spot({ id: 'W6BFT-20m-cw-sota', kind: 'sota', call: 'W6BFT/P', khz: 14062.3, band: '20m', mode: 'CW', ref: 'W6/CT-150', comment: '' }),
  spot({ id: 'W1X-432MHz-any-dx', call: 'W1X', khz: 432100, band: null, mode: null, by: null, comment: '' }),
];
const aurora = { at: T + 80 * 60_000, lat0: -90, lon0: -180, dLat: 90, dLon: 90, rows: 3, cols: 4, pct: Buffer.from([0, 0, 0, 0, 0, 7, 0, 0, 55, 0, 0, 1]).toString('base64') };

describe('the old addresses, with data', () => {
  let site;
  const path = { band: '20m', lat: 52.5, lon: 5, region: 'euw', km: 7183, reports: 9, pairs: 5, snr: 7, dir: 'both' };
  before(async () => {
    mock.timers.enable({ apis: ['Date'], now: T });
    site = await serve(mountLegacy, {
      space: () => feed(space), ratings: () => feed(ratings), spots: () => feed(spots), sats: () => feed([ISS]), aurora: () => feed(aurora),
      forecast: () => feed(flatForecast(26, T)),
      reception: () => feed({ paths: [{ ...path, pairs: 1, snr: 30 }, path, { ...path, band: '40m', snr: 1 }, { ...path, lat: 0, pairs: 9 }] }),
      sunImage: async (kind) => (/^(0193|0304|0171|HMIB)$/.test(kind) ? { buf: Buffer.from(kind), type: 'image/jpeg', at: T } : null),
      lookupCall: () => USA,
      getJson: async (url) => (url.startsWith('https://callook.info/W1AW/') ? calls.callook : calls.hamdbUnknown),
    });
  });
  after(async () => { mock.timers.reset(); await site.stop(); });
  const get = async (url) => { const r = await site.ask(url); assert.equal(r.status, 200, url); return r.json; };
  const at = '2026-12-22T14:30:00.000Z';

  test('/api/solar', async () => {
    assert.deepEqual(await get('/api/solar'), {
      kp: 3.33, sfi: 152, ssn: 98, aIndex: 11, solarWind: { speed: 431.6, timestamp: '2026-12-22T14:29:00.000Z' },
      xray: { flux: 2.3e-6, classification: 'C2.3' }, timestamp: at,
    });
  });

  test('/api/bands', async () => {
    const r = await get('/api/bands');
    assert.deepEqual(r.bands.day, { '80m': 'Poor', '40m': 'Unknown', '30m': 'Unknown', '20m': 'Good', '17m': 'Unknown', '15m': 'Unknown', '12m': 'Unknown', '10m': 'Unknown' });
    assert.equal(r.bands.night['80m'], 'Good');
    delete r.bands;
    assert.deepEqual(r, { signalNoise: 'S2-S3', aIndex: 11, kIndex: 3, solarFlux: 152, sunspots: 98, geomagField: 'UNSETTLD', timestamp: at });
  });

  test('/api/dxspots, /api/pota/spots, /api/sota/spots', async () => {
    assert.deepEqual(await get('/api/dxspots'), [
      { id: 'XE2X-OY9JD-3573', spotter: 'XE2X', dx: 'OY9JD', frequency: 3573, band: '80M', mode: 'FT8', comment: 'FT8 -13 TNX', time: at },
      { id: '-W1X-432100', spotter: '', dx: 'W1X', frequency: 432100, band: '', mode: '', comment: '', time: at },
    ]);
    assert.deepEqual(await get('/api/pota/spots'), [
      { reference: 'US-1234', parkName: 'Some Park', activator: 'K1ABC', spotter: 'N1XX', frequency: '14244.5', mode: 'SSB', spotTime: '2026-12-22T14:30:00', comments: null },
      { reference: 'US-1', parkName: '', activator: 'K2ABC', spotter: null, frequency: '7032', mode: '', spotTime: '2026-12-22T14:30:00', comments: 'FT8 -13 TNX' },
    ]);
    const sota = await get('/api/sota/spots'), ids = sota.map((s) => s.id);
    assert.ok(ids.every((id) => Number.isInteger(id) && id > 0 && id < 2 ** 31) && ids[0] !== ids[1], `numbers that tell them apart: ${ids}`);
    assert.deepEqual((await get('/api/sota/spots')).map((s) => s.id), ids, 'and stay');
    for (const s of sota) delete s.id;
    assert.deepEqual(sota, [
      { callsign: 'W6BFT', summitCode: 'W6/CT-150', summitName: '4202', associationCode: 'W6', frequency: '146.55', mode: 'FM', timeStamp: at, comments: 'FT8 -13 TNX' },
      { callsign: 'W6BFT/P', summitCode: 'W6/CT-150', summitName: '', associationCode: 'W6', frequency: '14.0623', mode: 'CW', timeStamp: at, comments: null },
    ]);
  });

  test('/api/satellites and /api/satellites/tles', async () => {
    // Where the first version's own code puts it at this moment
    assert.deepEqual(await get('/api/satellites'), { satellites: [{ name: 'ISS', lat: -15.879, lng: 125.93, alt: 425.6, velocity: 7.65 }], count: 1, timestamp: at });
    assert.deepEqual(await get('/api/satellites/tles'), { tles: [{ name: 'ISS', line1: ISS.line1, line2: ISS.line2 }], count: 1, timestamp: at });
  });

  test('/api/iss-pass', async () => {
    // The answer the first version's own code gives for this place and time
    assert.deepEqual(nextPass(ISS, { lat: 39, lng: -97 }, Date.UTC(2026, 11, 22, 12)), {
      aosTime: '2026-12-22T13:25:00.000Z', losTime: '2026-12-22T13:34:30.000Z', maxElevation: 13, duration: 570, aosAzimuth: 318, losAzimuth: 77, countdown: '1h 25m',
    });
    assert.equal(nextPass(ISS, { lat: 85, lng: 0 }, T), null, 'never rises near the pole');
    const r = await get('/api/iss-pass?lat=85&lng=0');
    assert.deepEqual(r, { name: 'ISS', nextPass: null });
    assert.equal((await site.ask('/api/iss-pass?lat=39')).status, 400);
    assert.deepEqual((await site.ask('/api/iss-pass?lat=x&lng=1')).json, { error: 'Missing or invalid lat/lng parameters' });
  });

  test('/api/maps/* and /api/solar/image', async () => {
    for (const map of ['muf', 'drap', 'foF2']) {
      const r = await get(`/api/maps/${map}`);
      assert.deepEqual(Object.keys(r), ['imageUrl', 'timestamp']);
      assert.match(r.imageUrl, /^https:\/\/.+\.(svg|png)$/);
    }
    const r = await get('/api/maps/aurora');
    assert.match(r.imageUrl, /^https:\/\/.+\.jpg$/);
    assert.deepEqual([r.data, r.timestamp], [[[270, 0, 7], [180, 90, 55], [90, 90, 1]], at], '[lon 0-359, lat, percent], and when it was fetched, not what it is for');
    const sun = await get('/api/solar/image');
    assert.deepEqual(sun.images.map((i) => i.type), ['AIA193', 'AIA304', 'AIA171', 'HMI_MAG', 'HMI_INT']);
    assert.ok(sun.images.every((i) => /^https:\/\/sdo\.gsfc\.nasa\.gov\/.+\.jpg$/.test(i.url)));
  });

  test('/api/solar/proxy/:type', async () => {
    const r = await site.ask('/api/solar/proxy/aia304');
    assert.deepEqual([r.status, r.text, r.headers.get('content-type'), r.headers.get('cache-control')], [200, '0304', 'image/jpeg', 'public, max-age=600']);
    for (const [type, kind] of [['aia193', '0193'], ['aia171', '0171'], ['hmi-mag', 'HMIB']]) assert.equal((await site.ask(`/api/solar/proxy/${type}`)).text, kind);
    const missing = await site.ask('/api/solar/proxy/hmi-int');
    assert.deepEqual([missing.status, missing.json], [502, { error: 'Failed to fetch solar image' }], 'known, but NASA is down');
    for (const type of ['nope', '0193', 'constructor']) assert.equal((await site.ask(`/api/solar/proxy/${type}`)).status, 404, type);
  });

  test('/api/callsign/:call', async () => {
    assert.deepEqual(await get('/api/callsign/w1aw'), {
      callsign: 'W1AW', grid: 'FN31pr', lat: 41.714707, lng: -72.728411, name: 'ARRL HQ OPERATORS CLUB', country: 'United States', source: 'callook',
    });
    for (const bad of ['AB', 'A'.repeat(13), 'W1AW;x', 'W1-AW', '%00%00%00']) {
      const r = await site.ask(`/api/callsign/${bad}`);
      assert.deepEqual([r.status, r.json], [400, { error: 'Invalid callsign' }], bad);
    }
  });

  test('/api/propagation', async () => {
    const r = await get('/api/propagation?fromLat=40&fromLng=-95&toLat=51&toLng=2&band=20m');
    assert.deepEqual([r.from, r.to], [{ lat: 40, lng: -95, grid: 'EN20' }, { lat: 51, lng: 2, grid: 'JO11' }]);
    assert.deepEqual([r.distance, r.bearing, r.band], [7099, 44, '20m']);
    assert.deepEqual(Object.keys(r.allBands), ['80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m']);
    assert.equal(r.prediction.snr, 7, 'measured, from the square with the most pairs near the far end');
    assert.match(r.prediction.bestTime, /^\d\d:00-\d\d:00 UTC$/);
    assert.match(r.basis, /KC2G/);
    // A MUF of 26 MHz all over the world: 20 m works, 10 m is just above it, whatever the hour
    assert.deepEqual([r.prediction.condition, r.allBands['20m'], r.allBands['10m']], ['Good', { reliability: 70, condition: 'Good' }, { reliability: 45, condition: 'Fair' }]);
    const six = await get('/api/propagation?fromLat=40&fromLng=-95&toLat=51&toLng=2&band=6m');
    assert.deepEqual(six.prediction, { reliability: null, condition: 'Unknown', snr: null, bestTime: null }, 'this forecast knows nothing about 6 m');
    assert.equal((await get('/api/propagation?fromLat=40&fromLng=-95&toLat=51&toLng=2&band=3cm')).band, '20m');
    assert.equal((await site.ask('/api/propagation?fromLat=40&fromLng=-95&toLat=51')).status, 400);
  });

  test('/api/status and /api/health', async () => {
    const s = await get('/api/status');
    assert.deepEqual(Object.keys(s).sort(), ['bands', 'dxspots', 'mapAurora', 'mapDrap', 'mapFoF2', 'mapMuf', 'potaSpots', 'satTles', 'satellites', 'solar', 'solarImage', 'sotaSpots']);
    assert.deepEqual([s.solar, s.potaSpots], [{ loaded: true, lastFetch: at, age: 0 }, { loaded: true, lastFetch: at, age: 0 }]);
    const h = await get('/api/health');
    assert.deepEqual([h.status, typeof h.uptime], ['ok', 'number']);
    assert.deepEqual(h.cacheStatus, Object.fromEntries(['solar', 'bands', 'dxspots', 'satellites', 'mapMuf', 'mapDrap', 'mapAurora', 'solarImage', 'mapFoF2'].map((k) => [k, 'populated'])));
  });
});

describe('the old addresses, before anything has arrived', () => {
  let site;
  before(async () => {
    const none = () => feed(null);
    site = await serve(mountLegacy, {
      space: none, ratings: none, spots: none, sats: none, aurora: none, forecast: none, reception: none,
      sunImage: async () => null, lookupCall: () => null, getJson: async () => { throw new Error('offline'); },
    });
    mock.method(console, 'warn', () => {});
  });
  after(async () => { mock.restoreAll(); await site.stop(); });

  test('they answer as they always did while loading', async () => {
    const get = async (url) => { const r = await site.ask(url); assert.equal(r.status, 200, url); return r.json; };
    assert.deepEqual(await get('/api/solar'), { status: 'loading' });
    assert.deepEqual(await get('/api/bands'), { status: 'loading' });
    for (const url of ['/api/dxspots', '/api/pota/spots', '/api/sota/spots']) assert.deepEqual(await get(url), []);
    assert.deepEqual(await get('/api/satellites'), { satellites: [], count: 0, status: 'loading' });
    assert.deepEqual(await get('/api/satellites/tles'), { tles: [], count: 0, status: 'loading' });
    assert.deepEqual(await get('/api/iss-pass?lat=1&lng=1'), { name: 'ISS', nextPass: null });
    assert.deepEqual((await get('/api/maps/aurora')).data, []);
    assert.deepEqual(await get('/api/callsign/XX0XX'), { callsign: 'XX0XX', grid: null, lat: null, lng: null, name: null, country: null, source: null });
    const p = await get('/api/propagation?fromLat=40&fromLng=-95&toLat=51&toLng=2');
    assert.deepEqual([p.prediction, p.muf], [{ reliability: null, condition: 'Unknown', snr: null, bestTime: null }, null]);
    assert.deepEqual((await get('/api/status')).solar, { loaded: false });
    assert.equal((await get('/api/health')).cacheStatus.solar, 'empty');
  });
});

describe('callsign lookup', () => {
  const GERMANY = { entity: 'Germany', lat: 51, lon: 10 };
  let now, asked, warnings;
  beforeEach(() => { now = T; asked = []; warnings = []; mock.method(console, 'warn', (...a) => warnings.push(a.join(' '))); });
  after(() => mock.restoreAll());
  /** `answers`: what each database says, or an Error to throw. */
  const lookup = (answers, more) => callsignLookup({
    getJson: async (url) => {
      asked.push(url);
      const a = url.includes('callook') ? answers.callook : answers.hamdb;
      if (a instanceof Error) throw a;
      return a;
    },
    lookupCall: (call) => (/^(DL|DA0)/.test(call) ? GERMANY : /^W/.test(call) ? USA : null), clock: () => now, ...more,
  });
  const unknown = { callook: calls.callookUnknown, hamdb: calls.hamdbUnknown };

  test('second database, then the country, then nothing', async () => {
    assert.deepEqual(await lookup({ ...unknown, hamdb: calls.hamdb })('W1AW'), {
      callsign: 'W1AW', grid: 'FN31pr', lat: 41.7146626, lng: -72.7284655, name: 'ARRL HQ OPERATORS CLUB', country: 'United States', source: 'hamdb',
    });
    assert.deepEqual(await lookup(unknown)('DL1ZZZ'), { callsign: 'DL1ZZZ', grid: null, lat: 51, lng: 10, name: null, country: 'Germany', source: 'prefix' });
    assert.deepEqual(await lookup(unknown)('1A2BC'), { callsign: '1A2BC', grid: null, lat: null, lng: null, name: null, country: null, source: null });
  });

  test('only American calls go to the American database, and nobody learns who we are', async () => {
    const find = lookup(unknown);
    for (const call of ['DL1ZZZ', 'W9ZZZ', 'AP2ZZZ']) await find(call);
    assert.deepEqual(asked, [
      'https://api.hamdb.org/DL1ZZZ/json/ham-dashboard',
      'https://callook.info/W9ZZZ/json', 'https://api.hamdb.org/W9ZZZ/json/ham-dashboard',
      'https://api.hamdb.org/AP2ZZZ/json/ham-dashboard',
    ]);
  });

  test('portable: at home for /P, but not when the call says otherwise', async () => {
    const find = lookup({ callook: calls.callook, hamdb: calls.hamdb });
    const portable = await find('W1AW/P');
    assert.deepEqual([portable.callsign, portable.grid], ['W1AW/P', 'FN31pr']);
    assert.deepEqual(asked, ['https://callook.info/W1AW/json']);
    assert.deepEqual([(await find('DL/W1AW')).source, (await find('W1AW/6')).source], ['prefix', 'prefix']);
    assert.equal(asked.length, 1);
  });

  test('answers are kept for a day, and shared by those who ask at the same time', async () => {
    const find = lookup({ callook: calls.callook });
    const [a, b] = await Promise.all([find('W1AW'), find('W1AW')]);
    assert.equal(a, b);
    now += 23 * HOUR; await find('W1AW');
    assert.equal(asked.length, 1);
    now += 2 * HOUR; await find('W1AW');
    assert.equal(asked.length, 2);
  });

  test('if a database is down the country will do for ten minutes, and the log does not say who asked', async () => {
    const answers = { callook: new Error('HTTP 502'), hamdb: new TypeError('fetch failed') }, find = lookup(answers);
    assert.equal((await find('W1AW')).source, 'prefix');
    assert.equal(warnings.length, 2);
    assert.ok(warnings.every((w) => !w.includes('W1AW')), warnings[0]);
    now += 9 * 60_000; await find('W1AW');
    assert.equal(asked.length, 2);
    answers.callook = calls.callook;
    now += 2 * 60_000;
    assert.equal((await find('W1AW')).source, 'callook');
    answers.callook = { status: 'UPDATING' };
    assert.equal((await find('W2AW')).source, 'prefix', 'closed for its nightly update');
  });

  test('there is a ceiling per hour', async () => {
    const find = lookup(unknown, { perHour: 5 });
    for (const call of ['DA0AA', 'DA0AB', 'DA0AC', 'DA0AD', 'DA0AE', 'DA0AF', 'DA0AG']) assert.equal((await find(call)).source, 'prefix');
    assert.equal(asked.length, 5);
    now += 5 * 60_000; await find('DA0AF');
    assert.equal(asked.length, 5, 'and those who were not looked up wait ten minutes');
    now += HOUR; await find('DA0AF');
    assert.equal(asked.length, 6);
  });

  test('the memory is bounded', async () => {
    const find = lookup(unknown, { maxKept: 3, perHour: 1000 });
    for (const call of ['DA0AA', 'DA0AB', 'DA0AC', 'DA0AD', 'DA0AA']) await find(call);
    assert.equal(asked.length, 5);
  });
});

describe('the short path forecast', () => {
  const grid = flatForecast(21, T), at = (lat, lon) => ({ lat, lon });
  test('a hop of 3000 km has the MUF of the map, a short one much less', () => {
    const hop = (km) => usable(grid, at(0, 0), at(0, km / 111.195), T);
    assert.ok(Math.abs(hop(3000).muf / 20.9 - 1) < 0.02, `${hop(3000).muf}`);
    assert.ok(Math.abs(hop(100).muf / 7.1 - 1) < 0.05, `${hop(100).muf}`);
    assert.ok(hop(1000).muf < hop(2000).muf && hop(2000).muf < hop(3000).muf);
  });
  test('daylight raises the lowest usable frequency', () => {
    const noon = Date.UTC(2026, 11, 22, 12), a = at(10, -10), b = at(10, 10);
    const day = usable(grid, a, b, noon).luf, night = usable(grid, a, b, noon + 12 * HOUR).luf;
    assert.ok(day > 4 && day < 8, `${day}`);
    assert.ok(night < 1, `${night}`);
  });
  test('works over the poles and across the date line', () => {
    for (const [a, b] of [[at(80, 0), at(80, 180)], [at(-17, 178), at(21, -158)], [at(90, 0), at(-90, 0)], [at(0, 0), at(0, 0)]]) {
      const r = usable(grid, a, b, T);
      assert.ok(r.muf > 5 && r.muf < 25 && r.luf < r.muf, JSON.stringify([a, b, r]));
    }
  });
});
