import { machineFor, readCardio } from './cardio';
import { resolveLift } from './lifts';
import type { CardioData } from './types';
import { nameKey, nameSimilarity, normalizeName, setId } from './ids';

export { nameKey, nameSimilarity };
import { sameExercise } from './stats';
import type { Flag, Region, SetEntry } from './types';

// Reads a free-text workout log as typed in a notes app. Generic rules only: personal name mappings live on the device.

export interface NoteSet { weight: number; reps: number | null; flags: Flag[]; note?: string; rir?: number; painRegion?: Region; cardio?: CardioData }

// weight×reps[×sets]: "-" = assisted, "bw" = bodyweight, "45s" = a pair of 45s, "40s" after reps = seconds, "?" = unsure.
const SET_RE = /(?<![\w.:])(-)?(bw|\d+(?:\.\d+)?)(s)?\s*[x×*]\s*(\d+)?(s)?(?:\s*[x×*]\s*(\d+)(?!\s*s\b))?(\?)?(?![\w.])/gi;
// "3x10 @ 135": sets × reps at a weight.
const AT_RE = /(?<![\w.])(\d{1,2})\s*[x×*]\s*(\d{1,3})\s*@\s*(\d{2,}(?:\.\d+)?)\s*(?:lbs?\b)?/gi; // "@2" alone is RIR, so a weight has 2+ digits
// ", 8, 7" or "/8/7" right after a set: more sets at that weight (not RIR, seconds or another weight×reps).
const MORE_RE = /^\s*[,/]\s*(\d{1,3})(?![\d.]|\s*[x×*]|\s*(?:rir|rpe|s\b|secs?\b|min|lbs?\b|kg|%|sets?\b|reps?\b))/i;
// Hold exercises also take a bare duration: "45s", "30 sec", "1:05".
const HOLD_RE = /(?<![\w.:])(?:(\d+)\s*(?:s|secs?|seconds)\b|(\d+):([0-5]\d)(?!\d))/gi;

