// The first version's API. The screen has moved to /api/v2, but these addresses
// are in the README and in other people's scripts, so they stay, with the same
// fields and types. They are now filled from the shared feeds.
import { createHash } from 'node:crypto';
import * as satellite from 'satellite.js';
import { feed, getJson, plainError } from './feeds/core.js';
import './feeds/forecast.js';
import { space, ratings, aurora, sunImage } from './feeds/space.js';
import { lookupCall } from './feeds/dxcc.js';
import { spots } from './feeds/spots.js';
import { sats } from './feeds/sats.js';
import { reception } from './feeds/reception.js';
import { BANDS, distanceKm } from './shared/regions.js';
import { degrees, guarded } from './api.js';

const SOURCES = { space, ratings, aurora, sunImage, lookupCall, spots, sats, reception, getJson, forecast: () => feed('forecast') };

const HOUR = 3_600_000, D2R = Math.PI / 180;
const LOADING = { status: 'loading' };
const iso = (t) => new Date(t).toISOString();
const whole = (reading) => (reading ? Math.round(reading.value) : null);

// ── Space weather and bands ─────────────────────────────────────────────────

function solar({ data: s, at }) {
  if (!s) return LOADING;
  return {
    kp: s.kp?.value ?? null,
    sfi: s.sfi?.value ?? null,
    ssn: s.ssn?.value ?? null,
    aIndex: s.ap?.value ?? null,
    solarWind: s.wind?.speed == null ? null : { speed: s.wind.speed, timestamp: s.wind.at == null ? null : iso(s.wind.at) },
    xray: s.xray ? { flux: s.xray.flux, classification: s.xray.cls } : null,
    timestamp: iso(at),
  };
}

const RATED = ['80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'];
// HamQSL's own words for K 0 to 9
const FIELD = ['INACTIVE', 'VR QUIET', 'QUIET', 'UNSETTLD', 'ACTIVE', 'MIN STRM', 'MAJ STRM', 'SEV STRM', 'SEV STRM', 'EXT STRM'];

function bands({ data: r, at }, { data: s }) {
  if (!r) return LOADING;
  const side = (rated) => Object.fromEntries(RATED.map((b) => [b, rated?.[b] ?? 'Unknown']));
  return {
    bands: { day: side(r.day), night: side(r.night) },
    signalNoise: r.noise,
    aIndex: whole(s?.ap), kIndex: whole(s?.kp), solarFlux: whole(s?.sfi), sunspots: whole(s?.ssn),
    geomagField: s?.kp ? FIELD[Math.min(9, whole(s.kp))] ?? null : null,
    timestamp: iso(at),
  };
}

// ── Spots ───────────────────────────────────────────────────────────────────

const newest = (list, kind, most) => (list ?? []).filter((s) => s.kind === kind).slice(0, most);

// Bands in capitals, as HamQTH wrote them here
const dxSpot = (s) => ({
  id: `${s.by ?? ''}-${s.call}-${s.khz}`, spotter: s.by ?? '', dx: s.call, frequency: s.khz,
  band: (s.band ?? '').toUpperCase(), mode: s.mode ?? '', comment: s.comment, time: iso(s.t),
});
// Both programmes give the mode as reported, so a guess stays out
const reported = (s) => (s.modeGuessed ? '' : s.mode ?? '');
const potaSpot = (s) => ({
  reference: s.ref ?? '', parkName: s.refName ?? '', activator: s.call, spotter: s.by,
  frequency: String(s.khz), mode: reported(s), spotTime: iso(s.t).slice(0, 19), comments: s.comment || null,
});
// SOTA numbered its spots, a new number for each report; this does the same without them
const numberOf = (s) => createHash('sha1').update(`${s.id} ${s.t}`).digest().readUInt32BE() >>> 1;
const sotaSpot = (s) => ({
  id: numberOf(s), callsign: s.call, summitCode: s.ref ?? '', summitName: s.refName ?? '',
  associationCode: s.ref?.includes('/') ? s.ref.split('/')[0] : '',
  frequency: String(Math.round(s.khz * 10) / 10_000), mode: reported(s), timeStamp: iso(s.t), comments: s.comment || null,
});

