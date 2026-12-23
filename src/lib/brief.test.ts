import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packGrid } from '../../server/src/feeds/forecast.js';
import type {
  BandId, BriefItem, Contest, Dxpedition, LatLon, LocalWeather, Net, Pass, Reception, ReceptionPath, SpaceWeather, Spot,
} from '../data/types.ts';
import { bandOf } from './bands.ts';
import { makeBrief, type BriefInput, type BriefPrefs } from './brief.ts';
import { announced, watched } from './brief/dx.ts';
import { distanceKm, regionOf, REGIONS } from './geo.ts';
import { makeForecast, type Forecast } from './prop.ts';
import { DAY, HOUR, sunElevation } from './sun.ts';

const MIN = 60_000;
/** An evening in Kansas, two days before Christmas. */
const NOW = Date.parse('2026-12-23T00:26:00Z');
const KANSAS = { lat: 39, lon: -96 }, GERMANY = { lat: 51, lon: 10 }, SYDNEY = { lat: -33.8, lon: 151 };
const PLACES: Record<string, LatLon> = {
  KANSAS, GERMANY, SYDNEY, 'Cape Town': { lat: -33.9, lon: 18.4 }, Fiji: { lat: -17.8, lon: 179.99 }, Aleutians: { lat: 52, lon: -179.99 },
  Tromso: { lat: 69.6, lon: 18.9 }, 'North Pole': { lat: 90, lon: 0 }, 'South Pole': { lat: -90, lon: 180 }, 'Gulf of Guinea': { lat: 0, lon: 0 },
};

// ── Small worlds ────────────────────────────────────────────────────────────

/** A forecast whose MUF for a 3000 km hop is whatever `mhz` says about a time and place. */
function world(mhz: (t: number, lat: number, lon: number) => number, now = NOW): Forecast {
  const hours = Array.from({ length: 25 }, (_, h) => (Math.floor(now / HOUR) + h) * HOUR);
  const shape = { lat0: -90, lon0: -180, step: 15, rows: 13, cols: 24, lo: 2, hi: 60 }, cells = Array.from({ length: 13 * 24 }, (_, n) => n);
  return makeForecast({
    muf: packGrid(hours, hours.map((t) => cells.map((n) => mhz(t, -90 + 15 * Math.floor(n / 24), -180 + 15 * (n % 24)))), shape),
    m: packGrid([hours[0]], [cells.map(() => 3)], { ...shape, hi: 4.4 }), ssn: 40,
  });
}
const always = (mhz: number) => world(() => mhz);
/** High where the sun is up, low where it isn't. */
const daylight = (now = NOW) => world((t, lat, lon) => 9 + 21 * Math.max(0, Math.min(1, (sunElevation(t, lat, lon) + 10) / 35)), now);

const heardAt = (here: LatLon, band: BandId, lat: number, lon: number, pairs: number, snr: number): ReceptionPath =>
  ({ band, lat, lon, region: regionOf(lat, lon), km: distanceKm(here, { lat, lon }), reports: 2 * pairs, pairs, snr, dir: 'both' });
const reports = (here: LatLon, paths: [BandId, number, number, number, number][], past: Reception['past'] = []): Reception =>
  ({ ...here, radiusKm: 500, minutes: 30, paths: paths.map((p) => heardAt(here, ...p)), past });

const spot = (call: string, khz: number, entity: string, at: [number, number] | null, more: Partial<Spot> = {}): Spot => ({
  id: `${call}-${khz}`, kind: 'dx', call, khz, band: bandOf(khz), mode: 'CW', modeGuessed: false, t: NOW - 2 * MIN, entity, dxcc: null, rank: null,
  region: at && regionOf(...at), lat: at?.[0] ?? null, lon: at?.[1] ?? null, exact: false, by: null, byLat: null, byLon: null, spotters: 1,
  ref: null, refName: null, comment: '', ...more,
});
const BOUVET: [number, number] = [-54.4, 3.4];

const prefs: BriefPrefs = { bands: [], modes: [], watch: [], units: 'metric', timeMode: 'utc' };
type Scene = Omit<Partial<BriefInput>, 'prefs'> & { prefs?: Partial<BriefPrefs> };
const brief = (scene: Scene): BriefItem[] => makeBrief({
  now: NOW, here: KANSAS, forecast: null, reception: null, spots: null, space: null, notices: null, outlook: null, contests: null,
  dxpeditions: null, events: null, nets: null, passes: null, weather: null, ratings: null, ...scene, prefs: { ...prefs, ...scene.prefs },
});
/** The one item whose id starts with `id`. */
function pick(items: BriefItem[], id: string): BriefItem {
  const found = items.filter((i) => i.id.startsWith(id));
  assert.equal(found.length, 1, `${id} in ${items.map((i) => i.id).join(', ') || 'an empty list'}`);
  return found[0];
}
const none = (items: BriefItem[], id: string) => assert.ok(!items.some((i) => i.id.startsWith(id)), `${id} should not be in ${items.map((i) => i.id).join(', ')}`);
/** Compares only the fields given. */
const is = (item: BriefItem, want: Partial<BriefItem>) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, item[k as keyof BriefItem]])), want);

// ── Bands ───────────────────────────────────────────────────────────────────

const EUROPE_AND_BRAZIL = reports(KANSAS, [['20m', 47.5, 5, 9, 8], ['20m', -22.5, -45, 2, -8]]);

test('a band heard far away is an opening, with its heading, strength and other directions', () => {
  const x = pick(brief({ forecast: always(25), reception: EUROPE_AND_BRAZIL }), 'opening:20m:euw');
  is(x, {
    id: 'opening:20m:euw', kind: 'opening', when: 'now', start: null, end: null, title: '20 m to Western Europe', short: '20 m W. Europe',
    detail: 'Point 045°: 9 pairs heard in the last 30 min, strong enough for voice. Also South America 133°.',
    proof: 'heard', tone: 'go', band: '20m', region: 'euw', bearing: 45, to: { lat: 47.5, lon: 5 },
  });
});

