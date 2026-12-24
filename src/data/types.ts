// The contract between the server (server/src/feeds/*) and the screen (src/*).
// Both sides are written against this file. Times are epoch milliseconds unless
// a name ends in `Iso`. Distances are km, frequencies are kHz, angles degrees.
// Anything a source might not give us is `| null`: a blank is honest, a made-up
// zero is not.

export type BandId =
  | '160m' | '80m' | '60m' | '40m' | '30m' | '20m' | '17m' | '15m' | '12m' | '10m' | '6m' | '2m';

export type RegionId =
  | 'car' | 'nae' | 'nac' | 'naw' | 'sa' | 'euw' | 'eue' | 'me' | 'afn' | 'afs'
  | 'ins' | 'sea' | 'jas' | 'cas' | 'aus' | 'nzp' | 'pac';

export interface LatLon { lat: number; lon: number }

/** Something we fetched from somebody else, with the honesty attached. */
export interface Feed<T> {
  /** last good data; survives failed refreshes, so check `at` */
  data: T | null;
  /** when `data` was fetched, null if never */
  at: number | null;
  /** how long after `at` it still counts as current */
  freshMs: number;
  /** short plain reason if the newest attempt failed, else null */
  error: string | null;
  /** who to credit, e.g. "NOAA SWPC" */
  source: string;
}

// ── GET /api/v2/now ─────────────────────────────────────────────────────────
// Everything small and the same for every visitor.

export interface NowBundle {
  /** server clock */
  now: number;
  space: Feed<SpaceWeather>;
  outlook: Feed<OutlookDay[]>;
  notices: Feed<SpaceNotice[]>;
  ratings: Feed<BandRatings>;
  aurora: Feed<Aurora>;
  contests: Feed<Contest[]>;
  dxpeditions: Feed<Dxpedition[]>;
  events: Feed<SkyEvent[]>;
  nets: Feed<Net[]>;
  /** nets to expect in the next 24 hours, soonest first */
  netsAhead: Feed<NetAhead[]>;
}

export interface SpaceWeather {
  /** 10.7 cm solar flux, newest observed value */
  sfi: Reading | null;
  /** daily sunspot number, newest day */
  ssn: Reading | null;
  /** planetary K, newest estimate */
  kp: Reading | null;
  /** planetary A for the latest full day */
  ap: Reading | null;
  /** observed 3-hour Kp, oldest first, about the last 3 days; t = start of the period */
  kpPast: { t: number; kp: number }[];
  /** predicted 3-hour Kp, oldest first, about the next 3 days; g = NOAA storm level 0-5 */
  kpNext: { t: number; kp: number; g: number }[];
  wind: { speed: number | null; bz: number | null; bt: number | null; at: number | null };
  /** our own samples of the solar wind, oldest first, up to 24 h */
  windPast: { t: number; speed: number | null; bz: number | null }[];
  /** GOES long-channel X-rays: W/m2 and class like "C2.3" */
  xray: { flux: number; cls: string; at: number } | null;
  /** last 24 h, oldest first, 5-minute maxima: [epoch ms, W/m2] */
  xrayPast: [number, number][];
  /** flares of the last 24 h, newest first, C-class and up plus the largest one of the day */
  flares: { begin: number; max: number; end: number | null; cls: string }[];
  /** percent chance for the next three days, index 0 = today (UTC) */
  chance: { m: number[]; x: number[]; proton: number[] };
  /** NOAA scales right now, 0-5: radio blackout, radiation storm, geomagnetic storm; null = unknown */
  scales: { r: number | null; s: number | null; g: number | null };
  /** hemispheric auroral power in GW, NOAA nowcast */
  auroraPower: { north: number; south: number; at: number } | null;
  /** highest frequency (MHz) absorbed anywhere right now, from D-RAP; 0-3 is a quiet day */
  absorbedMhz: number | null;
}

export interface Reading { value: number; at: number }

/** NOAA 27-day outlook, oldest first, starting today (UTC) */
export interface OutlookDay { day: number; sfi: number; ap: number; kp: number }