// ── Satellites ──────────────────────────────────────────────────────────────

const rounded = (x, step) => Math.round(x * step) / step;

function whereIs(sat, t) {
  try {
    const { position, velocity: v } = satellite.propagate(satellite.twoline2satrec(sat.line1, sat.line2), t);
    const at = satellite.eciToGeodetic(position, satellite.gstime(t));
    if (!Number.isFinite(at.height)) return null;
    return {
      name: sat.name, lat: rounded(satellite.degreesLat(at.latitude), 1000), lng: rounded(satellite.degreesLong(at.longitude), 1000),
      alt: rounded(at.height, 10), velocity: v ? rounded(Math.hypot(v.x, v.y, v.z), 100) : null,
    };
  } catch { return null; } // decayed, or a damaged element set
}

/** The pass going on now or the next one within 24 hours, in steps of 30 seconds. */
export function nextPass(sat, { lat, lng }, now) {
  const rec = satellite.twoline2satrec(sat.line1, sat.line2);
  const here = { latitude: lat * D2R, longitude: lng * D2R, height: 0 };
  let start = null, highest = 0;
  for (let ms = now; ms <= now + 24 * HOUR; ms += 30_000) {
    const t = new Date(ms), { position } = satellite.propagate(rec, t);
    if (!position) return null;
    const look = satellite.ecfToLookAngles(here, satellite.eciToEcf(position, satellite.gstime(t)));
    const el = look.elevation / D2R, az = Math.round(look.azimuth / D2R + 360) % 360;
    if (el > 0) { start ??= { ms, az }; highest = Math.max(highest, el); }
    else if (start) {
      const minutes = Math.floor((start.ms - now) / 60_000), hours = Math.floor(minutes / 60);
      return {
        aosTime: iso(start.ms), losTime: iso(ms), maxElevation: Math.round(highest), duration: Math.round((ms - start.ms) / 1000),
        aosAzimuth: start.az, losAzimuth: az,
        countdown: start.ms === now ? 'NOW' : hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`,
      };
    }
  }
  return null;
}

// ── Pictures and maps ───────────────────────────────────────────────────────

const NOAA = 'https://services.swpc.noaa.gov/images';
const SDO = 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_';
const SUN = { AIA193: '0193', AIA304: '0304', AIA171: '0171', HMI_MAG: 'HMIBC', HMI_INT: 'HMIIC' };
// What sunImage calls the pictures we pass on ourselves; it has the magnetogram in grey only
const PASSED_ON = { aia193: '0193', aia304: '0304', aia171: '0171', 'hmi-mag': 'HMIB', 'hmi-int': 'HMIIC' };

/** The aurora grid as NOAA lists it: [longitude 0-359, latitude, percent], only where there is a chance. */
function auroraPoints(a) {
  const pct = Buffer.from(a.pct, 'base64'), out = [];
  for (let i = 0; i < pct.length; i++) {
    if (pct[i]) out.push([(a.lon0 + (i % a.cols) * a.dLon + 360) % 360, a.lat0 + Math.floor(i / a.cols) * a.dLat, pct[i]]);
  }
  return out;
}

// ── Callsigns ───────────────────────────────────────────────────────────────

const DAY = 24 * HOUR;
const text = (s) => (typeof s === 'string' && s.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120)) || null;
const spot = (lat, lng) => (Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null);
const locator = (s) => (/^[A-R]{2}\d\d([A-X]{2})?$/i.test(s ?? '') ? s : null);

/**
 * Where a station lives: the American licence database, then HamDB, then the
 * middle of the country its prefix belongs to. Both databases are free and run
 * by individuals, so answers are kept for a day (ten minutes if a database was
 * down) and there is a ceiling on what we ask them per hour.
 */
export function callsignLookup({ getJson: get, lookupCall: country, perHour = 240, maxKept = 5_000, clock = Date.now }) {
  const kept = new Map(); // call -> { until, answer }
  let asked = [];

  async function callook(call) {
    const d = await get(`https://callook.info/${call}/json`, { timeout: 8_000 });
    if (d?.status === 'UPDATING') throw new Error('is updating its data');
    const at = d?.status === 'VALID' && spot(parseFloat(d.location?.latitude), parseFloat(d.location?.longitude));
    return at ? { ...at, grid: locator(d.location.gridsquare), name: text(d.name), source: 'callook' } : null;
  }
  // The last part of the address is the name of the program that asks
  async function hamdb(call) {
    const c = (await get(`https://api.hamdb.org/${call}/json/hamhq`, { timeout: 8_000 }))?.hamdb?.callsign;
    const at = locator(c?.grid) && spot(parseFloat(c.lat), parseFloat(c.lon));
    return at ? { ...at, grid: c.grid, name: text([c.fname, c.name].filter(Boolean).join(' ')), country: text(c.country), source: 'hamdb' } : null;
  }

  async function find(call, entry) {
    // "/P" and the like are still at home as far as anyone knows. "DL/W1AW" and
    // "W1AW/6" are not, so their licence address would be the wrong place.
    const home = call.replace(/\/(P|M|A|QRP)$/, ''), from = country(call);
    let found = null;
    if (!home.includes('/')) {
      for (const [name, ask] of [['callook.info', callook], ['HamDB', hamdb]]) {
        if (name === 'callook.info' && !/^(A[A-L]|[KNW])/.test(home)) continue; // American calls only
        const now = clock();
        asked = asked.filter((t) => t > now - HOUR);
        if (asked.length >= perHour) { entry.until = now + 10 * 60_000; break; }
        asked.push(now);
        try { found = await ask(home); } catch (err) {
          entry.until = clock() + 10 * 60_000;
          console.warn(`[callsign] ${name}: ${plainError(err)}`); // whose call it was is nobody's business
        }
        if (found) { entry.until = clock() + DAY; break; }
      }
    }
    found ??= from ? { lat: from.lat, lng: from.lon, source: 'prefix' } : {};
    return {
      callsign: call, grid: found.grid ?? null, lat: found.lat ?? null, lng: found.lng ?? null,
      name: found.name ?? null, country: from?.entity ?? found.country ?? null, source: found.source ?? null,
    };
  }

  return (call) => {
    const old = kept.get(call);
    if (old && old.until > clock()) return old.answer;
    kept.delete(call);
    if (kept.size >= maxKept) kept.delete(kept.keys().next().value);
    const entry = { until: clock() + DAY };
    entry.answer = find(call, entry);
    entry.answer.catch(() => kept.delete(call));
    kept.set(call, entry);
    return entry.answer;
  };
}

// ── A forecast for one path ─────────────────────────────────────────────────
// The short form of src/lib/prop.ts, which holds the full calculation and where
// the limits come from. On 4,000 random paths it put 97 % of the bands in the
// same class, and took open for closed or the reverse once in 5,000.

/** 3000 km MUF from the packed forecast grid, smooth in space and time. */
function mufAt(g, lat, lon, t) {
  const value = (h, y, x) => {
    const c = g.cells.charCodeAt((h * g.rows + y) * g.cols + ((x % g.cols) + g.cols) % g.cols);
    return g.lo * (g.hi / g.lo) ** ((c - (c > 92 ? 36 : 35)) / 90);
  };
  const y = Math.min((lat - g.lat0) / g.dLat, g.rows - 1.001), x = (lon - g.lon0) / g.dLon;
  const y0 = Math.floor(y), x0 = Math.floor(x);
  const row = (h, r) => value(h, r, x0) * (x0 + 1 - x) + value(h, r, x0 + 1) * (x - x0);
  const layer = (h) => row(h, y0) * (y0 + 1 - y) + row(h, y0 + 1) * (y - y0);
  const h = g.hours.findLastIndex((start) => start <= t), next = g.hours[h + 1];
  if (h < 0 || !next) return layer(Math.max(0, h));
  const w = (t - g.hours[h]) / (next - g.hours[h]);
  return layer(h) * (1 - w) + layer(h + 1) * w;
}

/** Sine of the sun's height as a function of place, for one moment. */
function sunlight(t) {
  const d = t / DAY - 10957.5, g = (357.529 + 0.98560028 * d) * D2R, tilt = 23.436 * D2R;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(l)), ra = Math.atan2(Math.cos(tilt) * Math.sin(l), Math.cos(l));
  const turn = (280.46061837 + 360.98564736629 * d) * D2R;
  return (lat, lon) => Math.sin(lat * D2R) * Math.sin(dec) + Math.cos(lat * D2R) * Math.cos(dec) * Math.cos(turn + lon * D2R - ra);
}

function heading(a, b) {
  const p = a.lat * D2R, q = b.lat * D2R, l = (b.lon - a.lon) * D2R;
  return Math.atan2(Math.sin(l) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l));
}

