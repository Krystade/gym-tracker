// Sunrise and sunset for the calendar feed's photo days (domain/glance): progress photos want daylight (owner, 2026-12-12).
// The place is the phone's time zone's namesake city (IANA zones are named after one), so no location is asked for or stored,
// and nothing about where he is leaves the phone: only the event's time does. A zone not in ZONE_PLACES: no times (null).
// The sunrise equation (Meeus, Astronomical Algorithms, ch. 15, the simplified form NOAA's calculator uses): about a minute
// out at mid latitudes, well inside the margins the photo day keeps (glance.PHOTO_MARGIN).

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J2000 = 2451545;
const UNIX_JD = 2440587.5;

/** Latitude and longitude (east positive) of each zone's namesake city. */
export const ZONE_PLACES: Readonly<Record<string, readonly [number, number]>> = {
  'America/Los_Angeles': [34.05, -118.24], 'America/Tijuana': [32.53, -117.02], 'America/Vancouver': [49.28, -123.12],
  'America/Phoenix': [33.45, -112.07], 'America/Denver': [39.74, -104.99], 'America/Boise': [43.62, -116.2],
  'America/Edmonton': [53.55, -113.49], 'America/Chicago': [41.88, -87.63], 'America/Winnipeg': [49.9, -97.14],
  'America/Mexico_City': [19.43, -99.13], 'America/New_York': [40.71, -74.01], 'America/Detroit': [42.33, -83.05],
  'America/Indiana/Indianapolis': [39.77, -86.16], 'America/Toronto': [43.65, -79.38], 'America/Halifax': [44.65, -63.57],
  'America/Anchorage': [61.22, -149.9], 'Pacific/Honolulu': [21.31, -157.86], 'America/Puerto_Rico': [18.47, -66.11],
  'America/Sao_Paulo': [-23.55, -46.63], 'America/Bogota': [4.71, -74.07], 'America/Lima': [-12.05, -77.04],
  'America/Argentina/Buenos_Aires': [-34.6, -58.38], 'America/Santiago': [-33.45, -70.67],
  'Europe/London': [51.51, -0.13], 'Europe/Dublin': [53.35, -6.26], 'Europe/Lisbon': [38.72, -9.14], 'Europe/Madrid': [40.42, -3.7],
  'Europe/Paris': [48.86, 2.35], 'Europe/Amsterdam': [52.37, 4.9], 'Europe/Brussels': [50.85, 4.35], 'Europe/Berlin': [52.52, 13.4],
  'Europe/Zurich': [47.38, 8.54], 'Europe/Rome': [41.9, 12.5], 'Europe/Vienna': [48.21, 16.37], 'Europe/Stockholm': [59.33, 18.07],
  'Europe/Oslo': [59.91, 10.75], 'Europe/Copenhagen': [55.68, 12.57], 'Europe/Warsaw': [52.23, 21.01], 'Europe/Prague': [50.08, 14.44],
  'Europe/Athens': [37.98, 23.73], 'Europe/Helsinki': [60.17, 24.94], 'Europe/Istanbul': [41.01, 28.98], 'Europe/Kiev': [50.45, 30.52],
  'Europe/Kyiv': [50.45, 30.52], 'Europe/Moscow': [55.76, 37.62], 'Africa/Cairo': [30.04, 31.24], 'Africa/Johannesburg': [-26.2, 28.05],
  'Africa/Lagos': [6.52, 3.38], 'Africa/Nairobi': [-1.29, 36.82], 'Asia/Dubai': [25.2, 55.27], 'Asia/Jerusalem': [31.77, 35.21],
  'Asia/Karachi': [24.86, 67.0], 'Asia/Kolkata': [22.57, 88.36], 'Asia/Calcutta': [22.57, 88.36], 'Asia/Bangkok': [13.76, 100.5],
  'Asia/Ho_Chi_Minh': [10.82, 106.63], 'Asia/Jakarta': [-6.21, 106.85], 'Asia/Singapore': [1.35, 103.82], 'Asia/Kuala_Lumpur': [3.14, 101.69],
  'Asia/Manila': [14.6, 120.98], 'Asia/Hong_Kong': [22.32, 114.17], 'Asia/Shanghai': [31.23, 121.47], 'Asia/Taipei': [25.03, 121.57],
  'Asia/Seoul': [37.57, 126.98], 'Asia/Tokyo': [35.68, 139.69], 'Australia/Perth': [-31.95, 115.86], 'Australia/Adelaide': [-34.93, 138.6],
  'Australia/Brisbane': [-27.47, 153.03], 'Australia/Sydney': [-33.87, 151.21], 'Australia/Melbourne': [-37.81, 144.96],
  'Pacific/Auckland': [-36.85, 174.76],
};

/** Sunrise and sunset on `date` (YYYY-MM-DD) at a place, as epoch ms; null when the sun doesn't rise or set that day. */
export function sunEvents(date: string, lat: number, lon: number): { rise: number; set: number } | null {
  const jd = Date.parse(`${date}T12:00:00Z`) / DAY_MS + UNIX_JD;
  const n = Math.round(jd - J2000 + 0.0008);
  const jStar = n - lon / 360;
  const M = (357.5291 + 0.98560028 * jStar) % 360;
  const C = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
  const L = (M + C + 180 + 102.9372) % 360;
  const transit = J2000 + jStar + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * L * RAD);
  const sinD = Math.sin(L * RAD) * Math.sin(23.4397 * RAD);
  const cosD = Math.cos(Math.asin(sinD));
  // −0.833°: refraction and the sun's radius, so "set" is the top edge going under.
  const cosW = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) / (Math.cos(lat * RAD) * cosD);
  if (!(cosW >= -1 && cosW <= 1)) return null;
  const w = Math.acos(cosW) / RAD / 360;
  const ms = (j: number) => (j - UNIX_JD) * DAY_MS;
  return { rise: ms(transit - w), set: ms(transit + w) };
}

const fmt = new Map<string, Intl.DateTimeFormat>();
/** Minutes after local midnight in `tz` of an instant, and the local date. */
function wall(ms: number, tz: string): { date: string; min: number } {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, (f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })));
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { date: `${o.year}-${o.month}-${o.day}`, min: (Number(o.hour) % 24) * 60 + Number(o.minute) };
}

/**
 * Sunrise and sunset on `date` in the time zone `tz`, minutes after local midnight (daylight saving included), at the zone's
 * namesake city; null for a zone not in ZONE_PLACES, a day the sun doesn't rise and set, or one that crosses local midnight.
 */
export function localSun(date: string, tz: string): { rise: number; set: number } | null {
  const place = ZONE_PLACES[tz];
  if (!place) return null;
  const s = sunEvents(date, place[0], place[1]);
  if (!s) return null;
  const rise = wall(s.rise, tz), set = wall(s.set, tz);
  return rise.date === date && set.date === date && rise.min < set.min ? { rise: rise.min, set: set.min } : null;
}