/** NOAA watches, warnings and alerts, newest first, last 48 h only */
export interface SpaceNotice {
  id: string;
  kind: 'watch' | 'warning' | 'alert' | 'summary';
  issued: number;
  /** one plain sentence, e.g. "Minor geomagnetic storm (G1) expected 24 December." */
  text: string;
}

/** HamQSL's well-known day/night ratings by N0NBH */
export interface BandRatings {
  day: Partial<Record<BandId, Rating>>;
  night: Partial<Record<BandId, Rating>>;
  noise: string | null;
  /** VHF lines, e.g. { name: "E-Skip North America", state: "Band Closed" } */
  vhf: { name: string; state: string }[];
}
export type Rating = 'Good' | 'Fair' | 'Poor';

/** NOAA OVATION aurora chance, thinned to a grid. Row 0 = lat0, column 0 = lon0. */
export interface Aurora {
  at: number;
  lat0: number; lon0: number; dLat: number; dLon: number; rows: number; cols: number;
  /** base64 of rows*cols bytes, percent chance 0-100 */
  pct: string;
}

export interface Contest {
  id: string;
  name: string;
  start: number;
  end: number;
  /** what the calendar says it uses; empty when unknown */
  modes: ('CW' | 'SSB' | 'RTTY' | 'Digital' | 'FM')[];
  /** weekly mini-contests and club sprints are `minor`; the big ones are what people plan for */
  size: 'major' | 'normal' | 'minor';
  url: string | null;
}

export interface Dxpedition {
  id: string;
  call: string;
  entity: string;
  dxcc: number | null;
  /** Club Log most-wanted rank, 1 = rarest */
  rank: number | null;
  start: number;
  /** end of the last day */
  end: number;
  lat: number | null;
  lon: number | null;
  region: RegionId | null;
  /** bands and modes and notes as announced */
  notes: string;
  qsl: string | null;
}

export interface SkyEvent {
  id: string;
  kind: 'meteor' | 'ariss' | 'satellite';
  name: string;
  start: number;
  end: number;
  notes: string;
}

export interface Net {
  id: string;
  name: string;
  khz: number;
  band: BandId | null;
  mode: string;
  since: number;
  control: string;
  listeners: number;
}

/** A net to expect in the next 24 hours, going by the past week. */
export interface NetAhead {
  id: string;
  name: string;
  khz: number;
  band: BandId | null;
  mode: string;
  /** when its list should open, usually some minutes before the net itself */
  start: number;
  /** on how many of the past seven days it met at this hour; 1 means a week ago today */
  days: number;
}

// ── GET /api/v2/spots ───────────────────────────────────────────────────────

export interface SpotsBundle {
  now: number;
  /** newest first, at most 400, no older than 60 min, one entry per call+band+mode+kind */
  spots: Feed<Spot[]>;
}

export type SpotKind = 'dx' | 'pota' | 'sota' | 'wwff' | 'other';

export interface Spot {
  id: string;
  kind: SpotKind;
  call: string;
  khz: number;
  band: BandId | null;
  mode: string | null;
  /** true when the mode was inferred from the band plan, not stated by the spotter */
  modeGuessed: boolean;
  t: number;
  entity: string | null;
  dxcc: number | null;
  /** Club Log most-wanted rank, 1 = rarest, null = unknown */
  rank: number | null;
  region: RegionId | null;
  lat: number | null;
  lon: number | null;
  /** false when lat/lon is only the middle of the country */
  exact: boolean;
  /** who spotted it, and roughly where they are */
  by: string | null;
  byLat: number | null;
  byLon: number | null;
  /** how many different spotters reported it in the window */
  spotters: number;
  /** park / summit code and name for activators */
  ref: string | null;
  refName: string | null;
  comment: string;
}

// ── GET /api/v2/reception?lat=&lon= ─────────────────────────────────────────
// Who is really hearing whom around the visitor. From WSPR: automatic beacons
// with known power, so signal reports can be scaled to a 100 W station.

