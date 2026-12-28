import { addDays, weekStart, weeklyMuscleSets } from './analytics';
import type { BodyDay } from './body';
import { isCardioEntry } from './cardio';
import { PROGRAM_LIFTS } from './catalog';
import { availableSet, type Gym } from './equipment';
import { CAL_DAYS, type CalEvent } from './ics';
import { weekDaySet } from './learn/readiness';
import { startsOf } from './learn/remind';
import { kneePlan } from './learn/rest';
import { readinessPlanned, slotVolume } from './learn/schedule';
import { sizing } from './learn/session';
import { MUSCLES, type Muscle } from './muscles';
import { photoDayDue, type PhotoMeta } from './photos';
import { localSun } from './sun';
import { targetFor, type Profile } from './profile';
import { quickDay, type BuildContext, type DayPlan, type Program, type Slot } from './program';
import { exerciseNames } from './stats';
import { warmupCount } from './suggest';
import { sessionMinutes, usualMinutes } from './timing';
import type { SetEntry } from './types';
import { goalsFor } from './weekGoal';

// The glanceable substitutes for widgets (opt-in, More › Notifications): the app icon's count of what's due today, and the
// calendar feed's events for the next CAL_DAYS days. Both read the app's own logic: the week plan Today's READY tile reads
// (learn/schedule), and the photo-day line's due rule (photos.photoDayDue). Nothing here leaves the phone but titles and times.

type Vol = Partial<Record<Muscle, number>>;

/** What the week plan reads, as Today builds it (ui/readyView ReadyInput). */
export interface PlanIn {
  entries: readonly SetEntry[]; body: readonly BodyDay[];
  program: Program | null; plans: readonly DayPlan[]; profile: Profile;
  /** The quick day's slots for today (no program only): quickSlots. */
  quick: Slot[] | null;
  today: string; tz: string;
  tapped?: { from: string; end?: string } | null;
}

/** The active gym's lifts, as Today's suggestions read them. */
export function gymCtxOf(active: Gym | null, before: readonly SetEntry[]): BuildContext {
  return active ? { available: availableSet(active, [...PROGRAM_LIFTS, ...exerciseNames(before as SetEntry[]), ...active.include]), include: active.include } : {};
}
/** With no program: the quick day for the time he usually has, as Today builds it for its READY tile (`before`: the log before today). */
export function quickSlots(profile: Profile, before: readonly SetEntry[], today: string, ctx: BuildContext): Slot[] {
  const b = before as SetEntry[];
  const size = sizing(b, today, { warmups: (ex) => warmupCount(b, ex, today), knee: kneePlan(b, today) ?? undefined });
  const mins = usualMinutes(b, today);
  return quickDay(profile, b, today, (sl) => size.seconds(sl) <= mins * 60, ctx);
}

const planOf = (i: PlanIn) => readinessPlanned({
  entries: i.entries, body: i.body, weeklyGoal: i.profile.weeklyGoal, setGoal: goalsFor(i.profile, i.entries)(i.today).sets, program: i.program,
  plans: i.plans, quick: i.quick, today: i.today, tz: i.tz, tapped: i.tapped, profile: i.profile,
});

/** The plan's say on today, as the READY tile read it this morning: a training day, and not met already. */
export function plannedToday(r: { verdict: { kind: string; why: string }; plan: { days: readonly { train: boolean }[] } | null }): boolean {
  if (r.verdict.why === 'goal-met') return false;
  return r.plan ? r.plan.days[0]?.train === true : r.verdict.kind !== 'rest';
}
/** Trained that day, for the icon's count: a lift session, or cardio (owner, 2026-12-28; the week's goal still counts lifts alone). Warm-ups don't make one. */
export const trainedOn = (entries: readonly SetEntry[], date: string) => entries.some((e) => e.date === date && (weekDaySet(e) || isCardioEntry(e)));