test('the beam goes to where several stations are heard, not to a single odd report', () => {
  const x = pick(brief({ reception: reports(KANSAS, [['20m', -32.5, 135, 6, 2], ['20m', -57.5, 105, 1, 15]]) }), 'opening:20m:aus');
  is(x, { to: { lat: -32.5, lon: 135 } });
  assert.match(x.detail, /good for CW, weak for voice/);
  none(brief({ reception: reports(KANSAS, [['20m', 47.5, 5, 1, 20]]) }), 'opening:20m'); // one pair alone is no opening
});

test('two halves of a continent in one beam are named together, and far corners by their own name', () => {
  is(pick(brief({ reception: reports(KANSAS, [['20m', 47.5, 5, 9, 8], ['20m', 52.5, 25, 5, 6]]) }), 'opening:20m'), { title: '20 m to Europe', short: '20 m Europe' });
  is(pick(brief({ reception: reports(KANSAS, [['15m', -17.5, 175, 4, 6]]) }), 'opening:15m'), { title: '15 m to the South Pacific', short: '15 m New Zealand' });
});

test('a band about to close says so', () => {
  const x = pick(brief({ forecast: world((t) => (t <= NOW ? 25 : 7)), reception: EUROPE_AND_BRAZIL }), 'closing:');
  is(x, { id: 'closing:20m:euw', kind: 'closing', when: 'now', title: '20 m closing to Western Europe', proof: 'heard' });
  assert.ok(x.end! > NOW && x.end! <= NOW + HOUR && x.end! % (15 * MIN) === 0, new Date(x.end!).toISOString());
});

test('heard against the forecast: measured wins, with a warning', () => {
  assert.match(pick(brief({ forecast: always(6), reception: EUROPE_AND_BRAZIL }), 'opening:20m:euw').detail, /Not in the forecast, so be quick\.$/);
});

test('open by forecast only: worth a try, and honest about it', () => {
  const japan = { forecast: always(25), prefs: { bands: ['20m' as BandId] } };
  const tried = brief({ ...japan, reception: reports(KANSAS, [['20m', 37, -93, 8, 10]]) }).filter((x) => x.title.startsWith('Try'));
  assert.equal(tried.length, 1, 'one item per band');
  assert.match(tried[0].title, /^Try 20 m to /);
  assert.match(tried[0].detail, /open by forecast, but nobody was heard there in the last 30 min\.$/);
  is(tried[0], { tone: 'watch', when: 'now' });
  assert.match(brief(japan).find((x) => x.title.startsWith('Try'))!.detail, /no reception reports from around here to confirm it\.$/);
});

test('later openings come from the forecast, and yesterday backs them up', () => {
  const start = Math.floor(NOW / HOUR) * HOUR, opens = world((t) => (t >= start + 6 * HOUR ? 25 : 5));
  const past = [6, 7, 8].map((h) => ({ t: start + h * HOUR - DAY, band: '20m' as BandId, region: 'jas' as const, pairs: 12, snr: 3 }));
  const list = brief({ forecast: opens, reception: reports(KANSAS, [['40m', 47.5, 5, 9, 8]], past), prefs: { bands: ['20m', '40m'] } });
  const x = pick(list, 'opening:20m');
  is(x, { id: 'opening:20m:jas', when: 'later', proof: 'forecast', tone: 'watch', title: '20 m to Japan', short: '20 m Japan', panel: 'planner' });
  assert.ok(x.start! > start + 5 * HOUR && x.start! <= start + 6 * HOUR && x.start! % (15 * MIN) === 0);
  assert.match(x.detail, /12 pairs heard around then yesterday/);
});

test('with every band shut it says what opens first', () => {
  const start = Math.floor(NOW / HOUR) * HOUR;
  const x = brief({ forecast: world((t) => (t >= start + 9 * HOUR ? 25 : 5)), prefs: { bands: ['20m', '15m'] } })[0];
  is(x, { kind: 'opening', when: 'later', tone: 'watch' });
  assert.match(x.detail, /^Nothing far is open now, and this comes first\. Point \d{3}°\.$|^Nothing far is open now, and this comes first\. Point \d{3}°: /);
});

test('without a forecast yesterday tells when to try, and when it ends', () => {
  const hour = Math.floor(NOW / HOUR) * HOUR, y = (h: number, band: BandId, region: 'jas' | 'euw') => ({ t: hour + h * HOUR - DAY, band, region, pairs: 4, snr: 0 });
  const list = brief({ reception: reports(KANSAS, [['20m', 47.5, 5, 9, 8]], [y(0, '20m', 'euw'), y(1, '20m', 'euw'), y(4, '15m', 'jas'), y(5, '15m', 'jas')]) });
  is(pick(list, 'opening:20m:euw'), { end: hour + 2 * HOUR });
  is(pick(list, 'opening:15m:jas'), { start: hour + 4 * HOUR, end: hour + 6 * HOUR, proof: 'heard', when: 'later' });
});

test('everything close to home is one item, whatever the number of bands', () => {
  const list = brief({ reception: reports(KANSAS, [['40m', 37.5, -85, 60, 12], ['80m', 42.5, -95, 30, 9], ['30m', 32.5, -95, 12, 4], ['40m', 41, -90, 50, 9]]) });
  const near = list.filter((x) => x.id.startsWith('opening:near'));
  assert.equal(near.length, 1);
  is(near[0], { title: '40 m for nearby contacts', short: '40 m nearby', proof: 'heard' });
  assert.equal(near[0].detail, 'For nets and parks: 110 pairs heard within 1,500 km, strong enough for voice. 80 m is next best.');
  is(pick(brief({ forecast: always(20), prefs: { bands: ['40m', '80m'] } }), 'opening:near'), { proof: 'forecast', tone: 'watch' });
});

test('neither forecast nor reports: the general rating, said to be just that', () => {
  const ratings = { day: { '10m': 'Good' as const }, night: { '80m': 'Good' as const, '40m': 'Good' as const, '20m': 'Fair' as const }, noise: null, vhf: [] };
  const x = pick(brief({ ratings }), 'opening:rated:night');
  is(x, { title: '80 and 40 m rated good', proof: 'forecast', tone: 'watch' });
  none(brief({ ratings, forecast: always(25) }), 'opening:rated');
});

// ── Stations ────────────────────────────────────────────────────────────────

const bouvet = (more: Partial<Spot> = {}) => spot('3Y0K', 14195, 'Bouvet', BOUVET, { rank: 1, mode: 'SSB', spotters: 3, ...more });