const PAIN_RE = /\b(pain|painful|hurt|hurts|hurting|discomfort|elbow)\b/i;
// "No elbow pain", "didn't hurt", "pain-free": a clause that names pain only to deny it isn't pain (item 08).
const NEGATED_RE = /\b(no|not|never|without|zero)\b|n['’]t\b/i;
const PAIN_FREE_RE = /\b(pain|hurt)[- ]?free\b/i;
/** The note's clauses that say something hurt: a pain word with no denial before it in its clause. */
const painClauses = (note: string): string[] => note.split(/[.;,!?]|\bbut\b/i).filter((c) => {
  const m = PAIN_RE.exec(c);
  return !!m && !PAIN_FREE_RE.test(c) && !NEGATED_RE.test(c.slice(0, m.index));
});
const UNSURE_RE = /\b(unsure|idk|not sure)\b/i;
const WARMUP_RE = /\(?\b(?:wu|warm[- ]?ups?)\b\)?/gi;
const RIR_RE = /(\d)\s*(?:-\s*\d\s*)?rir\b|\brir\s*(\d)|@\s*(\d)(?!\d)/i;
// Most specific first: "lower back" before a bare "back".
const REGION_RES: [RegExp, Region][] = [
  [/\belbows?\b/i, 'elbow'], [/\b(lower back|back|spine|lumbar)\b/i, 'lower back'],
  [/\bshoulders?\b/i, 'shoulder'], [/\bwrists?\b/i, 'wrist'], [/\bknees?\b/i, 'knee'], [/\bhips?\b|\bgroin\b/i, 'hip'],
];

const tidy = (s: string) => s.replace(/^[\s,;.&]+|[\s,;.&]+$/g, '').replace(/^and\b\s*|\s*\band$/gi, '').trim();

interface Token { start: number; end: number; sets: NoteSet[] }

function tokens(text: string, hold: boolean): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(AT_RE)) {
    const n = Number(m[1]), reps = Number(m[2]), weight = Number(m[3]);
    const flags: Flag[] = [...(hold ? ['hold' as const] : []), ...(weight === 0 ? ['bodyweight' as const] : [])];
    out.push({ start: m.index, end: m.index + m[0].length, sets: Array.from({ length: Math.max(1, n) }, () => ({ weight, reps, flags: [...flags] })) });
  }
  for (const m of text.matchAll(SET_RE)) {
    if (out.some((t) => m.index < t.end && m.index + m[0].length > t.start)) continue;
    const [, minus, w, , repsRaw, secs, count, unsure] = m;
    const assisted = !!minus;
    const weight = assisted || /^bw$/i.test(w) ? 0 : Number(w);
    const reps = repsRaw ? Number(repsRaw) : null;
    const flags: Flag[] = [];
    if (hold || secs) flags.push('hold');
    if (weight === 0) flags.push('bodyweight');
    if (reps == null) flags.push('partial');
    if (unsure) flags.push('unsure');
    const one = (): NoteSet => ({ weight, reps, flags: [...flags], ...(assisted && { note: `assisted -${w} lb` }) });
    const sets = Array.from({ length: count ? Math.max(1, Number(count)) : 1 }, one);
    let end = m.index + m[0].length;
    if (reps != null && !count) {
      for (let more = MORE_RE.exec(text.slice(end)); more; more = MORE_RE.exec(text.slice(end))) {
        sets.push({ ...one(), reps: Number(more[1]) });
        end += more[0].length;
      }
    }
    out.push({ start: m.index, end, sets });
  }
  if (hold) {
    for (const m of text.matchAll(HOLD_RE)) {
      if (out.some((t) => m.index < t.end && m.index + m[0].length > t.start)) continue;
      const secs = m[1] ? Number(m[1]) : Number(m[2]) * 60 + Number(m[3]);
      out.push({ start: m.index, end: m.index + m[0].length, sets: [{ weight: 0, reps: secs, flags: ['hold', 'bodyweight'] }] });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Flags, RIR and pain region a note implies; returns the note with warm-up markers removed. */
function applyNote(s: NoteSet, raw: string): void {
  if (!raw) return;
  let note = raw;
  if (note.search(WARMUP_RE) >= 0) { if (!s.flags.includes('warmup')) s.flags.push('warmup'); note = tidy(note.replace(WARMUP_RE, ' ').replace(/\s+/g, ' ')); }
  const rir = RIR_RE.exec(note);
  if (rir && s.rir == null) s.rir = Number(rir[1] ?? rir[2] ?? rir[3]);
  const hurt = painClauses(note);
  if (hurt.length && !s.flags.includes('pain')) {
    s.flags.push('pain');
    // The region the clause that hurt names, else the note's.
    const region = REGION_RES.find(([re]) => hurt.some((c) => re.test(c)))?.[1] ?? REGION_RES.find(([re]) => re.test(note))?.[1];
    if (region) s.painRegion = region;
  }
  if (UNSURE_RE.test(note) && !s.flags.includes('unsure')) s.flags.push('unsure');
  if (note) s.note = s.note ? `${s.note}; ${note}` : note;
}

/** The sets in one line's text after the exercise name. Text before the first set goes to it; text after a set, to that set. */
export function readSets(raw: string, hold: boolean): { lead: string; sets: NoteSet[] } {
  // "135 lbs x 10" and "135 for 8" (or "225 for 5x3") said the way people write them.
  const text = raw.replace(/(\d+(?:\.\d+)?)\s*lbs?\b\s*(?=[x×*])/gi, '$1')
    .replace(/(?<![\w.:])(\d+(?:\.\d+)?)\s+for\s+(\d{1,3})(?:\s*[x×*]\s*(\d{1,2}))?(?![\w.:])/gi, (_, w, r, n) => `${w}x${r}${n ? `x${n}` : ''}`);
  const ts = tokens(text, hold);
  if (!ts.length) return { lead: tidy(text), sets: [] };
  const lead = tidy(text.slice(0, ts[0].start));
  const sets: NoteSet[] = [];
  ts.forEach((t, i) => {
    const after = tidy(text.slice(t.end, ts[i + 1]?.start ?? text.length));
    if (i === 0) applyNote(t.sets[0], lead);
    const last = t.sets.at(-1)!;
    applyNote(last, after);
    sets.push(...t.sets);
  });
  return { lead, sets };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Real spellings only, so "Decline" or "Marching" never read as a month.
const MONTH_WORD = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?![a-z])`;
const WEEKDAY = String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?`;
// A dashed date needs its year: "8-10" is a rep range, "12-10-8" a rep scheme.
const NUMERIC = new RegExp(String.raw`^${WEEKDAY}(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?|(\d{1,2})-(\d{1,2})-(\d{2}|\d{4}))(?![\d/x×*.\-])`, 'i');
const MONTH_FIRST = new RegExp(String.raw`^${WEEKDAY}${MONTH_WORD}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?`, 'i');
const DAY_FIRST = new RegExp(String.raw`^${WEEKDAY}(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH_WORD}(?:,?\s+(\d{4}))?(?![\w])`, 'i');

// A line that is only a day: "Sunday", "wed.", "yesterday".
const DAY_LINE = /^(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rs|rsday|urday)?\.?:?$|^(yesterday|today):?$/i;
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
/** The day a bare weekday means: the first one after the last written date, or else the latest one up to today. */
function dayLineDate(m: RegExpExecArray, after: string | null, today: string): string {
  if (m[2]) return /^y/i.test(m[2]) ? addDays(today, -1) : today;
  const want = DAYS.indexOf(m[1].toLowerCase());
  if (after) { const d = addDays(after, ((want - dow(after) + 6) % 7) + 1); if (d <= today) return d; }
  return addDays(today, -((dow(today) - want + 7) % 7));
}

function validDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** A date at the start of a line, and the text after it. A date without a year is never in the future. */
export function parseNoteDate(text: string, today: string): { date: string; rest: string } | null {
  const t = text.trim();
  let y: number | undefined, mo: number, d: number, len: number;
  let m = NUMERIC.exec(t);
  if (m) {
    len = m[0].length;
    if (m[1]) { y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]); }
    else {
      const [mm, dd, yy] = m[4] ? [m[4], m[5], m[6]] : [m[7], m[8], m[9]];
      mo = Number(mm); d = Number(dd); if (yy) y = yy.length === 2 ? 2000 + Number(yy) : Number(yy);
    }
  } else if ((m = MONTH_FIRST.exec(t))) {
    len = m[0].length; mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1; d = Number(m[2]); if (m[3]) y = Number(m[3]);
  } else if ((m = DAY_FIRST.exec(t))) {
    len = m[0].length; d = Number(m[1]); mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; if (m[3]) y = Number(m[3]);
  } else return null;
  let date: string | null;
  if (y === undefined) {
    const ty = Number(today.slice(0, 4));
    date = validDate(ty, mo, d);
    if (date && date > today) date = validDate(ty - 1, mo, d);
    // Feb 29 that only exists this year, in the future: no valid past date.
  } else date = validDate(y, mo, d);
  if (!date) return null;
  return { date, rest: t.slice(len).replace(/^[\s:,\-–—]+/, '').trim() };
}

