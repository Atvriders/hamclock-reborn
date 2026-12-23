// The weather at the station: what threatens antennas, and what carries VHF
// further than usual.
//
// Open-Meteo gives the forecast, including temperature and humidity at several
// heights, from which the bending of radio waves follows. In the USA the
// National Weather Service adds its official warnings.
//
// Both are told the place to a tenth of a degree (about 10 km) and no closer.
import { defineKeyed, getJson } from './core.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const LEVELS = [1000, 975, 950, 925, 900, 850, 800]; // hPa, up to about 1900 m, so that places as high as Denver have one too

const tenth = (deg) => Math.round(deg * 10) / 10 + 0;
const num = (v) => (Number.isFinite(v) ? v : null);

export function forecastUrl({ lat, lon }) {
  const now = 'temperature_2m,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_gusts_10m,weather_code';
  const hourly = ['temperature_2m,relative_humidity_2m,surface_pressure,wind_gusts_10m,precipitation_probability,weather_code,cape',
    ...LEVELS.map((p) => `temperature_${p}hPa,relative_humidity_${p}hPa,geopotential_height_${p}hPa`)];
  return `https://api.open-meteo.com/v1/forecast?latitude=${tenth(lat)}&longitude=${tenth(lon)}&current=${now}&hourly=${hourly}&forecast_hours=25&timeformat=unixtime`;
}

// ── How far VHF bends ───────────────────────────────────────────────────────

/** Radio refractivity in N-units (ITU-R P.453) from hPa, °C and % humidity. */
export function refractivity(hPa, tempC, humidity) {
  const kelvin = tempC + 273.15;
  const vapour = (humidity / 100) * 6.1121 * Math.exp((17.502 * tempC) / (240.97 + tempC));
  return (77.6 / kelvin) * (hPa + (4810 * vapour) / kelvin);
}

/**
 * Steepest change of refractivity in the lowest 1500 m, N-units per km, or null.
 * @param {{ m, hPa, tempC, humidity }[]} points  heights above sea level, the station's own first
 */
export function steepest(points) {
  const [ground, ...above] = points.filter((p) => [p.m, p.hPa, p.tempC, p.humidity].every(Number.isFinite));
  if (!ground || ground !== points[0]) return null;
  let below = ground, worst = null;
  for (const p of above.sort((a, b) => a.m - b.m)) {
    // Over a few metres, rounding would look like a gradient. This also skips levels that are under the ground.
    if (p.m - below.m < 50) continue;
    if ((p.m + below.m) / 2 - ground.m > 1500) break;
    const slope = ((refractivity(p.hPa, p.tempC, p.humidity) - refractivity(below.hPa, below.tempC, below.humidity)) / (p.m - below.m)) * 1000;
    if (worst === null || slope < worst) worst = slope;
    below = p;
  }
  return worst === null ? null : Math.round(worst);
}

// ── The forecast ────────────────────────────────────────────────────────────

/** Open-Meteo's answer to LocalWeather, without the warnings. */
export function parseForecast(raw, now) {
  const h = raw?.hourly, c = raw?.current ?? {};
  if (!Array.isArray(h?.time)) throw new Error('the forecast had no hours');
  const rows = h.time.map((s, i) => ({ t: s * 1000, get: (name) => num(h[name]?.[i]) })).filter(({ t }) => t > now - HOUR && t <= now + DAY);
  if (!rows.length) throw new Error('the forecast was for another day');

  const hours = rows.map(({ t, get }) => ({
    t, tempC: get('temperature_2m'), gustKmh: get('wind_gusts_10m'), rainPct: get('precipitation_probability'), code: get('weather_code'),
  }));
  // The forecast's own thunder code (95-99) comes late or not at all for the
  // scattered storms of a hot afternoon. Unstable air (CAPE of 1000 J/kg or more)
  // together with rain that is more likely than not is reason enough to unplug.
  const storm = (row, i) => hours[i].code >= 95 || (row.get('cape') >= 1000 && hours[i].rainPct >= 50);
  const gusty = hours.filter((x) => x.gustKmh !== null).sort((a, b) => b.gustKmh - a.gustKmh)[0];
  return {
    tempC: num(c.temperature_2m), humidity: num(c.relative_humidity_2m), pressureHpa: num(c.pressure_msl),
    windKmh: num(c.wind_speed_10m), gustKmh: num(c.wind_gusts_10m), code: num(c.weather_code),
    hours,
    stormAt: c.weather_code >= 95 ? hours[0].t : hours[rows.findIndex(storm)]?.t ?? null,
    gustMax: gusty ? { t: gusty.t, kmh: gusty.gustKmh } : null,
    warnings: [],
    tropo: rows.map(({ t, get }) => ({
      t,
      gradient: steepest([
        { m: (num(raw.elevation) ?? NaN) + 2, hPa: get('surface_pressure'), tempC: get('temperature_2m'), humidity: get('relative_humidity_2m') },
        ...LEVELS.map((p) => ({ m: get(`geopotential_height_${p}hPa`), hPa: p, tempC: get(`temperature_${p}hPa`), humidity: get(`relative_humidity_${p}hPa`) })),
      ]),
    })).filter((x) => x.gradient !== null),
  };
}

