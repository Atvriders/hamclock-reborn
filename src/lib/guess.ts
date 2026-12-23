// A first guess at where somebody is, from the time zone their device is set to.
// Good enough to make the very first screen about their part of the world,
// without asking for permission or telling anyone.
import type { LatLon } from '../data/types.ts';

const ZONES: Record<string, [number, number]> = {
  'America/New_York': [40.7, -76], 'America/Detroit': [42.3, -83.1], 'America/Chicago': [39.5, -92], 'America/Denver': [39.7, -105],
  'America/Phoenix': [33.4, -112], 'America/Los_Angeles': [37, -120], 'America/Anchorage': [61.2, -149.9], 'Pacific/Honolulu': [21.3, -157.9],
  'America/Toronto': [43.7, -79.4], 'America/Winnipeg': [49.9, -97.1], 'America/Edmonton': [53.5, -113.5], 'America/Vancouver': [49.3, -123.1], 'America/Halifax': [44.6, -63.6],
  'America/Mexico_City': [19.4, -99.1], 'America/Puerto_Rico': [18.4, -66.1], 'America/Bogota': [4.7, -74.1], 'America/Lima': [-12, -77], 'America/Santiago': [-33.4, -70.7],
  'America/Sao_Paulo': [-23.5, -46.6], 'America/Argentina/Buenos_Aires': [-34.6, -58.4], 'America/Caracas': [10.5, -66.9],
  'Europe/London': [52.5, -1.5], 'Europe/Dublin': [53.3, -6.3], 'Europe/Lisbon': [38.7, -9.1], 'Europe/Madrid': [40.4, -3.7], 'Europe/Paris': [47.5, 2.5], 'Europe/Brussels': [50.8, 4.4],
  'Europe/Amsterdam': [52.2, 5.3], 'Europe/Berlin': [51, 10], 'Europe/Zurich': [47.1, 8.2], 'Europe/Rome': [42.5, 12.5], 'Europe/Vienna': [47.8, 14.5], 'Europe/Prague': [50, 14.5],
  'Europe/Warsaw': [52, 19.5], 'Europe/Stockholm': [59.3, 16], 'Europe/Oslo': [60, 10.7], 'Europe/Copenhagen': [55.7, 11.5], 'Europe/Helsinki': [61, 25], 'Europe/Athens': [38, 23.7],
  'Europe/Budapest': [47.3, 19], 'Europe/Bucharest': [45, 25.5], 'Europe/Sofia': [42.7, 23.3], 'Europe/Belgrade': [44.8, 20.5], 'Europe/Kiev': [50.4, 30.5], 'Europe/Kyiv': [50.4, 30.5],
  'Europe/Moscow': [55.7, 37.6], 'Europe/Istanbul': [41, 29], 'Asia/Jerusalem': [31.8, 35], 'Asia/Dubai': [25, 55.2], 'Asia/Kolkata': [22, 78], 'Asia/Calcutta': [22, 78],
  'Asia/Bangkok': [13.8, 100.5], 'Asia/Jakarta': [-6.2, 106.8], 'Asia/Singapore': [1.4, 103.8], 'Asia/Manila': [14.6, 121], 'Asia/Hong_Kong': [22.3, 114.2], 'Asia/Taipei': [25, 121.5],
  'Asia/Shanghai': [31.2, 117], 'Asia/Seoul': [37.5, 127], 'Asia/Tokyo': [35.7, 139.5],
  'Australia/Sydney': [-33.9, 150.5], 'Australia/Melbourne': [-37.5, 145], 'Australia/Brisbane': [-27.5, 153], 'Australia/Adelaide': [-34.9, 138.6], 'Australia/Perth': [-31.9, 116],
  'Pacific/Auckland': [-38, 175.5], 'Africa/Johannesburg': [-27, 28], 'Africa/Cairo': [30, 31.2], 'Africa/Nairobi': [-1.3, 36.8], 'Africa/Lagos': [6.5, 3.4],
};
const SOUTH = /^(Australia|Antarctica|Africa\/(Johannesburg|Maputo|Harare|Windhoek|Gaborone|Lusaka)|America\/(Argentina|Santiago|Sao_Paulo|Montevideo|Asuncion|La_Paz)|Pacific\/(Auckland|Fiji|Tongatapu|Chatham))/;

/** @param offsetMin  minutes east of UTC in winter-summer average, as the device reports it */
export function guessPlace(zone: string | undefined, offsetMin: number): LatLon {
  const known = zone ? ZONES[zone] : undefined;
  if (known) return { lat: known[0], lon: known[1] };
  return { lat: SOUTH.test(zone ?? '') ? -33 : 42, lon: Math.max(-175, Math.min(179, offsetMin / 4)) };
}
