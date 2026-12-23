// The weather at one place, what it does to VHF, and official warnings.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forecastUrl, inUsa, loadWeather, parseForecast, parseWarnings, refractivity, steepest } from '../src/feeds/weather.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const read = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const real = read('wx-forecast.json'), alerts = read('wx-alerts.json');
const NOW = Date.UTC(2026, 11, 23, 0, 59); // when the samples were taken
/** The sample with some hourly columns changed: { cape: (value, hour) => new value } */
const changed = (columns, current = {}) => ({
  ...real, current: { ...real.current, ...current },
  hourly: { ...real.hourly, ...Object.fromEntries(Object.entries(columns).map(([k, f]) => [k, real.hourly[k].map(f)])) },
});

describe('the forecast', () => {
  const w = parseForecast(real, NOW);

  test('a real answer', () => {
    const { hours, tropo, ...now } = w;
    assert.deepEqual(now, {
      tempC: 12.4, humidity: 26, pressureHpa: 1018.7, windKmh: 16.8, gustKmh: 42.5, code: 0,
      stormAt: null, gustMax: { t: Date.UTC(2026, 11, 23, 2), kmh: 50 }, warnings: [],
    });
    assert.deepEqual(hours[0], { t: Date.UTC(2026, 11, 23), tempC: 14.3, gustKmh: 37.4, rainPct: 0, code: 0 });
    assert.deepEqual([hours.length, hours.at(-1).t, tropo.length], [25, Date.UTC(2026, 11, 24), 25]);
  });

  test('from the hour that is running, for 24 hours, whenever it is read', () => {
    const later = parseForecast(real, NOW + 3 * HOUR);
    assert.deepEqual([later.hours[0].t, later.hours.length], [Date.UTC(2026, 11, 23, 3), 22]);
    assert.throws(() => parseForecast(real, NOW + 3 * DAY), /another day/);
  });

  test('thunder: by its code, by unstable air with likely rain, or right now', () => {
    const at = (columns, current) => { const t = parseForecast(changed(columns, current), NOW).stormAt; return t === null ? null : (t - w.hours[0].t) / HOUR; };
    assert.equal(at({ weather_code: (_, i) => (i === 7 || i === 9 ? 96 : 3) }), 7);
    assert.equal(at({ cape: (_, i) => (i >= 5 ? 1500 : 0), precipitation_probability: (_, i) => (i >= 6 ? 60 : 10) }), 6);
    assert.equal(at({ cape: () => 1500 }), null, 'without rain');
    assert.equal(at({ precipitation_probability: () => 90 }), null, 'without unstable air');
    assert.equal(at({}, { weather_code: 95 }), 0);
  });

  test('what is missing is null, never 0', () => {
    const bare = parseForecast({ hourly: { time: real.hourly.time } }, NOW);
    assert.deepEqual({ ...bare, hours: bare.hours[0] }, {
      tempC: null, humidity: null, pressureHpa: null, windKmh: null, gustKmh: null, code: null,
      hours: { t: Date.UTC(2026, 11, 23), tempC: null, gustKmh: null, rainPct: null, code: null },
      stormAt: null, gustMax: null, warnings: [], tropo: [],
    });
    const holes = parseForecast(changed({ wind_gusts_10m: (v, i) => (i === 2 ? null : v) }), NOW);
    assert.equal(holes.gustMax.kmh, 45.7); // the second strongest
    assert.throws(() => parseForecast({ error: true, reason: 'x' }, NOW), /no hours/);
    assert.throws(() => parseForecast(null, NOW), /no hours/);
  });
});

describe('how far VHF bends', () => {
  // Sea level 15 °C, 6.5 °C colder per km, 60 % humidity
  const standard = (heights) => heights.map((m) => { const k = 288.15 - 0.0065 * m; return { m, hPa: 1013.25 * (k / 288.15) ** 5.2559, tempC: k - 273.15, humidity: 60 }; });
  const at = (m, hPa, tempC, humidity) => ({ m, hPa, tempC, humidity });

  test('refractivity as in the ITU tables', () => {
    assert.ok(Math.abs(refractivity(1013.25, 15, 60) - 319) < 2); // about 315 to 320 at sea level
    assert.ok(Math.abs(refractivity(1000, 0, 0) - 284) < 1);
  });

  test('ordinary air is about -40 per km', () => {
    const slope = steepest(standard([2, 111, 323, 540, 762, 988, 1457, 1949]));
    assert.ok(slope >= -47 && slope <= -35, String(slope));
    assert.ok(steepest([at(2, 1013, 20, 50), at(200, 990, 20, 50)]) > -157);
  });

  test('warm dry air on top of cool moist air is a duct', () => {
    const slope = steepest([at(2, 1013, 18, 90), at(111, 1000, 17.5, 92), at(323, 975, 26, 20), at(540, 950, 25, 15)]);
    assert.ok(slope < -157, String(slope));
  });

  test('only layers near the ground, thick enough, and above it', () => {
    const calm = standard([2, 500, 1000, 1400]), lid = (m) => [at(m, 850, 12, 95), at(m + 200, 830, 20, 5)];
    assert.ok(steepest([...calm, ...lid(1600)]) > -60, 'a lid at 1700 m is out of reach');
    assert.ok(steepest([...standard([2, 500]), ...lid(900)]) < -157, 'one at 1000 m is not');
    assert.equal(steepest([...calm, at(30, 1010, 25, 5)]), steepest(calm), 'a 28 m layer says nothing');
    // The same air seen from a mountain: levels under the ground are ignored
    assert.equal(steepest([standard([1000])[0], at(100, 1000, 40, 0), standard([1500])[0]]), steepest(standard([1000, 1500])));
  });

  test('unknown stays unknown', () => {
    assert.equal(steepest([at(2, null, 18, 90), at(111, 1000, 17, 90)]), null);
    assert.equal(steepest([at(2, 1013, 18, 90)]), null);
    assert.deepEqual(parseForecast({ ...real, elevation: undefined }, NOW).tropo, []);
  });

  test('real air over a coast and at 1600 m', () => {
    const slopes = (raw) => parseForecast(raw, NOW).tropo.map((x) => x.gradient);
    assert.deepEqual(slopes(real).slice(0, 4), [-30, -35, -43, -50]);
    assert.deepEqual(slopes(read('wx-high.json')), [-38, -43, -46]); // only the 800 hPa level is above ground there
  });
});