// ── Official warnings, USA ──────────────────────────────────────────────────

// South, north, west, east: the 48 states, Alaska on both sides of the date
// line, Hawaii, Puerto Rico, the Marianas, American Samoa. Neighbours that fall
// inside a box just get an empty answer.
const USA = [[24, 50, -125, -66], [51, 72, -180, -129], [51, 54, 172, 180], [18, 23, -161, -154], [17, 19, -68, -64], [13, 21, 144, 147], [-15, -11, -171, -168]];
export const inUsa = ({ lat, lon }) => USA.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);

// Things that bring down antennas, power or the person on the ladder. Heat, fog,
// frost, surf and air quality are left to others.
const MATTERS = /tornado|storm|wind (warning|watch|advisory)|hurricane|typhoon|tropical|blizzard|snow|winter|freezing rain|flood|tsunami/i;
const SEVERITY = ['Extreme', 'Severe', 'Moderate', 'Minor'];
const STAGE = [/emergency|warning/i, /watch/i, /advisory/i];
const rank = (list, test) => { const i = list.findIndex(test); return i < 0 ? list.length : i; };

/** The Weather Service's active alerts to { event, until }[], most serious first. */
export function parseWarnings(raw, now) {
  if (!Array.isArray(raw?.features)) throw new Error('the warnings had an unknown form');
  const found = new Map();
  for (const { properties: p } of raw.features) {
    if (typeof p?.event !== 'string' || p.status !== 'Actual' || p.messageType === 'Cancel' || !MATTERS.test(p.event)) continue;
    const until = num(Date.parse(p.ends ?? p.expires));
    if (until !== null && until <= now) continue;
    const event = p.event.replace(/[\u0000-\u001f\s]+/g, ' ').trim().slice(0, 120), old = found.get(event);
    const worth = [rank(SEVERITY, (s) => s === p.severity), rank(STAGE, (re) => re.test(event))];
    // The same warning is often issued county by county; the one that lasts longest counts
    if (!old || (old.until !== null && (until === null || until > old.until))) found.set(event, { event, until, worth });
  }
  return [...found.values()]
    .sort((a, b) => a.worth[0] - b.worth[0] || a.worth[1] - b.worth[1] || (a.until ?? Infinity) - (b.until ?? Infinity))
    .slice(0, 6).map(({ event, until }) => ({ event, until }));
}

// ── One answer per place ────────────────────────────────────────────────────

export async function loadWeather(here, { now = Date.now(), get = getJson } = {}) {
  const warnings = async () => {
    if (!inUsa(here)) return [];
    const ask = () => get(`https://api.weather.gov/alerts/active?point=${tenth(here.lat)},${tenth(here.lon)}`);
    return parseWarnings(await ask().catch(ask), now); // it stumbles now and then, a second try usually works
  };
  // The forecast is worth having without the warnings
  const [forecast, official] = await Promise.all([get(forecastUrl(here)), warnings().catch(() => [])]);
  return { ...parseForecast(forecast, now), warnings: official };
}

// Open-Meteo allows 10,000 calls a day and counts this long question as 3.4 of
// them, so 120 an hour just fits: enough for 40 different places at any time.
const places = defineKeyed({ key: 'weather', source: 'Open-Meteo', freshMs: 20 * 60_000, perHour: 120, load: loadWeather });

export async function weather({ lat, lon }) {
  const here = { lat: tenth(lat), lon: tenth(lon) };
  const answer = await places.get(`${here.lat},${here.lon}`, here);
  return inUsa(here) ? { ...answer, source: 'Open-Meteo, US National Weather Service' } : answer;
}