/** Highest and lowest usable frequency between two places, MHz. */
export function usable({ muf, ssn }, a, b, t) {
  const R = 6371, km = Math.max(50, distanceKm(a.lat, a.lon, b.lat, b.lon)), n = Math.ceil(km / 3200), hop = km / n;
  const p = a.lat * D2R, course = heading(a, b), half = hop / R / 2;
  const at = (d) => {
    const lat = Math.asin(Math.sin(p) * Math.cos(d / R) + Math.cos(p) * Math.sin(d / R) * Math.cos(course));
    return [lat / D2R, a.lon + Math.atan2(Math.sin(course) * Math.sin(d / R) * Math.cos(p), Math.cos(d / R) - Math.sin(p) * Math.sin(lat)) / D2R];
  };
  // A shorter hop meets the layer more steeply: ITU-R P.533's curve for a typical layer height
  const z = 1 - hop / 2000, reach = 0.74 + z * (-0.591 + z * (-0.424 + z * (-0.09 + z * (0.088 + z * (0.181 + z * 0.096)))));
  const top = Math.min(mufAt(muf, ...at(hop / 2), t), mufAt(muf, ...at(km - hop / 2), t)) * (1 + 2 * reach / 0.9421) / 3;
  // Daylight along the way eats the low frequencies
  const light = sunlight(t);
  let sun = 0;
  for (let i = 0; i < n; i++) for (const q of [0.15, 0.85]) sun += Math.sqrt(Math.max(0, light(...at((i + q) * hop))));
  const up = Math.atan(1 / Math.tan(half) - R / (R + 90) / Math.sin(half)), slant = Math.sqrt(1 - (R * Math.cos(up) / (R + 90)) ** 2);
  const low = 5.3 * Math.sqrt((1 + 0.009 * ssn) * sun / (slant * Math.log(9.5e6 / (km * 1.05)))) - 1.2;
  return { km, muf: top, luf: Math.max(Math.sqrt(km / 3000), low) };
}

