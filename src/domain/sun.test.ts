import { describe, expect, it } from 'vitest';
import { localSun, sunEvents, ZONE_PLACES } from './sun';

// Reference times: timeanddate.com's monthly sun tables for each city (fetched 2026-12-12), local time, daylight saving applied.
const m = (h: number, mm: number) => h * 60 + mm;

describe('localSun', () => {
  it('matches published sunrise and sunset within 3 minutes, daylight saving and the southern summer included', () => {
    const cases: [string, string, number, number][] = [
      ['America/Los_Angeles', '2026-12-12', m(6, 49), m(16, 44)],
      ['America/Los_Angeles', '2026-12-21', m(6, 54), m(16, 47)],
      ['America/Los_Angeles', '2026-06-21', m(5, 42), m(20, 7)],
      ['Europe/London', '2026-07-01', m(4, 47), m(21, 20)],
      ['Australia/Sydney', '2027-01-15', m(5, 59), m(20, 9)],
    ];
    for (const [tz, date, rise, set] of cases) {
      const s = localSun(date, tz)!;
      expect(s, `${tz} ${date}`).not.toBeNull();
      expect(Math.abs(s.rise - rise), `${tz} ${date} rise ${s.rise}`).toBeLessThanOrEqual(3);
      expect(Math.abs(s.set - set), `${tz} ${date} set ${s.set}`).toBeLessThanOrEqual(3);
    }
  });
  it('no times for a zone with no place, or where the sun stays up or down', () => {
    expect(localSun('2026-12-12', 'UTC')).toBeNull();
    expect(localSun('2026-12-12', 'Nowhere/Here')).toBeNull();
    expect(sunEvents('2026-06-21', 78, 15)).toBeNull(); // Svalbard, midnight sun
    expect(sunEvents('2026-12-21', 78, 15)).toBeNull(); // polar night
  });
  it('every place is a real latitude and longitude', () => {
    for (const [lat, lon] of Object.values(ZONE_PLACES)) {
      expect(Math.abs(lat)).toBeLessThan(70);
      expect(Math.abs(lon)).toBeLessThanOrEqual(180);
    }
  });
});