test('a rare station that can be reached leads the list', () => {
  const list = brief({ forecast: always(25), reception: EUROPE_AND_BRAZIL, spots: [bouvet(), spot('DL1ABC', 14020, 'Fed. Rep. of Germany', [51, 10], { rank: 338 })] });
  is(list[0], {
    id: 'dx:3Y0K', kind: 'dx', when: 'now', start: null, title: '3Y0K Bouvet on 14.195 SSB', short: '3Y0K 20 m', proof: 'spotted', tone: 'go',
    band: '20m', khz: 14195, mode: 'SSB', panel: 'dx',
    detail: "Point 135°: 20 m should be open. No. 1 on Club Log's most-wanted list, spotted 2 min ago by 3 stations.",
  });
  none(list, 'dx:DL1ABC'); // nothing rare about it
});

test('rarer, closer to home and fresher counts for more', () => {
  const score = (s: Spot) => pick(brief({ forecast: always(25), spots: [s] }), 'dx:').score, far = bouvet({ rank: 40, spotters: 1 });
  assert.ok(score({ ...far, rank: 10 }) > score(far));
  assert.ok(score({ ...far, byLat: 41, byLon: -95 }) > score(far));
  assert.ok(score({ ...far, t: NOW - 14 * MIN }) < score(far));
  assert.match(pick(brief({ spots: [{ ...far, byLat: 41, byLon: -95 }] }), 'dx:').detail, /^Point 135°: heard about 200 km from you\./);
});

test('old spots, unreachable ones and other modes or bands stay out', () => {
  const out = (scene: Scene) => none(brief({ forecast: always(25), ...scene }), 'dx:');
  out({ spots: [bouvet({ t: NOW - 16 * MIN })] });
  out({ spots: [bouvet()], forecast: always(5) });
  out({ spots: [bouvet()], prefs: { modes: ['cw', 'digital'] } });
  out({ spots: [bouvet({ khz: 14074, mode: 'FT8' })], prefs: { modes: ['voice', 'cw'] } });
  out({ spots: [bouvet({ khz: 14075, mode: null })], prefs: { modes: ['voice'] } }); // sitting on the FT8 channel
  out({ spots: [bouvet()], prefs: { bands: ['40m'] } });
  out({ spots: [spot('ZB2ABC', 14020, 'Gibraltar', [36, -5], { rank: 140 })], forecast: world(() => 11.5) }); // not rare enough for a maybe
});

test('a rare one out of reach now comes with the time to be ready', () => {
  const start = Math.floor(NOW / HOUR) * HOUR, x = pick(brief({ forecast: world((t) => (t >= start + 7 * HOUR ? 25 : 5)), spots: [bouvet()] }), 'dx:3Y0K');
  is(x, { when: 'later', proof: 'forecast', tone: 'watch', title: '3Y0K Bouvet on 20 m', short: '3Y0K 20 m' });
  assert.match(x.detail, /^Point 135°: 20 m should open about 06:\d\dZ\. No\. 1 on Club Log's most-wanted list, now on 14\.195\.$/);
});

test('the watch list always gets a place, first among the stations', () => {
  const japan = spot('JA1ABC', 7074, 'Japan', [36, 138], { rank: 330, mode: 'FT8' });
  const watch = (entry: string, scene: Scene = {}) => brief({ forecast: always(12), spots: [bouvet({ khz: 7090 }), japan, { ...japan, call: 'JH1XYZ', id: 'other' }], ...scene, prefs: { watch: [entry], ...scene.prefs } });
  for (const entry of ['JA1ABC', 'JA1', 'japan']) {
    const list = watch(entry), first = list.filter((x) => x.kind === 'dx')[0];
    assert.equal(first.id, 'dx:JA1ABC', entry);
    assert.match(first.detail, /On your watch list/);
    assert.equal(list.filter((x) => x.kind === 'dx').length, 2, 'one place per entry, plus Bouvet');
  }
  const shut = pick(watch('JA1ABC', { forecast: always(2) }), 'dx:JA1ABC');
  is(shut, { tone: 'watch', start: null });
  assert.match(shut.detail, /^On your watch list, but 40 m shows no opening from here in the next 24 hours\./);
  none(watch('JA1ABC', { prefs: { modes: ['voice'] } }), 'dx:JA1ABC'); // still nothing they could work
});

test('what an entry of the watch list matches', () => {
  const yes: [string, string, string | null][] = [
    ['VP8', 'VP8ABC', 'Falkland Islands'], ['VP8', 'VP8/G4ABC', null], ['FALKLAND', 'VP8ABC', 'Falkland Islands'], ['K1ABC', 'K1ABC/P', null],
    ['S. ORKNEY', 'VP8X', 'S. Orkney Islands'], ['REUNION', 'FR5AB', 'Réunion'], ['Virgin Is', 'KP2X', 'US Virgin Islands'], ['3Y', '3Y0K', 'Bouvet'],
  ];
  const no: [string, string, string | null][] = [
    ['VP8', 'G4VP8', null], ['K1ABC', 'K1ABCD', null], ['', 'K1ABC', 'United States'], ['GUINEA', 'P2X', 'Papua'], ['KP2', 'W1KP2', null], ['P', 'PY2AB', 'Brazil'],
  ];
  for (const [entry, call, entity] of yes) assert.equal(watched([entry], call, entity), entry, `${entry} fits ${call} ${entity}`);
  for (const [entry, call, entity] of no) assert.equal(watched([entry], call, entity), null, `${entry} does not fit ${call} ${entity}`);
});

test('long names give way to call and frequency, and move into the detail', () => {
  const seen = (entity: string, call = 'VP8/G4ABC') => pick(brief({ spots: [spot(call, 7035, entity, [-62, -58], { rank: 64 })] }), 'dx:');
  is(seen('South Shetland Islands', 'HF0ABC'), { title: 'HF0ABC South Shetland on 7.035' });
  const long = seen('South Shetland Islands');
  is(long, { title: 'VP8/G4ABC on 7.035 CW', short: 'VP8/G4ABC 40 m' });
  assert.match(long.detail, /South Shetland Islands, no\. 64 on Club Log's most-wanted list/);
  is(seen('Republic of the Congo', 'TN8AB'), { title: 'TN8AB Congo on 7.035 CW' });
});

const expedition = (more: Partial<Dxpedition> = {}): Dxpedition => ({
  id: '3y0k', call: '3Y0K', entity: 'Bouvet', dxcc: 24, rank: 1, start: NOW - 2 * DAY, end: Date.parse('2027-01-05T23:59:59Z'),
  lat: BOUVET[0], lon: BOUVET[1], region: 'afs', notes: '160-10m; CW SSB FT8', qsl: null, ...more,
});

test('a DXpedition: its best band from here, later or today', () => {
  const now = pick(brief({ forecast: always(25), dxpeditions: [expedition()] }), 'dxpedition:3Y0K');
  is(now, { kind: 'dxpedition', when: 'now', proof: 'forecast', title: '3Y0K Bouvet on 17 m', short: '3Y0K 17 m', band: '17m', panel: 'dxpeditions' });
  is(pick(brief({ forecast: always(25), dxpeditions: [expedition({ notes: '80, 40 and 20m, CW only' })] }), 'dxpedition:'), { band: '20m' });
  assert.match(pick(brief({ forecast: always(25), dxpeditions: [expedition()], spots: [bouvet({ t: NOW - 40 * MIN })] }), 'dxpedition:').detail, /Last spotted 40 min ago on 14\.195\.$/);
  none(brief({ forecast: always(25), dxpeditions: [expedition()], spots: [bouvet()] }), 'dxpedition:'); // on the air: the spot says it better
  none(brief({ dxpeditions: [expedition({ notes: '20m CW' })], prefs: { modes: ['voice'] } }), 'dxpedition:');

  const soon = pick(brief({ dxpeditions: [expedition({ start: NOW + 3 * DAY })] }), 'dxpedition:');
  is(soon, { when: 'later', start: NOW + 3 * DAY, title: '3Y0K Bouvet starts', short: '3Y0K Bouvet', proof: 'scheduled' });
  assert.equal(soon.detail, "On the air until Tue 5 Jan with SSB, CW and digital modes. No. 1 on Club Log's most-wanted list.");
  none(brief({ dxpeditions: [expedition({ start: NOW + 8 * DAY })] }), 'dxpedition:');
});

test('bands and modes in announcements', () => {
  assert.deepEqual(announced('160-10m; CW SSB FT8').bands, ['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m']);
  assert.deepEqual(announced('By FM/DL1ABC, 40 20 15m; CW, some FT4'), { bands: ['40m', '20m', '15m'], modes: ['cw', 'digital'] });
  assert.deepEqual(announced('QSL via bureau'), { bands: null, modes: null });
});

// ── Planned and local things ────────────────────────────────────────────────

const contest = (name: string, start: number, hours: number, more: Partial<Contest> = {}): Contest =>
  ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, start, end: start + hours * HOUR, modes: ['CW'], size: 'normal', url: null, ...more });