// How often such a path really carried a signal when the forecast was compared
// with WSPR reports; the old names for the three conditions.
const CLASSES = { open: [70, 'Good'], maybe: [45, 'Fair'], above: [20, 'Poor'], below: [4, 'Poor'] };
function classOf(band, { km, muf, luf }) {
  const f = band.khz / 1000;
  if (f < 0.85 * luf) return 'below';
  if (f > 1.35 * muf) return 'above';
  return f < luf || f > muf || (f < 0.3 * muf && km > 3000) ? 'maybe' : 'open';
}

/** The longest stretch in the next 24 hours when the band should be open, or may be: "14:00-19:00 UTC". */
function bestTime(grid, band, a, b, now) {
  const start = Math.floor(now / HOUR) * HOUR;
  const day = Array.from({ length: 24 }, (_, k) => classOf(band, usable(grid, a, b, start + (k + 0.5) * HOUR)));
  for (const wanted of ['open', 'maybe']) {
    let best = null;
    for (let k = 0, from = null; k <= 24; k++) {
      if (day[k] === wanted) from ??= k;
      else if (from !== null) { if (!best || k - from > best[1] - best[0]) best = [from, k]; from = null; }
    }
    if (best) return best[1] - best[0] === 24 ? '00:00-24:00 UTC' : `${best.map((k) => iso(start + k * HOUR).slice(11, 16)).join('-')} UTC`;
  }
  return null;
}