export type LineKind = 'blank' | 'heading' | 'date' | 'skip' | 'sets' | 'unparsed';
export interface NoteLine { index: number; raw: string; kind: LineKind; date: string; name?: string; lead?: string; sets?: NoteSet[]; reason?: string }

const SEP_RE = /\t|:|\s[-–—]\s/;
const SKIP_RE = /^(?:skip|skipped|[-–—])$/i;
const WARMUP_ONLY = /^\(?\s*(?:wu|warm[- ]?ups?)\s*\)?$/i;

/** Split "name: rest", "name<tab>rest", "name - rest", or "name 80x10…" (name = text before the first number). */
function splitName(line: string): { name: string; rest: string; sep: boolean } {
  const m = SEP_RE.exec(line);
  // A colon inside a time ("1:05") isn't a separator.
  if (m && !(m[0] === ':' && /\d$/.test(line.slice(0, m.index)) && /^\d/.test(line.slice(m.index + 1)))) {
    return { name: line.slice(0, m.index).trim(), rest: line.slice(m.index + m[0].length).trim(), sep: true };
  }
  const first = line.search(/(?<![\w.])(?:-?\d|bw\s*[x×*])/i);
  return first < 0 ? { name: line.trim(), rest: '', sep: false } : { name: line.slice(0, first).trim(), rest: line.slice(first).trim(), sep: false };
}