test('contests: running, coming, and what they do to the bands', () => {
  const list = brief({ contests: [
    contest('CQ Worldwide DX Contest, CW', NOW + 2 * DAY, 48, { size: 'major' }), contest('Club Sprint', NOW - HOUR, 2, { size: 'minor' }),
    contest('Weekly Test', NOW + 2 * HOUR, 1, { size: 'minor' }), contest('Weekly Test', NOW + 9 * HOUR, 1, { size: 'minor', id: 'again' }), contest('Next Week', NOW + 3 * DAY, 10),
  ] });
  const big = pick(list, 'contest:cq-worldwide');
  is(big, { title: 'CQ Worldwide DX Contest, CW', short: 'CQ WW DX CW', when: 'later', start: NOW + 2 * DAY, tone: 'watch' });
  assert.equal(big.detail, 'CW contest, 2 days long. Expect full bands; 30, 17 and 12 m stay contest-free.');
  is(pick(list, 'contest:club'), { when: 'now', tone: 'go', end: NOW + HOUR, short: 'Club Sprint' });
  is(pick(list, 'contest:weekly'), { when: 'soon' });
  none(list, 'contest:next');
  assert.equal(list[0].id, big.id, 'the big one first');
});

test('a contest nobody here can join is left out, unless it fills the bands', () => {
  const topband = contest('Stew Perry Topband Challenge', NOW + DAY, 24, { size: 'major' });
  is(pick(brief({ contests: [topband] }), 'contest:'), { title: 'Stew Perry Topband Challenge', short: 'Stew Perry Topband', band: '160m' });
  none(brief({ contests: [contest('Mini-Test 40', NOW + HOUR, 1)], prefs: { bands: ['20m'] } }), 'contest:');
  none(brief({ contests: [contest('Phone Test', NOW + HOUR, 1, { modes: ['SSB'] })], prefs: { modes: ['cw'] } }), 'contest:');
  assert.ok(pick(brief({ contests: [contest('WPX SSB', NOW + HOUR, 48, { modes: ['SSB'], size: 'major' })], prefs: { modes: ['cw'] } }), 'contest:').score < 55);
});

const pass = (label: string, norad: number, from: number, maxEl: number, more: Partial<Pass> = {}): Pass => ({
  norad, label, kind: 'fm', up: '145.990', down: '437.800', how: 'FM, 67 Hz tone', heard24h: 9,
  aos: NOW + from * MIN, tca: NOW + (from + 5) * MIN, los: NOW + (from + 10) * MIN, maxEl, aosAz: 225, tcaAz: 135, losAz: 45, ...more,
});

test('satellites: high passes in the next three hours, two at most', () => {
  const list = brief({ passes: [
    pass('ISS', 25544, 60, 62), pass('SO-50', 27607, 30, 70), pass('AO-91', 43017, 90, 40), pass('RS-44', 44909, 40, 80, { kind: 'linear' }),
    pass('PO-101', 43678, 20, 15), pass('IO-86', 40931, 200, 88), pass('AO-92', 43137, 10, 88, { heard24h: 0 }), pass('QO-100', 43700, -9e5, 27, { los: NOW + 9 * DAY }),
  ] }).filter((x) => x.kind === 'satellite');
  assert.deepEqual(list.map((x) => x.title), ['ISS pass, 62° high', 'SO-50 pass, 70° high']);
  is(list[0], { short: 'ISS 62° high', start: NOW + 60 * MIN, end: NOW + 70 * MIN, when: 'soon', bearing: 225, proof: 'scheduled' });
  assert.equal(list[0].detail, 'Rises SW, highest in the SE at 01:31Z, sets NE. Up 145.990, down 437.800 MHz, FM, 67 Hz tone.');

  const overhead = brief({ passes: [pass('ISS', 25544, -4, 62)] });
  is(pick(overhead, 'satellite:'), { title: 'ISS is up now', when: 'now', tone: 'go' });
  none(brief({ passes: [pass('ISS', 25544, 60, 62)], prefs: { modes: ['cw'] } }), 'satellite:');
  none(brief({ passes: [pass('ISS', 25544, 60, 62)], prefs: { bands: ['20m'] } }), 'satellite:');
});