function gridSquare(lat, lng) {
  const x = Math.min(359.999, lng + 180), y = Math.min(179.999, lat + 90), letter = (n) => String.fromCharCode(65 + Math.floor(n));
  return `${letter(x / 20)}${letter(y / 10)}${Math.floor((x % 20) / 2)}${Math.floor(y % 10)}`;
}

function propagation(from, a, b, asked, now) {
  const grid = from.forecast().data, usual = BANDS.filter((x) => RATED.includes(x.id));
  const band = BANDS.find((x) => x.id === asked && x.id !== '2m') ?? BANDS.find((x) => x.id === '20m');
  const path = grid && usable(grid, a, b, now);
  const judge = (x) => { const [reliability, condition] = (path && x.f2 && CLASSES[classOf(x, path)]) || [null, 'Unknown']; return { reliability, condition }; };
  // What stations near one end really hear from the other end, if anything
  const heard = (from.reception(a).data?.paths ?? []).filter((p) => p.band === band.id && distanceKm(p.lat, p.lon, b.lat, b.lon) < 700);
  const place = ({ lat, lon }) => ({ lat, lng: lon, grid: gridSquare(lat, lon) });
  return {
    from: place(a), to: place(b),
    distance: Math.round(distanceKm(a.lat, a.lon, b.lat, b.lon)), bearing: Math.round(heading(a, b) / D2R + 360) % 360,
    band: band.id,
    prediction: { ...judge(band), snr: heard.sort((x, y) => y.pairs - x.pairs)[0]?.snr ?? null, bestTime: grid && band.f2 ? bestTime(grid, band, a, b, now) : null },
    allBands: Object.fromEntries(usual.map((x) => [x.id, judge(x)])),
    muf: path ? rounded(path.muf, 10) : null, luf: path ? rounded(path.luf, 10) : null,
    basis: 'KC2G ionosphere forecast. reliability: percent of comparable paths that worked when the forecast was checked against WSPR reports. '
      + 'snr: measured by WSPR stations near both ends in the last 30 minutes, for 100 W in 2.5 kHz; null if none were heard. null means unknown.',
  };
}

// ── The endpoints ───────────────────────────────────────────────────────────