export interface Reception {
  lat: number; lon: number;
  /** how far around the visitor we had to look to find enough stations */
  radiusKm: number;
  /** length of the `paths` window */
  minutes: number;
  paths: ReceptionPath[];
  /** the last 24 whole hours; t = start of the hour. Only hours/bands/regions with reports. */
  past: { t: number; band: BandId; region: RegionId; pairs: number; snr: number }[];
}

export interface ReceptionPath {
  band: BandId;
  /** centre of the 5 x 10 degree square at the far end */
  lat: number; lon: number;
  region: RegionId;
  km: number;
  reports: number;
  /** different transmitter-receiver pairs: 1 could be a fluke, 5 is an opening */
  pairs: number;
  /** good-quarter signal-to-noise in dB (2.5 kHz), scaled to 100 W */
  snr: number;
  /** out = they hear stations near you, in = stations near you hear them */
  dir: 'out' | 'in' | 'both';
}

// ── GET /api/v2/forecast ────────────────────────────────────────────────────
// KC2G's assimilated ionosphere for now and each of the next 24 hours, gridded.

export interface ForecastGrid {
  /** MUF for a 3000 km hop, MHz; hours[0] is "now" */
  muf: PackedGrid;
  /** M(3000) factor = MUF / foF2 */
  m: PackedGrid;
  /** effective sunspot number behind the forecast */
  ssn: number;
}

/** Layers of a lat/lon grid as text, one character per cell (see src/lib/grid.ts). */
export interface PackedGrid {
  /** time of each layer, epoch ms, ascending */
  hours: number[];
  /** row 0 = lat0 (south), column 0 = lon0; columns wrap round the world */
  lat0: number; lon0: number; dLat: number; dLon: number; rows: number; cols: number;
  /** the scale is logarithmic from lo to hi */
  lo: number; hi: number;
  cells: string;
}

// ── GET /api/v2/sats ────────────────────────────────────────────────────────

export interface SatInfo {
  name: string;
  norad: number;
  /** plain name people use, e.g. "ISS", "SO-50" */
  label: string;
  kind: 'fm' | 'linear' | 'digital';
  line1: string; line2: string;
  /** MHz text ready to show, e.g. "145.850" or "145.935-145.995"; null if none */
  up: string | null;
  down: string | null;
  /** e.g. "FM, 67 Hz tone" or "USB, inverting" */
  how: string;
  /** reports of hearing it in the last 24 h (AMSAT status page); null = no information */
  heard24h: number | null;
}

// ── GET /api/v2/weather?lat=&lon= ───────────────────────────────────────────

export interface LocalWeather {
  tempC: number | null;
  humidity: number | null;
  pressureHpa: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  /** WMO weather code */
  code: number | null;
  /** next 24 h, hourly */
  hours: { t: number; tempC: number | null; gustKmh: number | null; rainPct: number | null; code: number | null }[];
  /** first hour a thunderstorm is forecast in the next 24 h */
  stormAt: number | null;
  /** strongest gust in the next 24 h */
  gustMax: { t: number; kmh: number } | null;
  /** official warnings where a free service exists (US: NWS); most serious first */
  warnings: { event: string; until: number | null }[];
  /**
   * Hourly for the next 24 h: steepest drop of radio refractivity in the lowest
   * 1500 m, N-units per km. Normal air is about -40; below -79 VHF and up bends
   * further than usual, below -157 it is trapped in a duct.
   */
  tropo: { t: number; gradient: number }[];
}

// ── GET /api/v2/status ──────────────────────────────────────────────────────

export interface FeedStatus {
  key: string;
  source: string;
  at: number | null;
  fresh: boolean;
  error: string | null;
  everyMs: number;
}

// ── POST /api/v2/log and /api/v2/logbook ────────────────────────────────────
// The operator's own logbook at QRZ.com. Its key goes along with every question.