test('announced operators and school contacts go with the pass they need', () => {
  const start = NOW + 41 * MIN, end = NOW + 49 * MIN;
  const events = [{ id: 'a', kind: 'satellite' as const, name: 'W1AW on RS-44', start, end, notes: '' }, { id: 'b', kind: 'ariss' as const, name: 'ISS school contact: Hill School', start, end, notes: '' }];
  const list = brief({ events, passes: [pass('RS-44', 44909, 40, 80, { kind: 'linear' }), pass('ISS', 25544, 40, 50)] });
  assert.match(pick(list, 'satellite:44909').detail, /W1AW plans to be on it\./);
  is(pick(list, 'satellite:25544'), { title: 'ISS school contact', detail: 'Listen on 145.800 MHz FM while the ISS is up, 50° at its highest. Hill School.' });
  none(brief({ events, passes: [] }), 'satellite:');
});

test('the greyline, with somebody who shares it', () => {
  const dusk = Date.parse('2026-12-23T22:50:00Z');
  const x = pick(brief({ now: dusk, forecast: world(() => 12, dusk) }), 'greyline:sunset');
  is(x, { kind: 'greyline', when: 'now', title: 'Sunset greyline', short: 'Sunset greyline', tone: 'go' });
  assert.match(x.detail, /^Point \d{3}°: .+ far while the sun is low both here and in Southeast Asia\.$/);
  assert.match(pick(brief({ now: dusk }), 'greyline:').detail, /first to the east, where it is already dark\.$/);
  none(brief({ now: dusk, prefs: { bands: ['20m'] } }), 'greyline:');
  none(brief({ now: dusk + 6 * HOUR }), 'greyline:');
});

test('6 m and 2 m: spots beyond the horizon, reports, aurora and ducts', () => {
  const near = { byLat: 40, byLon: -95, exact: true };
  const list = brief({ spots: [spot('W4ABC', 50313, 'United States', [28, -81], { ...near, mode: 'FT8' }), spot('K4XYZ', 50100, 'United States', [33, -84], near)] });
  const x = pick(list, 'vhf:6m');
  is(x, { kind: 'vhf', title: '6 m open to the SE, 1,852 km', short: '6 m to the SE', band: '6m', khz: 50313, proof: 'spotted' });
  assert.match(x.detail, /^Point 127°: W4ABC on 50\.313 FT8 spotted 2 min ago across 1,852 km\. It can end within minutes\.$/);
  none(brief({ spots: [spot('W0ABC', 50313, 'United States', [39, -94], near)] }), 'vhf:');
  none(brief({ spots: [spot('W4ABC', 50260, 'United States', [28, -81], { ...near, mode: 'MSK144' })] }), 'vhf:'); // meteor pings
  is(pick(brief({ reception: reports(KANSAS, [['6m', 27.5, -80, 3, 2]]) }), 'vhf:6m'), { proof: 'heard' });

  const aurora = { space: space({ auroraPower: { north: 90, south: 20, at: NOW } }) };
  is(pick(brief({ here: PLACES.Tromso, ...aurora }), 'vhf:aurora'), { title: 'Aurora: try 6 and 2 m', short: 'Aurora on 6 m', bearing: 0 });
  none(brief(aurora), 'vhf:');
  const tropo = [0, 1, 2, 3].map((h) => ({ t: NOW + h * HOUR, gradient: h === 2 ? -180 : -60 }));
  is(pick(brief({ weather: weather({ tropo }) }), 'vhf:duct'), { start: NOW + 2 * HOUR, end: NOW + 3 * HOUR, when: 'soon', band: '2m' });
});

test('a meteor shower near its peak, and only then', () => {
  const geminids = Date.parse('2026-12-14T04:00:00Z');
  const x = pick(brief({ now: geminids }), 'meteor:');
  is(x, { title: 'Geminid meteors', short: 'Geminid meteors', kind: 'meteor' });
  assert.match(x.detail, /^Try MSK144 on 6 and 2 m: about \d+ meteors an hour at best, near \d\d:\d\dZ\.$/);
  assert.match(pick(brief({ now: geminids, prefs: { modes: ['voice'] } }), 'meteor:').detail, /quick voice contact/);
  none(brief({ now: Date.parse('2026-06-15T04:00:00Z') }), 'meteor:');
});

test('a good moon for the few who can use it', () => {
  is(pick(brief({}), 'moon:eme'), { title: 'Good moon for EME', short: 'Moon for EME', band: '2m', proof: 'scheduled' });
  none(brief({ prefs: { modes: ['voice'] } }), 'moon:');
  none(brief({ now: NOW + 13 * DAY }), 'moon:'); // far and low by then
});

test('parks and summits are counted together, the best one named', () => {
  const park = (call: string, khz: number, at: [number, number], more: Partial<Spot> = {}) => spot(call, khz, 'United States', at, { kind: 'pota', ref: 'US-0001', refName: 'Big Park', exact: true, mode: 'SSB', ...more });
  const spots = [park('W1AAA', 7244, [44, -70]), park('W5AAA', 7190, [31, -98], { t: NOW - 9 * MIN }), park('W7AAA', 14250, [45, -110], { kind: 'sota', t: NOW - 20 * MIN }), park('W9AAA', 7200, [42, -89], { comment: 'QRT' })];
  const x = pick(brief({ forecast: always(25), spots }), 'activator:');
  is(x, { id: 'activator:here', title: '2 parks and 1 summit in reach', short: '2 parks and 1 summit', proof: 'spotted', khz: 7244 });
  assert.match(x.detail, /^Try W1AAA on 7\.244 SSB: 2,225 km at 067°, spotted 2 min ago\. Most are on 40 and 20 m\.$/);
  is(pick(brief({ forecast: always(25), spots: [spots[0]] }), 'activator:'), { title: 'W1AAA on 7.244 SSB' });
  none(brief({ forecast: always(3), spots }), 'activator:');
  none(brief({ forecast: always(25), spots, prefs: { modes: ['cw'] } }), 'activator:');
});