/** Classify every line of a pasted log. Lines before the first date are today's. */
export function parseNotes(text: string, today: string, isHold: (name: string) => boolean): NoteLine[] {
  let date = today;
  let written: string | null = null; // the last date written out, which a bare weekday counts on from
  let current: string | undefined; // the exercise a bare "80x10" line continues
  const out: NoteLine[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    // List markers from Notes: "• ", "- ", "☐ ", "1. ", "2) ".
    let line = raw.trim().replace(/^(?:[-*•◦▪☐☑✓✔]|\d{1,2}[.)])\s+/, '');
    const push = (l: Omit<NoteLine, 'index' | 'raw' | 'date'>) => out.push({ index, raw, date, ...l });
    if (!line) { push({ kind: 'blank' }); return; }
    const day = DAY_LINE.exec(line);
    if (day) { date = written = dayLineDate(day, written, today); current = undefined; push({ kind: 'date' }); return; }
    const d = parseNoteDate(line, today);
    if (d) {
      if (!d.rest || !/\d/.test(d.rest)) { date = written = d.date; current = undefined; push({ kind: 'date' }); return; }
      // "9/30 Smith squat 135x8": a date and a sets line in one — but only if the rest really is sets.
      const after = splitName(d.rest);
      if (/[a-z]/i.test(after.name) && readSets(after.rest, false).sets.length) { date = written = d.date; current = undefined; line = d.rest; }
    }
    const split = splitName(line);
    const { rest, sep } = split;
    // "Bench (WU) 95x10…": the marker belongs to the first set, not the name.
    const warmName = !WARMUP_ONLY.test(split.name) && split.name.search(WARMUP_RE) > 0;
    const rawName = warmName ? tidy(split.name.replace(WARMUP_RE, ' ').replace(/\s+/g, ' ')) : split.name;
    if (SKIP_RE.test(rest) || (!sep && /\s(?:skip|skipped)$/i.test(line))) { push({ kind: 'skip', name: rawName.replace(/\s+(?:skip|skipped)$/i, '') }); current = undefined; return; }
    if (!sep && !/\d/.test(line)) { push({ kind: 'heading', name: line }); current = line; return; }
    // A cardio machine: one session of time and machine numbers, not weight × reps.
    const cardioName = machineFor(rawName);
    if (cardioName) {
      const c = readCardio(rest);
      current = undefined;
      if (!c) { push({ kind: 'unparsed', name: cardioName, reason: 'No time found — write it like "20 min" or "20:00"' }); return; }
      push({ kind: 'sets', name: cardioName, sets: [{ weight: 0, reps: null, flags: ['cardio'], cardio: c.cardio, ...(c.note && { note: c.note }) }] });
      return;
    }
    const continuation = !/[a-z]/i.test(rawName) || WARMUP_ONLY.test(rawName);
    const name = continuation ? current : rawName;
    const body = continuation ? `${rawName} ${rest}`.trim() : rest;
    const r = readSets(body, name ? isHold(name) : false);
    if (warmName && r.sets[0] && !r.sets[0].flags.includes('warmup')) r.sets[0].flags.push('warmup');
    if (!name || !r.sets.length) {
      push({ kind: 'unparsed', name, reason: name ? 'No sets found — write them like 85x10' : 'No exercise name — put it before the sets, like "Curl: 30x10"' });
      return;
    }
    current = name;
    push({ kind: 'sets', name, lead: r.lead || undefined, sets: r.sets });
  });
  return out;
}

// Words that make a different movement of the same lift, so a bare name never fuzzy-matches them.
const MOVEMENT = new Set(['romanian', 'stiff', 'sumo', 'deficit', 'front', 'hack', 'split', 'bulgarian', 'single']);

// Short names people write, mapped only to a lift that exists. Not initials: Romanian Deadlift would be "RD".
const ABBR: Record<string, string> = { rdl: 'Romanian Deadlift' };