describe('official warnings', () => {
  const alert = (over) => ({ properties: { ...alerts.features[0].properties, ...over } });
  const parse = (...list) => parseWarnings({ features: list.map(alert) }, NOW);

  test('a real one, until it ends rather than until the text expires', () => {
    assert.deepEqual(parseWarnings(alerts, NOW), [{ event: 'Winter Storm Warning', until: Date.UTC(2026, 11, 23, 18) }]);
    assert.equal(parse({ ends: null })[0].until, Date.UTC(2026, 11, 23, 8));
    assert.equal(parse({ ends: null, expires: null })[0].until, null);
  });

  test('most serious first', () => {
    const events = parse({ event: 'Wind Advisory', severity: 'Moderate' }, { event: 'Tornado Watch', severity: 'Extreme' }, { event: 'Flood Watch', severity: 'Severe' },
      { event: 'High Wind Warning', severity: 'Severe' }, { event: 'Tornado Warning', severity: 'Extreme' }, { event: 'Snow Squall Warning', severity: 'Odd' }).map((w) => w.event);
    assert.deepEqual(events, ['Tornado Warning', 'Tornado Watch', 'High Wind Warning', 'Flood Watch', 'Wind Advisory', 'Snow Squall Warning']);
  });

  test('left out: over, cancelled, a drill, or of no matter to an antenna', () => {
    assert.deepEqual(parse({ ends: '2026-12-22T12:00:00-06:00' }, { messageType: 'Cancel' }, { status: 'Test' }, { event: 'Air Quality Alert' },
      { event: 'Rip Current Statement' }, { event: 'Dense Fog Advisory' }, { event: 'Extreme Heat Warning' }, { event: null }), []);
  });

  test('the same warning for several counties is one, with the latest end', () => {
    assert.deepEqual(parse({}, { ends: '2026-12-23T20:00:00-06:00' }, { ends: '2026-12-23T10:00:00-06:00' }), [{ event: 'Winter Storm Warning', until: Date.UTC(2026, 11, 24, 2) }]);
  });

  test('none is an ordinary answer, the wrong shape is not', () => {
    assert.deepEqual(parseWarnings({ features: [] }, NOW), []);
    assert.throws(() => parseWarnings({ title: 'Not Found' }, NOW), /unknown form/);
  });

  test('where they are asked for', () => {
    const inside = { Denver: [39.7, -105], Anchorage: [61.2, -149.9], Attu: [52.9, 173], Honolulu: [21.3, -157.9], 'San Juan': [18.5, -66.1], Guam: [13.5, 144.8] };
    const outside = { London: [51.5, -0.1], Tokyo: [35.7, 139.7], Sydney: [-33.9, 151.2], Havana: [23.1, -82.4], 'Santo Domingo': [18.5, -69.9] };
    for (const [name, [lat, lon]] of Object.entries(inside)) assert.ok(inUsa({ lat, lon }), name);
    for (const [name, [lat, lon]] of Object.entries(outside)) assert.ok(!inUsa({ lat, lon }), name);
  });
});

describe('asking for one place', () => {
  const web = (answers) => {
    const asked = [];
    const get = async (url) => {
      asked.push(url);
      const answer = answers[new URL(url).host].shift();
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { asked, get, now: NOW };
  };
  const HERE = { lat: 33.87654, lon: -118.43219 };

  test('both services hear a tenth of a degree and no more', async () => {
    const w = web({ 'api.open-meteo.com': [real], 'api.weather.gov': [alerts] });
    const { tempC, warnings } = await loadWeather(HERE, w);
    assert.deepEqual([tempC, warnings.length], [12.4, 1]);
    assert.match(w.asked[0], /latitude=33\.9&longitude=-118\.4&/);
    assert.equal(w.asked[1], 'https://api.weather.gov/alerts/active?point=33.9,-118.4');
    assert.ok(!/33\.8|118\.43/.test(w.asked.join()));
    assert.match(forecastUrl({ lat: -0.04, lon: 0.04 }), /latitude=0&longitude=0&/);
  });

  test('a failing warnings service costs only the warnings, after a second try', async () => {
    const down = web({ 'api.open-meteo.com': [real], 'api.weather.gov': [new Error('HTTP 500'), new Error('HTTP 500')] });
    const { tempC, warnings } = await loadWeather(HERE, down);
    assert.deepEqual([tempC, warnings, down.asked.length], [12.4, [], 3]);
    const hiccup = web({ 'api.open-meteo.com': [real], 'api.weather.gov': [new Error('HTTP 500'), alerts] });
    assert.equal((await loadWeather(HERE, hiccup)).warnings.length, 1);
  });

  test('outside the USA only the forecast is asked for; if that fails, there is an error', async () => {
    const abroad = web({ 'api.open-meteo.com': [real] });
    assert.deepEqual((await loadWeather({ lat: 51.5, lon: -0.1 }, abroad)).warnings, []);
    assert.equal(abroad.asked.length, 1);
    await assert.rejects(loadWeather({ lat: 51.5, lon: -0.1 }, web({ 'api.open-meteo.com': [new Error('HTTP 429')] })), /429/);
  });
});