test('a busy net on a band that carries', () => {
  const net = (more: Partial<Net> = {}): Net => ({ id: 'n', name: 'Evening Net', khz: 7185, band: '40m', mode: 'SSB', since: NOW - 30 * MIN, control: 'W0ABC', listeners: 25, ...more });
  is(pick(brief({ forecast: always(25), nets: [net()] }), 'net:'), {
    id: 'net:n', title: 'Evening Net on 7.185', short: 'Evening Net', khz: 7185, detail: 'Check in on SSB: 25 stations are logged in. 40 m should carry well at short range now.' });
  none(brief({ forecast: always(25), nets: [net({ listeners: 4 })] }), 'net:');
  none(brief({ forecast: always(3), nets: [net()] }), 'net:');
});

// ── Sun and weather ─────────────────────────────────────────────────────────

function space(more: Partial<SpaceWeather> = {}): SpaceWeather {
  const period = (h: number, kp: number) => ({ t: NOW + h * HOUR, kp, g: Math.max(0, kp - 4) });
  return {
    sfi: { value: 120, at: NOW }, ssn: null, kp: { value: 3, at: NOW }, ap: null, kpPast: [-24, -21, -18, -15, -12, -9, -6, -3].map((h) => period(h, 1)), kpNext: [0, 3, 6].map((h) => period(h, 2)),
    wind: { speed: null, bz: null, bt: null, at: null }, windPast: [], xray: { flux: 1e-6, cls: 'C1.0', at: NOW }, xrayPast: [], flares: [], chance: { m: [], x: [], proton: [] },
    scales: { r: 0, s: 0, g: 0 }, auroraPower: null, absorbedMhz: 0, ...more,
  };
}

test('a flare is on top by day and a footnote by night', () => {
  const flare = { space: space({ xray: { flux: 6e-5, cls: 'M6.0', at: NOW }, flares: [{ begin: NOW - 20 * MIN, max: NOW - 10 * MIN, end: null, cls: 'M6.2' }], absorbedMhz: 14 }) };
  const day = brief({ here: SYDNEY, forecast: always(25), spots: [bouvet()], ...flare }), night = pick(brief(flare), 'space:blackout');
  assert.equal(day[0].id, 'space:blackout');
  is(day[0], { title: 'M6.2 flare: HF blackout', short: 'HF blackout', tone: 'warn', proof: 'measured' });
  assert.match(day[0].detail, /^Paths in daylight fade up to 14 MHz, usually for an hour or so/);
  assert.ok(night.tone === 'watch' && night.score < 65);
  is(pick(brief({ here: SYDNEY, space: space({ scales: { r: 2, s: null, g: null } }) }), 'space:'), { title: 'HF radio blackout, R2' });
  none(brief({ space: space({ scales: { r: null, s: null, g: null } }) }), 'space:'); // unknown is not zero, and not a storm
});

test('storms: now, ahead in NOAA\'s forecast, or only announced', () => {
  is(pick(brief({ space: space({ kp: { value: 7, at: NOW }, scales: { r: 0, s: 0, g: 3 } }) }), 'space:storm'), { title: 'Geomagnetic storm G3', short: 'Magnetic storm G3', tone: 'warn', when: 'now' });
  is(pick(brief({ space: space({ scales: { r: 0, s: 2, g: 0 } }) }), 'space:radiation'), { title: 'Radiation storm S2', short: 'Radiation storm' });

  const kpNext = [3, 6, 9, 12].map((h) => ({ t: NOW + h * HOUR, kp: h === 6 || h === 9 ? 5.67 : 3, g: h === 6 || h === 9 ? 2 : 0 }));
  const notices = [{ id: 'w', kind: 'watch' as const, issued: NOW - 5 * HOUR, text: 'Minor geomagnetic storm (G1) expected 24 December.' }];
  const ahead = pick(brief({ space: space({ kpNext }), notices }), 'space:storm');
  is(ahead, { start: NOW + 6 * HOUR, end: NOW + 12 * HOUR, title: 'Geomagnetic storm likely', proof: 'forecast', when: 'later' });
  assert.match(ahead.detail, /^Work .+ before it starts: those paths go first\. NOAA expects Kp 6\.$/);
  is(pick(brief({ notices }), 'space:storm'), { start: Date.parse('2026-12-24T00:00Z'), when: 'later' });
  const january = Date.parse('2027-01-01T00:00Z');
  is(pick(brief({ now: january - 2 * HOUR, notices: [{ ...notices[0], issued: january - DAY, text: 'Moderate geomagnetic storm (G2) expected 1 January.' }] }), 'space:storm'), { start: january });
});

test('good news from the sun when it changes what to try', () => {
  is(pick(brief({ space: space({ kp: { value: 0.67, at: NOW } }) }), 'space:quiet'), { title: 'Quiet field: try 160 and 80 m', tone: 'go' });
  is(pick(brief({ here: SYDNEY, space: space({ sfi: { value: 182, at: NOW } }) }), 'space:flux'), { title: 'Solar flux 182: try 10 m', short: 'High solar flux' });
  none(brief({ here: SYDNEY, space: space({ sfi: { value: 182, at: NOW } }), prefs: { bands: ['40m'] } }), 'space:');
});

function weather(more: Partial<LocalWeather> = {}): LocalWeather {
  return { tempC: 5, humidity: null, pressureHpa: null, windKmh: 10, gustKmh: 20, code: 3, hours: [], stormAt: null, gustMax: null, warnings: [], tropo: [], ...more };
}

