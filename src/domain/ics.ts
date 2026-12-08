// The calendar feed (opt-in, More › Notifications): what the phone publishes (CalEvent[]) and the iCalendar text the Worker
// serves from it (worker/src/cal.ts). RFC 5545: CRLF line ends, lines folded at 75 octets, TEXT escaped (§3.3.11).
// Times are floating local times (§3.3.5 form 1, no TZID and no Z): the phone works them out in its own zone and the
// iPhone shows them in its zone, so there is no VTIMEZONE to carry. DTSTAMP is UTC, as §3.8.7.2 requires.
// Titles only: no weights, reps, body weight or photos ever reach here.

export type CalKind = 'photo' | 'gym';
export interface CalEvent {
  kind: CalKind;
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** Local start, HH:MM (24 h). */
  at: string;
  /** Length in minutes. */
  mins: number;
  title: string;
  /** An alert at the start (the photo day's). */
  alarm?: boolean;
}

export const CAL_NAME = 'Gym';
/** How far ahead the feed reaches, in days (today included). */
export const CAL_DAYS = 14;
export const MAX_EVENTS = 40;
export const MAX_TITLE = 80;
/** The published events' JSON, at most (firestore.rules holds the document to it too). */
export const MAX_EVENTS_JSON = 8000;
/** A feed's token: base64url, 22 to 64 characters (the app makes 32: 192 random bits). */
export const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** TEXT escaping (§3.3.11): backslash, semicolon, comma, and newlines as \n. Other control characters are dropped. */
export function escapeText(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

const utf8 = new TextEncoder();
/**
 * One content line folded (§3.1): no line longer than 75 octets before its CRLF, each continuation starting with one space,
 * and never inside a UTF-8 character.
 */
export function foldLine(line: string): string {
  if (utf8.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '', n = 0, limit = 75;
  for (const ch of line) {
    const b = utf8.encode(ch).length;
    if (n + b > limit) { out.push(cur); cur = ' '; n = 1; limit = 75; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** A floating local date-time: 20261207T090000. `mins` after the date's midnight may run past it (an event over midnight). */
function floating(date: string, mins: number): string {
  const [, y, m, d] = DATE_RE.exec(date)!;
  const t = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)) + mins * 60_000);
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`;
}
/** A UTC date-time: 20261207T170000Z. */
export function utcStamp(ms: number): string {
  const t = new Date(ms);
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}Z`;
}
const minsOf = (at: string) => { const [, h, m] = TIME_RE.exec(at)!; return Number(h) * 60 + Number(m); };

/**
 * The feed. `stamp`: when the events were published (DTSTAMP, the same on every fetch till the next publish). `uidKey`: a
 * per-feed key for the UIDs (the Worker's hash of the token), so a UID stays the same across fetches and publishes.
 */
export function buildIcs(events: readonly CalEvent[], o: { stamp: number; uidKey: string }): string {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gym Tracker//Calendar feed//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(CAL_NAME)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  const stamp = utcStamp(o.stamp);
  const seen = new Set<string>();
  for (const e of events) {
    // One event a kind a day: a stable UID is the kind and the date.
    const uid = `${e.kind}-${e.date.replace(/-/g, '')}-${o.uidKey}@gym-tracker`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    const start = minsOf(e.at);
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`, `DTSTART:${floating(e.date, start)}`, `DTEND:${floating(e.date, start + e.mins)}`,
      `SUMMARY:${escapeText(e.title)}`);
    if (e.alarm) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.title)}`, 'TRIGGER;RELATED=START:PT0S', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

const validDate = (s: string) => {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.getUTCFullYear() === Number(m[1]) && t.getUTCMonth() === Number(m[2]) - 1 && t.getUTCDate() === Number(m[3]);
};

/** The published events read as untrusted (the Worker's side): whatever isn't in shape is dropped, titles cut to MAX_TITLE. */
export function parseEvents(json: unknown): CalEvent[] {
  let raw: unknown = json;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(raw)) return [];
  const out: CalEvent[] = [];
  for (const x of raw.slice(0, MAX_EVENTS)) {
    if (!x || typeof x !== 'object') continue;
    const e = x as Record<string, unknown>;
    if ((e.kind !== 'photo' && e.kind !== 'gym') || typeof e.date !== 'string' || !validDate(e.date) || typeof e.at !== 'string' || !TIME_RE.test(e.at)) continue;
    if (typeof e.mins !== 'number' || !Number.isInteger(e.mins) || e.mins < 5 || e.mins > 300) continue;
    if (typeof e.title !== 'string' || !e.title.trim()) continue;
    out.push({ kind: e.kind, date: e.date, at: e.at, mins: e.mins, title: [...e.title.trim()].slice(0, MAX_TITLE).join(''), ...(e.alarm === true && { alarm: true }) });
  }
  return out;
}