/** A gym day planned today and not done yet: the plan as the day started (the log and plans before today). */
export function gymDueToday(i: PlanIn): boolean {
  if (trainedOn(i.entries, i.today)) return false;
  const before = { ...i, entries: i.entries.filter((e) => e.date < i.today), plans: i.plans.filter((p) => p.date < i.today) };
  return plannedToday(planOf(before));
}

/** The icon's count: one for a gym day not done yet, one for progress photos due. */
export const badgeCount = (due: { gym: boolean; photo: boolean }): number => (due.gym ? 1 : 0) + (due.photo ? 1 : 0);

/**
 * The photo days in the next `days` days: the first day the photo-day line is due (photoDayDue, so "Not now" and how often are
 * his), then every `every` days after it, as if he took them on the day.
 */
export function photoDueDates(metas: readonly PhotoMeta[], today: string, every: number, snoozedTo?: string, days = CAL_DAYS): string[] {
  if (!every) return [];
  const end = addDays(today, days);
  let first: string | null = null;
  for (let d = today; d < end; d = addDays(d, 1)) if (photoDayDue(metas, d, every, snoozedTo) != null) { first = d; break; }
  const out: string[] = [];
  for (let d = first; d != null && d < end; d = addDays(d, every)) out.push(d);
  return out;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** Fallback start when the log has no times (9:00 local). */
export const DEFAULT_START = 9 * 60;
/** Fallback length of a gym event with fewer than three timed sessions. */
export const DEFAULT_MINUTES = 60;

/**
 * When he usually starts on `date`, minutes after local midnight to the quarter hour: the median first-entry time (learn/remind
 * startsOf) of that weekday over the last 12 weeks when it has 3 or more, else of every day over the last 8 weeks, else null.
 */
export function usualStart(starts: readonly { date: string; min: number | null }[], date: string, today: string): number | null {
  const timed = starts.filter((s): s is { date: string; min: number } => s.min != null);
  const day = timed.filter((s) => s.date >= addDays(today, -84) && weekday(s.date) === weekday(date)).map((s) => s.min);
  const all = timed.filter((s) => s.date >= addDays(today, -56)).map((s) => s.min);
  const xs = day.length >= 3 ? day : all.length >= 3 ? all : null;
  return xs ? Math.min(23 * 60 + 45, Math.round(median(xs) / 15) * 15) : null;
}
/** His sessions' usual length: the median over the last 8 weeks with 3 or more timed (timing.usualMinutes' rule), else 60. */
export function usualLength(entries: readonly SetEntry[], today: string): number {
  const from = addDays(today, -56);
  const dates = [...new Set(entries.filter((e) => e.date >= from && e.date < today && e.loggedAt).map((e) => e.date))];
  const mins = dates.map((d) => sessionMinutes(entries as SetEntry[], d)).filter((m): m is number => m != null);
  return mins.length < 3 ? DEFAULT_MINUTES : Math.min(120, Math.max(15, Math.round(median(mins))));
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * The muscles most behind on a day, up to 3: under the low end of their weekly range (his priorities' targets) by half a set or
 * more with `done` this week so far, most sets short first (then priority). `works`: the day's session; only the muscles it
 * trains are named, so a title never names what the day won't do. Priority 4 (excluded) is never named.
 */
export function behindMuscles(done: Vol, profile: Profile, works: Vol | null): Muscle[] {
  const gap = (m: Muscle) => targetFor(profile, m)[0] - (done[m] ?? 0);
  return MUSCLES.filter((m) => profile.tiers[m] !== 4 && gap(m) >= 0.5 && (!works || (works[m] ?? 0) >= 0.5))
    .sort((a, b) => gap(b) - gap(a) || profile.tiers[a] - profile.tiers[b] || MUSCLES.indexOf(a) - MUSCLES.indexOf(b))
    .slice(0, 3);
}
export const gymTitle = (ms: readonly Muscle[]): string => (ms.length ? `Gym · ${ms.map((m) => m.toLowerCase()).join(', ')} behind` : 'Gym');
export const PHOTO_TITLE = 'Progress photo due';
/** Daylight kept either side of a photo day's 15 minutes: they start this long after sunrise and end this long before sunset. */
export const PHOTO_MARGIN = 30;
export const PHOTO_MINS = 15;

/**
 * A photo day's start (owner, 2026-12-12: before sunset, so the photos get daylight): his usual start when it sits in the day's
 * light (PHOTO_MARGIN after sunrise to PHOTO_MARGIN before sunset, its 15 minutes included), else the nearer edge of that, to
 * the quarter hour inside it. `sun`: localSun's; null (a zone with no place, or no sunset) keeps his usual start.
 */
export function photoStart(usual: number, sun: { rise: number; set: number } | null): number {
  if (!sun) return usual;
  const first = Math.ceil((sun.rise + PHOTO_MARGIN) / 15) * 15;
  const last = Math.floor((sun.set - PHOTO_MARGIN - PHOTO_MINS) / 15) * 15;
  if (first > last) return Math.round((sun.rise + sun.set) / 2 / 15) * 15;
  return Math.min(last, Math.max(first, usual));
}

export interface CalIn extends PlanIn {
  photos: readonly PhotoMeta[]; photoEvery: number; photoSnoozed?: string;
  /** Now, minutes after local midnight: today's photo slot already over moves to tomorrow (it's still due then). */
  nowMin?: number;
}

/**
 * The feed's events, today and the CAL_DAYS − 1 days after it, all timed (the iPhone's lock-screen calendar widget skips all-day
 * events): each photo day, 15 minutes with an alert, at his usual start moved into daylight (photoStart), and each planned gym
 * day, at his usual start, as long as his sessions run.
 * Gym days come from the week plan, this week's from today with today's sets in, each later week's planned from its Monday.
 */
export function calendarEvents(i: CalIn): CalEvent[] {
  const { today } = i;
  const end = addDays(today, CAL_DAYS);
  const starts = startsOf(i.entries, today, i.tz);
  const usual = (d: string) => usualStart(starts, d, today) ?? DEFAULT_START;
  const photoAt = (d: string) => photoStart(usual(d), localSun(d, i.tz));
  let photoDays = photoDueDates(i.photos, today, i.photoEvery, i.photoSnoozed);
  // Opened after today's slot (after dark, say): today's photos are still due tomorrow, and the rest follow from there.
  if (photoDays[0] === today && i.nowMin != null && i.nowMin >= photoAt(today) + PHOTO_MINS) {
    photoDays = photoDueDates(i.photos, addDays(today, 1), i.photoEvery, i.photoSnoozed, CAL_DAYS - 1);
  }
  const out: CalEvent[] = photoDays.map((date) => ({ kind: 'photo', date, at: hhmm(photoAt(date)), mins: PHOTO_MINS, title: PHOTO_TITLE, alarm: true }));
  const mins = usualLength(i.entries, today);
  for (let from = today; from < end; from = addDays(weekStart(from), 7)) {
    const r = planOf({ ...i, today: from });
    // The week's sets so far: before today in this week; none yet in a later one. Each planned day adds its session's.
    const done: Vol = from === today ? { ...weeklyMuscleSets(i.entries.filter((e) => e.date < today) as SetEntry[], weekStart(today)).sets } : {};
    for (const d of r.plan?.days ?? []) {
      if (d.date >= end) break;
      if (!d.train) continue;
      const works = d.session?.slots.length ? slotVolume(d.session.slots) : null;
      out.push({ kind: 'gym', date: d.date, at: hhmm(usual(d.date)), mins, title: gymTitle(behindMuscles(done, i.profile, works && Object.keys(works).length ? works : null)) });
      for (const [m, x] of Object.entries(works ?? {}) as [Muscle, number][]) done[m] = (done[m] ?? 0) + x * (d.light ? 0.5 : 1);
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at) || a.kind.localeCompare(b.kind));
}