test('lightning beats everything, wind and ice come close', () => {
  const hours = [0, 1, 2, 3].map((h) => ({ t: NOW + h * HOUR, tempC: 20, gustKmh: 90, rainPct: 80, code: h >= 2 ? 95 : 3 }));
  const list = brief({ forecast: always(25), spots: [bouvet()], weather: weather({ hours, stormAt: NOW + 2 * HOUR, gustMax: { t: NOW + 3 * HOUR, kmh: 95 } }) });
  is(list[0], { id: 'weather:lightning', kind: 'weather', title: 'Thunderstorm likely', short: 'Thunderstorm', start: NOW + 2 * HOUR, end: NOW + 4 * HOUR, tone: 'warn', when: 'soon' });
  assert.equal(list[0].detail, 'Disconnect and ground the antennas before then. It should be over by about 04:26Z.');
  is(pick(list, 'weather:wind'), { title: 'Gusts to 95 km/h', short: 'Gusts 95 km/h', tone: 'warn', start: NOW + 3 * HOUR });
  const official = brief({ weather: weather({ code: 95, warnings: [{ event: 'Severe Thunderstorm Warning', until: NOW + HOUR }, { event: 'Ice Storm Warning', until: null }] }) });
  is(official[0], { title: 'Severe thunderstorm warning', short: 'Severe thunderstorm', start: null, end: NOW + HOUR, score: 100 });
  is(pick(official, 'weather:ice'), { title: 'Ice storm warning' });
  is(pick(brief({ weather: weather({ gustKmh: 80 }), prefs: { units: 'imperial' } }), 'weather:wind'), { title: 'Gusts to 50 mph', when: 'now' });
  none(brief({ weather: weather({ stormAt: NOW + 13 * HOUR, gustMax: { t: NOW, kmh: 60 } }) }), 'weather:');
});

// ── The list as a whole ─────────────────────────────────────────────────────

/** A busy evening: something of nearly everything, seen from anywhere. */
function busy(here: LatLon = KANSAS, now = NOW, more: Scene = {}): Scene {
  const bands: BandId[] = ['160m', '80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'];
  const past = Array.from({ length: 24 }, (_, h) => REGIONS.flatMap((r, i) => bands.filter((_, b) => (b + h + i) % 3 === 0)
    .map((band) => ({ t: Math.floor(now / HOUR - h) * HOUR, band, region: r.id, pairs: 1 + ((h + i) % 9), snr: -18 + 3 * ((h + i) % 9) })))).flat();
  const paths = REGIONS.flatMap((r, i) => bands.filter((_, b) => (b + i) % 4 === 0).map((band): [BandId, number, number, number, number] => [band, r.anchor.lat, r.anchor.lon, 1 + (i % 7), -20 + 2 * i]));
  const spots = Array.from({ length: 400 }, (_, i) => {
    const r = REGIONS[i % REGIONS.length], khz = [1825, 3573, 7035, 10136, 14195, 18100, 21025, 24915, 28495, 50313][i % 10];
    return spot(`X${i % 10}${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (i % 25))}Z`, khz, `Entity number ${i % 90}`, [r.anchor.lat + (i % 5), r.anchor.lon - (i % 7)], {
      id: String(i), t: now - (i % 50) * MIN, rank: i % 4 ? 151 + (i % 180) : 1 + (i % 140), mode: ['CW', 'FT8', 'CW', 'FT8', 'SSB'][i % 5], kind: i % 6 === 0 ? 'pota' : 'dx', refName: 'Park', spotters: 1 + (i % 4),
      byLat: 90 - (i * 7) % 180, byLon: 180 - (i * 13) % 360,
    });
  });
  const shift = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: x.start - NOW + now, end: x.end - NOW + now });
  return {
    here, now, forecast: daylight(now), reception: reports(here, paths, past), spots,
    space: space({ kp: { value: 1, at: now }, sfi: { value: 190, at: now }, auroraPower: { north: 120, south: 120, at: now }, kpNext: [{ t: now + 6 * HOUR, kp: 6, g: 2 }] }),
    notices: [], outlook: [],
    contests: [contest('CQ WW DX Contest, CW', NOW + DAY, 48, { size: 'major' }), contest('A Very Long Contest Name That Never Ends', NOW - HOUR, 3), ...Array.from({ length: 9 }, (_, i) => contest(`Sprint ${i}`, NOW + i * HOUR, 1, { size: 'minor' }))].map(shift),
    dxpeditions: Array.from({ length: 12 }, (_, i) => shift(expedition({ id: `e${i}`, call: `VP${i % 10}X${String.fromCharCode(65 + i)}`, entity: `Island number ${i}`, rank: 5 + 9 * i, start: NOW + (i - 6) * DAY, end: NOW + (i + 3) * DAY, lat: 60 - 11 * i, lon: 33 * i - 180 }))),
    events: [], nets: [{ id: 'n', name: 'Evening Net', khz: 7185, band: '40m', mode: 'SSB', since: now - HOUR, control: 'W0ABC', listeners: 40 }],
    passes: [pass('ISS', 25544, 60, 62), pass('SO-50', 27607, 30, 70), pass('RS-44', 44909, 40, 80, { kind: 'linear', up: '145.935-145.995', down: '435.610-435.670', how: 'SSB and CW, inverting' })]
      .map((p) => ({ ...p, aos: p.aos - NOW + now, tca: p.tca - NOW + now, los: p.los - NOW + now })),
    weather: weather({ stormAt: now + 5 * HOUR, gustMax: { t: now + 6 * HOUR, kmh: 88 } }), ratings: null, ...more,
  };
}