/** @param {object} replace  stand-ins for any of SOURCES */
export function mountLegacy(app, replace = {}) {
  const from = { ...SOURCES, ...replace };
  const get = (path, answer) => app.get(path, guarded(path, async (req, res) => {
    const body = await answer(req, res);
    if (!res.headersSent) res.json(body);
  }));
  const refuse = (res, status, error) => void res.status(status).json({ error });

  get('/api/solar', () => solar(from.space()));
  get('/api/bands', () => bands(from.ratings(), from.space()));
  // HamHQ Lite shows these while HamQTH has none: _dx_from_hamhq in its server.py
  get('/api/dxspots', () => newest(from.spots().data, 'dx', 30).map(dxSpot));
  get('/api/pota/spots', () => newest(from.spots().data, 'pota').map(potaSpot));
  get('/api/sota/spots', () => newest(from.spots().data, 'sota').map(sotaSpot));

  get('/api/satellites', () => {
    const { data } = from.sats();
    if (!data) return { satellites: [], count: 0, status: 'loading' };
    const now = new Date(), satellites = data.map((s) => whereIs(s, now)).filter(Boolean);
    return { satellites, count: satellites.length, timestamp: now.toISOString() };
  });
  get('/api/satellites/tles', () => {
    const { data, at } = from.sats();
    if (!data) return { tles: [], count: 0, status: 'loading' };
    return { tles: data.map(({ name, line1, line2 }) => ({ name, line1, line2 })), count: data.length, timestamp: iso(at) };
  });
  get('/api/iss-pass', (req, res) => {
    const lat = degrees(req.query.lat, 90), lng = degrees(req.query.lng, 180);
    if (lat === null || lng === null) return refuse(res, 400, 'Missing or invalid lat/lng parameters');
    const iss = from.sats().data?.find((s) => s.norad === 25544);
    return { name: 'ISS', ...((iss && nextPass(iss, { lat, lng }, Date.now())) ?? { nextPass: null }) };
  });

  // The maps are drawn elsewhere; these are their addresses
  const now = () => iso(Date.now());
  get('/api/maps/muf', () => ({ imageUrl: 'https://prop.kc2g.com/renders/current/mufd-normal-now.svg', timestamp: now() }));
  get('/api/maps/foF2', () => ({ imageUrl: 'https://prop.kc2g.com/renders/current/fof2-normal-now.svg', timestamp: now() }));
  get('/api/maps/drap', () => ({ imageUrl: `${NOAA}/animations/d-rap/global/latest.png`, timestamp: now() }));
  get('/api/maps/aurora', () => {
    const { data, at } = from.aurora();
    return { imageUrl: `${NOAA}/aurora-forecast-northern-hemisphere.jpg`, data: data ? auroraPoints(data) : [], timestamp: data ? iso(at) : now() };
  });
  get('/api/solar/image', () => ({ images: Object.entries(SUN).map(([type, file]) => ({ type, url: `${SDO}${file}.jpg` })), timestamp: now() }));
  get('/api/solar/proxy/:type', async (req, res) => {
    const { type } = req.params;
    if (!Object.hasOwn(PASSED_ON, type)) return refuse(res, 404, 'Unknown image type');
    const picture = await from.sunImage(PASSED_ON[type]);
    if (!picture) return refuse(res, 502, 'Failed to fetch solar image');
    res.set({ 'Content-Type': picture.type || 'image/jpeg', 'Cache-Control': 'public, max-age=600' }).send(picture.buf);
  });

  const lookup = callsignLookup(from);
  get('/api/callsign/:call', (req, res) => {
    const call = req.params.call.toUpperCase().trim();
    return /^[A-Z0-9/]{3,12}$/.test(call) ? lookup(call) : refuse(res, 400, 'Invalid callsign');
  });

  get('/api/propagation', (req, res) => {
    const q = req.query, a = { lat: degrees(q.fromLat, 90), lon: degrees(q.fromLng, 180) }, b = { lat: degrees(q.toLat, 90), lon: degrees(q.toLng, 180) };
    if ([a.lat, a.lon, b.lat, b.lon].includes(null)) return refuse(res, 400, 'Missing or invalid lat/lng parameters');
    return propagation(from, a, b, q.band, Date.now());
  });

  // Which of the old caches would be filled, by the feed that fills it now
  const state = () => {
    const sun = from.space(), list = from.spots(), birds = from.sats(), map = from.forecast();
    return {
      solar: sun, bands: from.ratings(), dxspots: list, satellites: birds, satTles: birds, mapMuf: map, mapDrap: sun,
      mapAurora: from.aurora(), solarImage: sun, mapFoF2: map, potaSpots: list, sotaSpots: list,
    };
  };
  get('/api/status', () => Object.fromEntries(Object.entries(state()).map(([key, f]) => [key, f.data
    ? { loaded: true, lastFetch: iso(f.at), age: Math.round((Date.now() - f.at) / 1000) } : { loaded: false }])));
  get('/api/health', () => {
    const { satTles, potaSpots, sotaSpots, ...shown } = state();
    return {
      status: 'ok', uptime: process.uptime(),
      cacheStatus: Object.fromEntries(Object.entries(shown).map(([key, f]) => [key, f.data ? 'populated' : 'empty'])),
      timestamp: now(),
    };
  });
}