export interface Contact {
  id: string;
  call: string;
  /** when it began; midnight when the log knows only the day */
  t: number;
  /** as logs write it, "20m" or "70cm": also bands the rest of the screen doesn't know */
  band: string | null;
  khz: number | null;
  /** by the name people use: FT4, not MFSK */
  mode: string | null;
  group: ModeGroup | null;
  /** the reports as text: "59", "-12" */
  sent: string | null;
  rcvd: string | null;
  name: string | null;
  qth: string | null;
  entity: string | null;
  lat: number | null;
  lon: number | null;
  /** false when lat/lon is only the middle of the state or country */
  exact: boolean;
  /** by QRZ, LoTW or card */
  confirmed: boolean;
}

export interface LogPage {
  contacts: Contact[];
  /** QRZ's highest number among them; when there is `more`, go on after it */
  last: number | null;
  more: boolean;
  /** how many there are altogether, if QRZ says so */
  total: number | null;
}

/** What QRZ says about the whole logbook. */
export interface LogBook { call: string | null; contacts: number | null; confirmed: number | null; countries: number | null }

// ── GET /api/callsign/:call ─────────────────────────────────────────────────

export interface CallsignInfo {
  callsign: string;
  grid: string | null;
  lat: number | null;
  lng: number | null;
  name: string | null;
  country: string | null;
  /** 'callook' | 'hamdb' = the licence address; 'prefix' = middle of the country */
  source: string | null;
}

// ── Computed on the screen (src/lib) ────────────────────────────────────────

/** How a band looks on a path at a given time, from the forecast alone. */
export type Openness = 'best' | 'open' | 'maybe' | 'closed';

/** What measured signals would support with 100 W and a simple antenna. */
export type Grade = 'voice' | 'cw' | 'digital';

/** What the operator uses; the brief only suggests things they can do. */
export type ModeGroup = 'voice' | 'cw' | 'digital';

/** Measured reception between around here and one region on one band. */
export interface Heard {
  band: BandId;
  region: RegionId;
  /** different transmitter-receiver pairs */
  pairs: number;
  /** best square's signal, dB in 2.5 kHz scaled to 100 W */
  snr: number;
  grade: Grade;
  dir: 'out' | 'in' | 'both';
  /** the strongest square, for a heading; null in the hourly history */
  to: LatLon | null;
}

/** One satellite pass over the station. */
export interface Pass {
  norad: number;
  label: string;
  kind: SatInfo['kind'];
  up: string | null;
  down: string | null;
  how: string;
  heard24h: number | null;
  /** rise, highest point, set */
  aos: number; tca: number; los: number;
  /** degrees above the horizon at the highest point */
  maxEl: number;
  /** compass directions at rise, highest point, set */
  aosAz: number; tcaAz: number; losAz: number;
}

export type PanelId =
  | 'map' | 'brief' | 'bands' | 'planner' | 'dx' | 'dxpeditions' | 'activators' | 'contests'
  | 'nets' | 'space' | 'xray' | 'outlook' | 'satellites' | 'greyline' | 'beacons' | 'moon'
  | 'weather' | 'sun' | 'vhf' | 'log';

export interface BriefItem {
  /** stable while it's the same opportunity, so the list doesn't jump about */
  id: string;
  kind:
    | 'opening' | 'closing' | 'dx' | 'dxpedition' | 'contest' | 'satellite' | 'greyline'
    | 'activator' | 'vhf' | 'space' | 'weather' | 'moon' | 'meteor' | 'net';
  /** now = act on it now; soon = within 3 h; later = within 24 h (7 days for contests and DXpeditions) */
  when: 'now' | 'soon' | 'later';
  start: number | null;
  end: number | null;
  /** short and concrete, at most 30 characters, without the time: "20 m to Western Europe" */
  title: string;
  /** two to four words for the timeline, at most 20 characters, without the time: "15 m N. Africa", "ISS 62° high" */
  short: string;
  /** one plain sentence with the reason and what to do */
  detail: string;
  /** what backs it up */
  proof: 'heard' | 'spotted' | 'forecast' | 'scheduled' | 'measured';
  tone: 'go' | 'watch' | 'warn';
  score: number;
  band?: BandId;
  region?: RegionId;
  khz?: number;
  mode?: string;
  /** beam heading from the station */
  bearing?: number;
  to?: LatLon;
  /** panel that shows more about it */
  panel?: PanelId;
}