export function matchExercise(name: string, known: string[], aliases: Record<string, string>): { exercise: string; how: 'alias' | 'exact' | 'fuzzy' | 'new'; suggestions: string[] } {
  const key = nameKey(name);
  const ranked = [...new Set(known)].map((k) => [k, nameSimilarity(name, k)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  const suggestions = ranked.slice(0, 5).map(([k]) => k);
  if (aliases[key]) return { exercise: aliases[key], how: 'alias', suggestions };
  const exact = known.find((k) => nameKey(k) === key) ?? (ABBR[key] && known.find((k) => nameKey(k) === nameKey(ABBR[key])));
  if (exact) return { exercise: exact, how: 'exact', suggestions };
  // A catalog lift by another name it goes by, or its words in another order ("Dumbbell Bench Press" is Flat DB Press): exact
  // too, and a logged name that stands for the same lift wins, since known lists the logged names first (round 15).
  const r = resolveLift(name);
  if (r.lift && (r.how === 'alias' || r.how === 'catalog')) {
    const same = known.find((k) => resolveLift(k).lift === r.lift);
    if (same) return { exercise: same, how: 'exact', suggestions };
  }
  // A bare name is not a variant that moves differently: "Deadlift" is not "Romanian Deadlift" (still offered as a suggestion),
  // but "Bench" is still Bench Press and "Lateral raise" DB Lateral Raise.
  const variant = (k: string) => {
    const w = nameKey(k);
    if (w === key || !` ${w} `.includes(` ${key} `)) return false;
    const have = new Set(key.split(' '));
    return w.split(' ').some((x) => !have.has(x) && MOVEMENT.has(x));
  };
  const close = ranked.find(([k, s]) => s >= 0.5 && !variant(k));
  if (close) return { exercise: close[0], how: 'fuzzy', suggestions };
  return { exercise: normalizeName(name), how: 'new', suggestions };
}

export interface NoteGroup { key: string; date: string; exercise: string; lines: number[]; sets: number; existing: boolean }

/** The sets to save: numbered per day and exercise in line order, ids stable across re-pastes. */
export function toEntries(lines: NoteLine[], resolve: (name: string) => string, opts: { ignored: Set<number>; include: Set<string> }, existing: SetEntry[]): { entries: SetEntry[]; groups: NoteGroup[] } {
  const groups = new Map<string, NoteGroup & { sets_: { line: NoteLine; s: NoteSet }[] }>();
  const doublePulley = new Set<string>();
  for (const l of lines) {
    if (l.kind !== 'sets' || opts.ignored.has(l.index)) continue;
    const exercise = resolve(l.name!);
    const key = `${l.date}|${nameKey(exercise)}`;
    const g = groups.get(key) ?? { key, date: l.date, exercise, lines: [], sets: 0, existing: existing.some((e) => e.date === l.date && sameExercise(e.exercise, exercise)), sets_: [] };
    if (/double pulley/i.test(l.raw)) doublePulley.add(nameKey(exercise));
    g.lines.push(l.index);
    for (const s of l.sets!) g.sets_.push({ line: l, s });
    g.sets = g.sets_.length;
    groups.set(key, g);
  }
  const entries: SetEntry[] = [];
  for (const g of groups.values()) {
    if (g.existing && !opts.include.has(g.key)) continue;
    // "Add anyway" adds: its sets come after the ones already logged that day, so none is overwritten.
    const after = g.existing ? Math.max(0, ...existing.filter((e) => e.date === g.date && sameExercise(e.exercise, g.exercise)).map((e) => e.setNo)) : 0;
    g.sets_.forEach(({ line, s }, i) => {
      const flags = [...s.flags];
      if (doublePulley.has(nameKey(g.exercise)) && !flags.includes('double_pulley')) flags.push('double_pulley');
      const setNo = after + i + 1;
      entries.push({
        id: setId('notes', g.date, g.exercise, setNo), date: g.date, seq: line.index * 100 + i, exercise: g.exercise, setNo,
        weight: s.weight, reps: s.reps, flags, source: 'notes',
        ...(line.name !== g.exercise && { asWritten: line.name }),
        ...(s.rir != null && { rir: s.rir }), ...(s.note && { note: s.note }), ...(s.painRegion && { painRegion: s.painRegion }),
        ...(s.cardio && { cardio: s.cardio }),
      });
    });
  }
  return { entries, groups: [...groups.values()].map(({ sets_: _, ...g }) => g) };
}

/** A `{"type":"gym-tracker-aliases","aliases":{name: exercise}}` file; null for any other text. */
export function parseAliasesJson(text: string): { aliases: Record<string, string>; skipped: number } | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  const o = raw as { type?: unknown; aliases?: unknown };
  if (o?.type !== 'gym-tracker-aliases' || typeof o.aliases !== 'object' || !o.aliases) return null;
  const aliases: Record<string, string> = {};
  let skipped = 0;
  for (const [k, v] of Object.entries(o.aliases)) {
    if (typeof v === 'string' && v.trim() && nameKey(k)) aliases[nameKey(k)] = normalizeName(v);
    else skipped++;
  }
  return { aliases, skipped };
}