/** What has to be true of any list. */
function check(list: BriefItem[], now: number, what: string) {
  assert.ok(list.length <= 14, `${what}: ${list.length} items`);
  assert.equal(new Set(list.map((x) => x.id)).size, list.length, `${what}: an id twice`);
  assert.deepEqual(list.map((x) => x.score), list.map((x) => x.score).sort((a, b) => b - a), `${what}: best first`);
  for (const x of list) {
    const all = `${what}: ${x.id} | ${x.title} | ${x.short} | ${x.detail}`;
    assert.ok(x.title.length > 2 && x.title.length <= 30, all);
    assert.ok(x.short.length > 2 && x.short.length <= 20, all);
    assert.ok(x.detail.length > 20 && x.detail.length <= 110, all);
    assert.match(x.detail, /^[A-Z].*\.$/, all);
    assert.doesNotMatch(all, /undefined|NaN|null|Infinity|\[object|\s\s|!|…|–|\.\.|\s[.,:]|--/);
    for (const words of [x.title, x.short]) assert.doesNotMatch(words, /\d\d:\d\d|\.$|today|tomorrow/, all);
    assert.ok(Number.isInteger(x.score) && x.score >= 0 && x.score <= 100, all);
    if (x.bearing !== undefined) assert.ok(Number.isInteger(x.bearing) && x.bearing >= 0 && x.bearing < 360, all);
    for (const t of [x.start, x.end]) assert.ok(t === null || (Number.isFinite(t) && Math.abs(t - now) < 60 * DAY), all);
    assert.ok(x.end === null || x.end > now, all);
    assert.ok(x.start === null || x.end === null || x.end > x.start, all);
    if (x.start !== null) assert.equal(x.when, x.start <= now ? 'now' : x.start - now <= 3 * HOUR ? 'soon' : 'later', all);
  }
}

test('a busy evening: fourteen items, no kind more than five, every kind that has something', () => {
  const list = brief(busy()), kinds = new Map<string, number>();
  check(list, NOW, 'Kansas');
  for (const x of list) kinds.set(x.kind, (kinds.get(x.kind) ?? 0) + 1);
  assert.equal(list.length, 14);
  assert.ok(Math.max(...kinds.values()) <= 5, JSON.stringify([...kinds]));
  for (const kind of ['dx', 'opening', 'dxpedition', 'contest', 'satellite', 'activator', 'net', 'space', 'weather']) assert.ok(kinds.has(kind), `${kind} in ${[...kinds.keys()]}`);
  assert.ok(list.some((x) => x.kind === 'opening' && x.when === 'now') && list.some((x) => x.kind === 'opening' && x.when !== 'now'), 'openings for now and for later');
});

test('the same question gets the same answer, in whatever order the data came', () => {
  const scene = busy(), before = JSON.stringify({ ...scene, forecast: null }), list = brief(scene);
  assert.deepEqual(brief(scene), list);
  assert.equal(JSON.stringify({ ...scene, forecast: null }), before, 'the input stays as it was');
  const turned = { ...scene, spots: scene.spots!.toReversed(), contests: scene.contests!.toReversed(), dxpeditions: scene.dxpeditions!.toReversed(), passes: scene.passes!.toReversed(),
    reception: { ...scene.reception!, paths: scene.reception!.paths.toReversed(), past: scene.reception!.past.toReversed() } };
  assert.deepEqual(brief(turned).map((x) => x.id), list.map((x) => x.id));
});

test('a minute later the same things are the same items, at the same times', () => {
  const spots = busy().spots!.map((s) => ({ ...s, t: NOW - (Number(s.id) % 4) * MIN })), one = (now: number) => brief(busy(KANSAS, NOW, { now, spots }));
  let last = one(NOW);
  for (let k = 1; k <= 3; k++) {
    const next = one(NOW + k * MIN), key = (x: BriefItem) => `${x.id} ${x.title} ${x.start} ${x.end}`;
    const changed = next.filter((x) => !last.some((y) => key(y) === key(x)));
    assert.ok(changed.length <= 1, `after ${k} min: ${changed.map(key)}`);
    last = next;
  }
});

test('any place, any hour, any operator: the rules hold', () => {
  const people: Partial<BriefPrefs>[] = [
    {}, { modes: ['voice'], units: 'imperial', timeMode: 'local' }, { modes: ['cw'], bands: ['160m', '80m', '40m'] }, { modes: ['digital'], bands: ['6m', '2m'] },
    { bands: ['60m'], modes: ['cw'] }, { watch: ['X1', 'ENTITY', 'ISLAND NUMBER 3', '???'], bands: ['10m', '15m', '20m'] },
  ];
  for (const [name, here] of Object.entries(PLACES)) for (const h of [0, 7, 13, 19]) {
    const now = NOW + h * HOUR, scene = busy(here, now);
    for (const p of people) {
      const list = brief({ ...scene, prefs: p }), what = `${name} +${h} h ${JSON.stringify(p)}`;
      check(list, now, what);
      for (const x of list) {
        // Space, weather and contests are facts; everything else has to be usable
        if (!p.bands || !x.band || x.kind === 'contest') continue;
        assert.ok(p.bands.includes(x.band), `${what}: ${x.id} on ${x.band}`);
      }
      const wrong = p.modes?.join() !== 'voice' ? undefined : list.find((x) => /FT8|CW\b|MSK144|Q65/.test(`${x.title} ${x.detail}`) && !['satellite', 'contest'].includes(x.kind));
      assert.equal(wrong, undefined, `${what}: not for voice`);
    }
  }
});

test('every part may be missing, or empty, or all of them', () => {
  const scene = busy(), parts = ['forecast', 'reception', 'spots', 'space', 'notices', 'outlook', 'contests', 'dxpeditions', 'events', 'nets', 'passes', 'weather', 'ratings'] as const;
  for (const part of parts) {
    const list = brief({ ...scene, [part]: null });
    check(list, NOW, `without ${part}`);
    assert.ok(list.length >= 10, `without ${part}: ${list.length}`);
  }
  const lists = Object.fromEntries(parts.filter((p) => Array.isArray(scene[p]) || p === 'ratings').map((p) => [p, p === 'ratings' ? null : []]));
  check(brief({ ...scene, ...lists, reception: reports(KANSAS, []) }), NOW, 'empty lists');
  assert.deepEqual(brief({}).map((x) => x.kind), ['moon'], 'only what the sky itself offers');
  check(brief({ forecast: daylight(NOW - 3 * DAY) }), NOW, 'an old forecast');
  none(brief({ forecast: daylight(NOW - 3 * DAY) }), 'opening:');
});

test('one broken row costs its own part, not the list', (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const list = brief(busy(KANSAS, NOW, { dxpeditions: [null as unknown as Dxpedition], nets: [{} as Net] }));
  check(list, NOW, 'broken rows');
  assert.ok(list.length > 8 && list.every((x) => x.kind !== 'dxpedition'));
  assert.ok(said.mock.callCount() >= 1, 'and somebody can find out');
});

test('it is quick', () => {
  const scene = busy(), took = Array.from({ length: 9 }, () => { const t = performance.now(); brief(scene); return performance.now() - t; }).sort((a, b) => a - b);
  assert.ok(took[4] < 150, `${took[4].toFixed(0)} ms`); // about 20 on a desktop computer
});
