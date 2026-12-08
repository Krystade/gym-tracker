import { describe, expect, it } from 'vitest';
import { buildIcs, escapeText, foldLine, parseEvents, utcStamp, type CalEvent } from './ics';

// Synthetic events only.
const STAMP = Date.UTC(2026, 11, 7, 17, 30, 5);
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** The content lines, unfolded (§3.1: a CRLF followed by one space or tab goes). */
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, '').split('\r\n');

describe('escapeText', () => {
  it('escapes backslash, semicolon, comma and newlines, and drops other control characters', () => {
    expect(escapeText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
    expect(escapeText('tab\there\u0007bell')).toBe('tabherebell');
    expect(escapeText('Gym · biceps, triceps behind')).toBe('Gym · biceps\\, triceps behind');
  });
});

describe('foldLine', () => {
  it('leaves a line of 75 octets alone and folds a longer one at 75, continuations starting with a space', () => {
    const l75 = 'S'.repeat(75);
    expect(foldLine(l75)).toBe(l75);
    const folded = foldLine('S'.repeat(200));
    const parts = folded.split('\r\n');
    expect(parts.length).toBe(3);
    for (const p of parts) expect(bytes(p)).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe('S'.repeat(200));
  });
  it('counts octets, not characters, and never splits a UTF-8 character', () => {
    const line = `SUMMARY:${'·'.repeat(60)}`; // · is 2 octets
    const parts = foldLine(line).split('\r\n');
    for (const p of parts) expect(bytes(p)).toBeLessThanOrEqual(75);
    expect(parts.length).toBeGreaterThan(1);
    expect(foldLine(line).replace(/\r\n /g, '')).toBe(line);
    expect(parts.every((p) => !p.includes('�'))).toBe(true);
  });
});

describe('buildIcs', () => {
  const events: CalEvent[] = [
    { kind: 'photo', date: '2026-12-08', at: '18:15', mins: 15, title: 'Progress photo due', alarm: true },
    { kind: 'gym', date: '2026-12-09', at: '23:30', mins: 60, title: 'Gym · biceps, triceps behind' },
  ];
  const ics = buildIcs(events, { stamp: STAMP, uidKey: 'abc123' });

  it('is CRLF throughout, no bare LF or CR, and ends with CRLF', () => {
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(/\r(?!\n)/.test(ics)).toBe(false);
    expect(/(?<!\r)\n/.test(ics)).toBe(false);
    for (const l of ics.split('\r\n')) expect(bytes(l)).toBeLessThanOrEqual(75);
  });
  it('carries the calendar name and the hourly refresh hints', () => {
    const lines = unfold(ics);
    expect(lines.slice(0, 2)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0']);
    expect(lines).toContain('X-WR-CALNAME:Gym');
    expect(lines).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    expect(lines).toContain('X-PUBLISHED-TTL:PT1H');
    expect(lines.some((l) => l.startsWith('PRODID:'))).toBe(true);
    expect(lines.at(-2)).toBe('END:VCALENDAR');
  });
  it('times every event in floating local time (no TZID, no Z), with a UTC DTSTAMP', () => {
    const lines = unfold(ics);
    expect(lines).toContain('DTSTART:20261208T181500');
    expect(lines).toContain('DTEND:20261208T183000');
    // Over midnight: the end is the next day.
    expect(lines).toContain('DTSTART:20261209T233000');
    expect(lines).toContain('DTEND:20261210T003000');
    expect(lines.filter((l) => l.startsWith('DTSTAMP:'))).toEqual(['DTSTAMP:20261207T173005Z', 'DTSTAMP:20261207T173005Z']);
    expect(ics).not.toMatch(/TZID|VALUE=DATE[^-]/);
    expect(utcStamp(STAMP)).toBe('20261207T173005Z');
  });
  it('escapes titles, alarms the photo day at its start, and gives stable UIDs', () => {
    const lines = unfold(ics);
    expect(lines).toContain('SUMMARY:Gym · biceps\\, triceps behind');
    const alarm = lines.slice(lines.indexOf('BEGIN:VALARM'), lines.indexOf('END:VALARM') + 1);
    expect(alarm).toEqual(['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Progress photo due', 'TRIGGER;RELATED=START:PT0S', 'END:VALARM']);
    expect(lines.filter((l) => l === 'BEGIN:VALARM').length).toBe(1);
    expect(lines.filter((l) => l.startsWith('UID:'))).toEqual(['UID:photo-20261208-abc123@gym-tracker', 'UID:gym-20261209-abc123@gym-tracker']);
    expect(buildIcs(events, { stamp: STAMP + 3600e3, uidKey: 'abc123' }).match(/UID:.*/g)).toEqual(ics.match(/UID:.*/g));
    expect(lines.filter((l) => l === 'BEGIN:VEVENT').length).toBe(lines.filter((l) => l === 'END:VEVENT').length);
  });
  it('folds a long title and keeps one event a kind a day', () => {
    const long = buildIcs([{ kind: 'gym', date: '2026-12-09', at: '09:00', mins: 60, title: 'Gym · '.padEnd(80, 'x') }, { kind: 'gym', date: '2026-12-09', at: '10:00', mins: 60, title: 'dup' }], { stamp: STAMP, uidKey: 'k' });
    expect(long).toMatch(/\r\n /);
    expect(unfold(long).filter((l) => l === 'BEGIN:VEVENT').length).toBe(1);
  });
  it('an empty feed is still a valid calendar', () => {
    expect(unfold(buildIcs([], { stamp: STAMP, uidKey: 'k' })).filter((l) => l.startsWith('BEGIN:'))).toEqual(['BEGIN:VCALENDAR']);
  });
});

describe('parseEvents (the Worker reads them as untrusted)', () => {
  it('keeps what is in shape and drops the rest', () => {
    const good = { kind: 'gym', date: '2026-12-09', at: '07:45', mins: 45, title: ' Gym ' };
    const got = parseEvents(JSON.stringify([
      good, { ...good, kind: 'weights' }, { ...good, date: '2026-02-30' }, { ...good, at: '24:00' }, { ...good, mins: 1000 },
      { ...good, mins: 4.5 }, { ...good, title: '' }, { ...good, title: 7 }, null, 'x', { ...good, kind: 'photo', alarm: 'yes' },
    ]));
    expect(got).toEqual([{ kind: 'gym', date: '2026-12-09', at: '07:45', mins: 45, title: 'Gym' }, { kind: 'photo', date: '2026-12-09', at: '07:45', mins: 45, title: 'Gym' }]);
    expect(parseEvents('not json')).toEqual([]);
    expect(parseEvents({ a: 1 })).toEqual([]);
    expect(parseEvents(JSON.stringify([{ ...good, title: 'y'.repeat(500) }]))[0].title.length).toBe(80);
    expect(parseEvents(JSON.stringify(Array(100).fill(good))).length).toBe(40);
  });
});
