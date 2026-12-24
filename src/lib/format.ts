// Numbers into the figures and words people read. 24-hour clock throughout.
//
// "Local" is whatever zone the computer is set to. Date's own getters are used
// for it, not a kept Intl formatter: a formatter stays in the zone it was made
// in, so a page left open on a laptop that travels would go on showing home time.

export type TimeMode = 'utc' | 'local';
export type Units = 'metric' | 'imperial';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Closer than this is "now" */
const NOW = 45_000;
const KM_PER_MILE = 1.609344;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** What a missing or impossible value looks like. */
const NONE = '–';

const two = (n: number): string => String(n).padStart(2, '0');
// `|| 0` because a rounded -0.2 would otherwise print as "-0"
const whole = (n: number): string => (Math.round(n) || 0).toLocaleString('en-US');

/** "14:05Z" or "08:05"; with seconds "14:05:09Z". */
export function time(t: number, mode: TimeMode, seconds = false): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return NONE;
  return mode === 'utc'
    ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${seconds ? `:${two(d.getUTCSeconds())}` : ''}Z`
    : `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`;
}

/** The full hours from one moment to another, by the clock the operator reads: in India those are not the full hours of UTC. */
export function fullHours(from: number, to: number, mode: TimeMode): { t: number; hour: number }[] {
  const out: { t: number; hour: number }[] = [], step = 15 * MIN;
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    const d = new Date(t);
    if ((mode === 'utc' ? d.getUTCMinutes() : d.getMinutes()) === 0) out.push({ t, hour: mode === 'utc' ? d.getUTCHours() : d.getHours() });
  }
  return out;
}

/** The calendar date as a count of days, so that days of 23 and 25 hours count as one. */
const dayNumber = (d: Date, mode: TimeMode): number =>
  (mode === 'utc'
    ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / DAY;

/** "today", "tomorrow", "yesterday", else "Wed 23 Dec". */
export function dayName(t: number, mode: TimeMode, now: number): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return NONE;
  const away = dayNumber(d, mode) - dayNumber(new Date(now), mode);
  if (away === 0) return 'today';
  if (away === 1) return 'tomorrow';
  if (away === -1) return 'yesterday';
  return mode === 'utc'
    ? `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
    : `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The day of something in the past: "23 Dec", and "23 Dec 2025" when that was another year. */
export function date(t: number, mode: TimeMode, now: number): string {
  const d = new Date(t), n = new Date(now), utc = mode === 'utc';
  if (Number.isNaN(d.getTime())) return NONE;
  const year = utc ? d.getUTCFullYear() : d.getFullYear();
  return `${utc ? d.getUTCDate() : d.getDate()} ${MONTHS[utc ? d.getUTCMonth() : d.getMonth()]}${year === (utc ? n.getUTCFullYear() : n.getFullYear()) ? '' : ` ${year}`}`;
}

/** "14:05Z" today, "tomorrow 14:05Z", "Sat 26 Dec 14:05Z". */
export function when(t: number, mode: TimeMode, now: number): string {
  const day = dayName(t, mode, now);
  return day === NONE || day === 'today' ? time(t, mode) : `${day} ${time(t, mode)}`;
}

/** A moment to come, as short as is still clear: "03:00Z" within 18 hours, then "Sat 14:00Z", and from six days on "Sat 2 Jan". */
export function ahead(t: number, mode: TimeMode, now: number): string {
  const d = new Date(t), hour = time(t, mode);
  if (hour === NONE || t - now < 18 * HOUR) return hour;
  const [weekday, day, month] = mode === 'utc' ? [d.getUTCDay(), d.getUTCDate(), d.getUTCMonth()] : [d.getDay(), d.getDate(), d.getMonth()];
  return `${WEEKDAYS[weekday]} ${t - now < 6 * DAY ? hour : `${day} ${MONTHS[month]}`}`;
}

/** A length of time: "25 min", "3 h 10 min", "30 h", "2 days". */
export function span(ms: number): string {
  if (!Number.isFinite(ms)) return NONE;
  const min = Math.round(Math.abs(ms) / MIN);
  if (min < 1) return 'under 1 min';
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  const hours = Math.round(min / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

/** How old something is: "now", "3 min", "2 h 10 min", "5 days". */
export const ago = (ms: number): string => (ms < NOW ? 'now' : span(ms));

/** How far off something is: "now", "in 25 min", "in 2 days". */
export function until(ms: number): string {
  if (ms < NOW) return 'now';
  return Number.isFinite(ms) ? `in ${span(ms)}` : NONE;
}

/** 14195 is "14.195", 14074.5 is "14.0745". */
export const mhz = (khz: number): string =>
  (Number.isFinite(khz) ? (Math.round(khz * 1000) / 1e6).toFixed(6).replace(/0{1,3}$/, '') : NONE);

export function distance(km: number, units: Units): string {
  if (!Number.isFinite(km)) return NONE;
  return units === 'imperial' ? `${whole(km / KM_PER_MILE)} mi` : `${whole(km)} km`;
}

export function speed(kmh: number, units: Units): string {
  if (!Number.isFinite(kmh)) return NONE;
  return units === 'imperial' ? `${whole(kmh / KM_PER_MILE)} mph` : `${whole(kmh)} km/h`;
}

export function temperature(c: number, units: Units): string {
  if (!Number.isFinite(c)) return NONE;
  return units === 'imperial' ? `${whole(c * 1.8 + 32)} °F` : `${whole(c)} °C`;
}

/** A compass direction with three figures: "041°". */
export const heading = (deg: number): string =>
  (Number.isFinite(deg) ? `${String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0')}°` : NONE);

const FLARES = [['X', 1e-4], ['M', 1e-5], ['C', 1e-6], ['B', 1e-7], ['A', 1e-8]] as const;

/**
 * GOES long-channel flux as a flare class: "C2.3", "X1.0", "B9.9". Cut off
 * after one decimal, not rounded, because that is how NOAA labels its flares.
 */
export function xrayClass(wPerM2: number): string {
  if (!Number.isFinite(wPerM2) || wPerM2 < 0) return NONE;
  // NOAA sends single-precision numbers: 2.3e-6 can arrive a hair low
  const flux = wPerM2 * (1 + 1e-7);
  const [letter, base] = FLARES.find(([, b]) => flux >= b) ?? FLARES[4];
  return `${letter}${(Math.floor((flux / base) * 10) / 10).toFixed(1)}`;
}
