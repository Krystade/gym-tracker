import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SetsStore } from '../state/useSets';
import type { SettingsStore } from '../state/useSettings';
import { byOrderDone, lastSession, sameExercise } from '../domain/stats';
import { countsAsSet, estimateRir, isTest, isWorking, nextTarget, priorE1rm, rirOffset } from '../domain/progression';
import { ladderOf } from '../domain/learn/ladder';
import { prToast, records } from '../domain/records';
import { fmtDay, fmtSet, fmtWeight, plural } from '../domain/format';
import { testCounts, type Flag, type SetEntry } from '../domain/types';
import { SetForm, type SetFormValue } from './SetForm';
import { isHoldLift, isTimedSet, loadsRegion } from '../domain/care';
import { painToday } from '../domain/painPlan';
import { SetRowContent } from './SetRow';
import { nextSet, suggest, type NextSet, type Suggestion } from '../domain/suggest';
import { Icon } from './icons';
import { fmtLoad, fmtRamp } from './SuggestionCard';
import { hhmm, paces, restFor, shorterRest, suggestTime, type RestPart } from '../domain/timing';
import { kneeAfter } from '../domain/learn/rest';
import { andList } from '../domain/superset';
import { roundStart, upNext } from '../domain/upNext';
import { startRest } from './RestTimer';
import { localDate } from '../domain/ids';
import { addDays } from '../domain/analytics';
import { bodyShare } from '../domain/learn/bodyweight';
import { gearOf } from '../domain/equipment';
import { prSetIds } from '../domain/summary';
import { fmtPerSide, PLATE_SIZES } from '../domain/plates';
import { isCardio } from '../domain/cardio';
import { CardioCard } from './CardioCard';
import { FoldLine } from './FoldLine';
import { useCardFold } from '../state/cardFold';
import { AchLines } from './AchievementsSheet';
import { WhyWeightSheet } from './WhyWeight';
import { useAchLines, useAchOpen } from '../state/useAchievements';
import { testDue, testWhy } from '../domain/estimators';
import { clearDraft, getDraft, saveDraft } from '../state/drafts';
import { activeProfileDb } from '../db/db';
import { setPoints } from '../domain/buddies/points';
import { switchScrolling } from './switchScroll';
import { testResult } from '../domain/testResult';
import { showTestBanner } from './TestBanner';

const TARGET_LEAD: Partial<Record<string, string>> = { increase: 'Go up: ', test: 'From your test: ', carry: 'Estimate: ', hold: 'Hold: ', ease: 'Lighter: ', light: 'Light week: ' };
/** A target as its card's line says it: kind, each set's reps or sets × reps, and the load ("Go up: 3 × 8+ · 140 lb"). */
export const targetLine = (sug: ReturnType<typeof suggest>) => `${TARGET_LEAD[sug.kind] ?? ''}${sug.kind === 'new' ? `${sug.sets} × ${sug.reps}–${sug.repMax}${sug.unit}`
    : sug.perSet ? `${sug.perSet.join(' · ')}${sug.unit}` : `${sug.sets} × ${sug.reps}${sug.unit}${sug.kind !== 'maxed' ? '+' : ''}`}${fmtLoad(sug.weight)}`;

/**
 * What the card's new-set form starts at: the test's numbers when one is set up (Test ticked), else the next set (item 11: after a
 * set, from what was just done), else the target's first set (an estimate's, for a lift with nothing of its own). With nothing to
 * go on, the start's weight (bodyweight where the body is the load); else a lift that needs gear starts empty: a prefilled 0 would
 * log a weighted lift as bodyweight. Each set has its own rep target (owner, 2026-10-19): the first set's.
 */
export function cardPrefill(sug: Suggestion, next: NextSet | null, o: { exercise: string; hold: boolean; pulley: Flag[]; test?: { weight: number; reps: number } | null }):
  Omit<SetFormValue, 'weight'> & { weight: number | null } {
  if (o.test) return { weight: o.test.weight, reps: o.test.reps, flags: [...o.pulley, 'test'] };
  if (next) return { weight: next.weight, reps: next.reps, flags: o.pulley };
  if (sug.kind !== 'new' && sug.weight != null) return { weight: sug.weight, reps: sug.perSet?.[0] ?? sug.reps, flags: o.pulley };
  return { weight: sug.weight ?? (o.hold || gearOf(o.exercise) === 'no equipment' ? 0 : null), reps: sug.reps, flags: [] };
}

/**
 * A folded card's count against the plan, and whether the lift is done: its working sets, a test only from 5 reps (owner,
 * 2026-10-23: a test single and 2 working sets folded as 3/3; 2026-11-30: a test of 5+ reps is one of the sets).
 */
export function foldCount(sets: readonly SetEntry[], plannedSets: number | null | undefined): { complete: boolean; count: string } {
  const n = sets.filter(countsAsSet).length, any = sets.filter(isWorking).length;
  const complete = plannedSets != null && plannedSets > 0 && n >= plannedSets;
  return { complete, count: complete ? `${n}/${plannedSets} sets ✓` : plannedSets ? `${n}/${plannedSets} sets` : any ? plural(any, 'set') : 'Not started' };
}

type CardProps = Parameters<typeof LiftCard>[0] & { plannedMinutes?: number | null };
/** A cardio machine gets its own card: time and distance, not weight and reps. */
export function ExerciseCard({ plannedMinutes, ...p }: CardProps) {
  return isCardio(p.exercise)
    ? <CardioCard exercise={p.exercise} date={p.date} today={p.today} store={p.store} onOpen={p.onOpen} plannedMinutes={plannedMinutes} gym={p.gym} who={p.who} openReq={p.openReq}
      completesPlan={p.completesPlan} onPlanDone={p.onPlanDone && (() => p.onPlanDone!(() => {}))} />
    : <LiftCard {...p} />;
}

function LiftCard({ exercise, date, today: realToday = date, store, settings, onOpen, plannedSets = null, gym, plates = PLATE_SIZES, openReq = null, who, swappedFrom, left = [], onGo,
  supersetWith, onNotSuperset, partnerReady = false, switchAfter, roundAfter, onSwitch, aside, restDelta, light = false, completesPlan, onPlanDone, plannedOf, onLiftAfter, onTouch, onDone }: {
  exercise: string; date: string; today?: string; store: SetsStore; settings: SettingsStore; onOpen: (name: string) => void; plannedSets?: number | null; gym?: string;
  /** The plate sizes at this gym, for the per-side line. */
  plates?: readonly number[];
  /** The plan sent you to this card: open it if it's folded. Each request once (a render of the card's own keeps it). */
  openReq?: object | null;
  /** Named on Add set when several people share the phone. */
  who?: string;
  /** The planned lift this one was swapped in for. */
  swappedFrom?: string;
  /** The plan's lifts still to do, offered on the card you just finished so you can take whichever machine is free. */
  left?: string[]; onGo?: (exercise: string) => void;
  /** The other lifts of its superset today, and the tap that says it isn't one. */
  supersetWith?: string[]; onNotSuperset?: () => void;
  /** A superset's partner just switched to (owner, 2026-11-22, the mockup's option A): outlined, its next set filled in, until a set lands here. */
  partnerReady?: boolean;
  /** With the log as it is after the set `id`: the superset's next lift to switch to, null for its full rest, undefined if in none. */
  switchAfter?: (entries: SetEntry[], id: string) => { to: string; seconds: number; parts: RestPart[] } | null | undefined;
  /** With the log as it is after the set `id`: when that set ended a superset's round, the superset's lifts in order. */
  roundAfter?: (entries: SetEntry[], id: string) => readonly string[] | undefined;
  /** Any lift's sets planned today (null for none), for what the rest after a set leads to; without it, this card's alone. */
  plannedOf?: (exercise: string) => number | null | undefined;
  onSwitch?: (exercise: string) => void;
  /** Shown under the card's head, before its numbers: the suggestion to rotate a stalled lift. */
  aside?: ReactNode;
  /** The day's δ for his rest knee (TodayPlan dayRestDelta); the plain one without a plan. */
  restDelta?: number;
  /** A light week is on (item 06): its targets, and its working sets marked light. */
  light?: boolean;
  /** With the log as it is after a set: that set did the plan's last planned set (no rest then: `onPlanDone`, given the rest held back). */
  completesPlan?: (entries: SetEntry[]) => boolean; onPlanDone?: (resume: () => void) => void;
  /** With the log as it is after a set here: the other lift he's on (domain/upNext onLift), which this one's last set leads to. */
  onLiftAfter?: (entries: SetEntry[]) => string | undefined;
  /** A tap anywhere on the card: he's on this lift. */
  onTouch?: () => void;
  /**
   * Done with the lift for today (owner, 2026-11-30), its ✓ beside the fold chevron: the card folds here, and Today skips its
   * planned sets still to do. Nothing is deleted (a swipe does that, and asks first).
   */
  onDone?: () => void;
}) {
  const [editing, setEditing] = useState<SetEntry | null>(null);
  // Folded or open as the user last chose: true folded, false open; null, automatic: folded once the plan's sets are done.
  // Opening a finished card keeps it open (more sets are theirs to add); a reload starts every card automatic again. Kept
  // outside the card (state/cardFold), so the exercise picker taking Today's place doesn't open them all again.
  const [shut, setShut] = useCardFold(date, exercise);
  const [pr, setPr] = useState<string | null>(null);
  // The points a set just logged earned, rising off its row once (owner, 2026-11-21); gone when it has, or after 1.6 s at most.
  const [rise, setRise] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => { if (!rise) return; const t = setTimeout(() => setRise(null), 1600); return () => clearTimeout(t); }, [rise]);
  useEffect(() => { if (!pr) return; const t = setTimeout(() => setPr(null), 6000); return () => clearTimeout(t); }, [pr]);
  // What the set just saved unlocked: lines under the PR line (plan §6), tapped open on Stats.
  const ach = useAchLines(), openAch = useAchOpen();
  // A delete happens straight away; for 8 s the set can come back.
  const [gone, setGone] = useState<{ set: SetEntry; no: number } | null>(null);
  // Started before paint, so the 8 s run from when the offer first shows.
  useLayoutEffect(() => { if (!gone) return; const t = setTimeout(() => setGone(null), 8000); return () => clearTimeout(t); }, [gone]);
  const today = store.entries.filter((e) => e.date === date && sameExercise(e.exercise, exercise)).sort(byOrderDone); // in the order done: a late set sits where it happened
  // The set being edited may vanish (deleted in another tab, an import): close the editor rather than offer "Delete set 0".
  if (editing && !today.some((x) => x.id === editing.id)) setEditing(null);
  const editBox = useRef<HTMLDivElement>(null);
  const hold = isHoldLift(exercise, store.entries);
  // With several sets and cards below, Save sits off-screen; 'nearest' moves nothing when it is already in view.
  useEffect(() => { if (editing) editBox.current?.scrollIntoView({ block: 'nearest' }); }, [editing?.id]);
  const last = lastSession(store.entries, exercise, date);
  // Item 14: a bodyweight lift's e1RM would be of the weight added alone, which isn't its load: none shown.
  const best = useMemo(() => (bodyShare(exercise) != null ? undefined : records(store.entries, exercise).get('e1rm')), [store.entries, exercise]);
  // The heaviest working set ever: a weight far above it is more likely a typo than a jump.
  // A lift swapped in with no history of its own is checked against the one it replaces.
  const heaviest = useMemo(() => {
    const top = (n: string) => store.entries.filter((e) => sameExercise(e.exercise, n) && isWorking(e)).reduce((m, e) => Math.max(m, e.weight), 0);
    return top(exercise) || (swappedFrom ? top(swappedFrom) : 0);
  }, [store.entries, exercise, swappedFrom]);
  // PRs stay marked on their rows; the banner only announces one.
  const prs = useMemo(() => prSetIds(store.entries, date), [store.entries, date]);
  const from = useMemo(() => (swappedFrom ? lastSession(store.entries, swappedFrom, date) : null), [store.entries, swappedFrom, date]);
  const st = settings.get(exercise, hold);
  // The rest timer may be changed long after this render (or this card gone): it saves through the settings as they are then.
  const settingsNow = useRef(settings);
  settingsNow.current = settings;
  // A lift swapped in with nothing of its own starts from the one it replaces, where their loads compare (domain/start).
  const sug = suggest(store.entries, exercise, st, date, plannedSets, light, gym, swappedFrom);
  // The target as its line says it (and the sheet's head): kind, each set's reps or sets × reps, and the load.
  const targetText = targetLine(sug);
  const [why, setWhy] = useState(false);
  const pace = useMemo(() => paces(store.entries), [store.entries]);
  // The stepper moves by the lift's learned rung when that is finer than 5 lb, and a typed increment isn't set (item 01).
  const weightStep = useMemo(() => { const l = st.increment === 5 ? ladderOf(store.entries, exercise) : null; return l && l.step < 5 ? l.step : 5; }, [store.entries, exercise, st.increment]);
  // A new function only when the log changes, so the form can re-ask once a late set has landed.
  const suggestWhen = useCallback(() => suggestTime(store.entries, date, exercise, pace, new Date()), [store.entries, date, exercise, pace]);
  // Whole-history scans: recompute only when the log changes, not on every keystroke in the form.
  const { prior, offset } = useMemo(() => ({
    prior: priorE1rm(store.entries, exercise, date), offset: rirOffset(store.entries, exercise),
  }), [store.entries, exercise, date]);
  // The last set actually done here, not a pasted one that sorts after it.
  const latest = (xs: SetEntry[]) => xs.findLast((s) => s.loggedAt) ?? xs.at(-1);
  const working = today.filter(isWorking);
  // Today's points from this lift, as Buddies counts them (domain/buddies/points): its pill in the header.
  const pts = today.reduce((a, s) => a + setPoints(s), 0);
  // The sets the next one is aimed from: a test is strength, not a set to repeat (owner, 2026-10-23).
  const training = working.filter((x) => !isTest(x));
  // Which of the plan's sets is next: the sets that count (a test of 5+ reps among them), not only those aimed from.
  const counted = working.filter(countsAsSet).length;
  // Tags that carry to the next set: 2× pulley from the last set (today's, else last time's); No spot only from today's last set
  // of this lift (owner, 2026-11-30: the same day only, never from an earlier session).
  const pulley: Flag[] = [
    ...((latest(today) ?? last?.sets.find(isWorking))?.flags.includes('double_pulley') ? ['double_pulley' as const] : []),
    ...(latest(today)?.flags.includes('no_spot') ? ['no_spot' as const] : []),
  ];
  // With nothing to go on, a lift that needs gear starts empty: a prefilled 0 would log a weighted lift as bodyweight.
  // Each set has its own rep target (owner, 2026-10-19): the next working set's, while the weight is the target's.
  const aim = (i: number, weight: number | null | undefined): number | undefined =>
    sug.perSet && weight === sug.weight ? sug.perSet[Math.min(i, sug.perSet.length - 1)] : undefined;
  // Item 11 (owner, 2026-10-23): after a set, the next one, from what he just did; past the plan, an extra one. The form starts there.
  const next = nextSet(store.entries, exercise, date, sug, today);
  /** The next set as it would be with `v` just saved (the log here doesn't have it yet). */
  const nextAfter = (v: SetFormValue) => (v.flags.includes('warmup') || !testCounts(v) ? undefined
    : nextSet(store.entries, exercise, date, sug, [...today, { id: '', date, seq: Date.now(), exercise, setNo: 0, weight: v.weight, reps: v.reps, rir: v.rir, flags: v.flags, source: 'app', loggedAt: new Date().toISOString() }]));
  // Item 05 where he logs (owner, 2026-11-21: "Time for a test" was only on the lift's own page, which he never saw): the same
  // rule (testDue, today's target only before the day's first set, as there), the same 14-day "Not now", and a tap that sets up
  // the form for it: the test's weight and reps with Test ticked. Today only: a past day's card is for sets already done.
  const due = hold || date !== realToday ? null : testDue(store.entries, exercise, date, st, training.length ? null : sug);
  const snoozedTest = !!st.testSnoozedUntil && date < st.testSnoozedUntil;
  const formKey = `${exercise}@${date}`;
  // "Set up the test" is kept with the form's draft (owner, 2026-12-07: a test came in untagged): a card taken down and put back
  // (a swap's or Add exercise's picker, another tab) still has Test ticked, its form untouched or not.
  const testKey = `${formKey}#test`;
  const [testing, setTesting] = useState(() => getDraft<boolean>(activeProfileDb(), testKey, date) === true);
  // The test logged (or no longer due): back to the plain form.
  if (testing && (!due || snoozedTest)) setTesting(false);
  /** The new-set form starts over, from the test's numbers or back from them: what was typed in it goes. */
  const setUpTest = (on: boolean) => {
    const p = activeProfileDb();
    clearDraft(p, formKey);
    if (on) saveDraft(p, testKey, date, true); else clearDraft(p, testKey);
    setTesting(on);
  };
  // Its "Test due" pill beside the name (owner, 2026-11-21): a tap brings the note into view, opening the card (or leaving an
  // edit) first where that hides it. A new request each tap.
  const testDueNow = !!due && !snoozedTest;
  const testNote = useRef<HTMLDivElement>(null);
  const [seekTest, setSeekTest] = useState(0);
  useEffect(() => {
    if (!seekTest) return;
    testNote.current?.scrollIntoView({ block: 'center' });
    testNote.current?.focus({ preventScroll: true });
  }, [seekTest]);
  const initial = cardPrefill(sug, next, { exercise, hold, pulley, test: testing ? due : null });

  async function addSet(v: SetFormValue): Promise<boolean> {
    setPr(null);
    ach.clear();
    // What was suggested rides along with every set, so suggested and done can be compared later.
    const { at, ...rest } = v;
    // In a light week a working set is marked light (item 06): stopped short on purpose, so nothing reads it as his best.
    if (light && !rest.flags.includes('warmup') && !rest.flags.includes('light')) rest.flags = [...rest.flags, 'light'];
    // A time for a late set is on the day being logged to.
    const e = await store.add({ date, exercise, ...rest, gym, ...(at !== undefined && { at: at ? new Date(`${date}T${at}:00`) : null }), target: { weight: sug.weight, reps: aim(counted, sug.weight) ?? sug.reps, sets: sug.sets } });
    if (!e) return false;
    if (e.flags.includes('test')) clearDraft(activeProfileDb(), testKey); // the test is logged: a re-mounted card is a plain one
    // A test done today: its result in a banner at the top (TestBanner): points, its reading against the recent best, next time.
    if (isTest(e) && date === realToday) {
      const r = testResult([...store.entries.filter((x) => x.id !== e.id), e], e, st, { planned: plannedSets, gym });
      if (r) showTestBanner(r);
    }
    const n = setPoints(e);
    if (n > 0) setRise({ id: e.id, n });
    // A set done just now starts the rest; one entered for an earlier time or day doesn't. Inside a superset with a lift still to
    // go in the round, a short switch instead, and that lift's card comes up.
    if (at === undefined && date === realToday) {
      // What the rest leads to: this lift's next set while its plan has one, else the plan's next lift (domain/upNext).
      const after = [...store.entries.filter((x) => x.id !== e.id), e];
      const round = roundAfter?.(after, e.id), planned = plannedOf ?? ((x: string) => (sameExercise(x, exercise) ? plannedSets : null));
      const label = upNext({ exercise, entries: after, date, left, round, on: onLiftAfter?.(after), planned });
      const switchTo = switchAfter?.(after, e.id);
      // A set that ended a superset's round: the lift that starts the next one comes up (owner, 2026-11-30: B→A, C→A too).
      const roundTo = !switchTo && round ? roundStart({ entries: after, date, planned, round }) : undefined;
      // The rest for this set: the lift's base (his setting, his knee once his sets show it, else research) and its effort
      // (domain/timing restFor). The knee reads the log as it was before this set (the core as of the days before is cached
      // for that array) and the day's sets so far with this one.
      const full = restFor(e, { kept: st.rest, knee: kneeAfter(store.entries, e, restDelta), usual: shorterRest(pace, exercise) });
      // ±30 s on the timer moves the lift's base rest by as much, from now on; a warm-up's rest moves nothing.
      const keep = full.why.warmup ? undefined : (chosen: number) => {
        const s = settingsNow.current;
        void s.save({ ...s.get(exercise, hold), rest: Math.min(600, Math.max(30, full.why.base + chosen - full.seconds)) });
      };
      // `from`: a rest held back by the Finish bar runs from this set, should Keep going start it.
      const begin = (from?: number) => {
        if (switchTo) {
          startRest(switchTo.seconds, switchTo.to.toLowerCase(), `Switch to ${switchTo.to}`, { seconds: full.seconds, card: exercise.toLowerCase(), label, why: full.parts }, keep, switchTo.parts, from);
          onSwitch?.(switchTo.to);
        } else {
          startRest(full.seconds, exercise.toLowerCase(), label, undefined, keep, full.parts, from);
          if (roundTo && !sameExercise(roundTo, exercise)) onSwitch?.(roundTo);
        }
      };
      // The plan's last planned set (owner, 2026-10-20): no rest, and no switch inside a superset either; Finish or Keep going.
      if (completesPlan?.(after) && onPlanDone) { const t = Date.now(); onPlanDone(() => begin(t)); } else begin();
    }
    // The same rule as the PR badge; a set that broke several records names the best one.
    setPr(prToast(store.entries, e));
    ach.saved(store.entries, e, realToday);
    return true;
  }

  // Sharp pain on this lift today (over 5/10, past the acceptable zone: item 08, a): stop it for today; the plan's lifts left
  // that don't load that region are offered.
  const sharp = useMemo(() => { const p = painToday(store.entries, exercise, date); return p?.zone === 3 ? p : null; }, [store.entries, exercise, date]);
  // What sharp pain today does to next time, as the next target will say it: lighter, more help, or a rep fewer a set (item 14).
  const eased = useMemo(() => {
    const t = sharp ? nextTarget(store.entries, exercise, st, addDays(date, 1), plannedSets) : null;
    return t?.kind !== 'ease' ? null : t.easeBy === 'help' ? ' Next time starts with a step more help.' : t.easeBy === 'reps' ? ' Next time starts a rep down on each set.' : ' Next time starts a step lighter.';
  }, [sharp, store.entries, exercise, st, date, plannedSets]);
  const away = sharp ? left.filter((ex) => !sameExercise(ex, exercise) && !loadsRegion(ex, sharp.region)) : [];
  const { complete, count: foldText } = foldCount(today, plannedSets);
  // The plan sent you here: open a folded card, but a card that isn't finished has nothing to open, so don't pin it open.
  const [usedReq, setUsedReq] = useState<object | null>(null);
  const folded = shut ?? complete;
  // Open: a finished card stays open; one not finished goes back to automatic, so its last set folds it.
  const unfold = () => setShut(complete ? false : null);
  if (openReq && openReq !== usedReq) { setUsedReq(openReq); if (folded) unfold(); }
  // Finished while on screen: this card is where you are, so it offers what's left.
  const wasFolded = useRef(folded);
  const [justDone, setJustDone] = useState(false);
  // Finished, not folded by hand: this card offers what's left of the plan.
  useLayoutEffect(() => { if (folded && !wasFolded.current && shut === null) setJustDone(true); wasFolded.current = folded; }, [folded, shut]);
  // A growing list of sets pushes Add set down: once a new set has rendered, bring it back above the tab bar if it went
  // under. Not when that set finished the lift: the card has folded and there is nothing to reach.
  const box = useRef<HTMLElement>(null);
  const count = useRef(today.length);
  useEffect(() => {
    const grew = today.length > count.current;
    count.current = today.length;
    // A superset's switch takes the screen to the next lift's card instead (switchScroll).
    if (!grew || folded || editing || switchScrolling()) return;
    const b = box.current?.querySelector<HTMLElement>('.set-form button[type=submit]');
    const bar = document.querySelector('nav.tabs')?.getBoundingClientRect().top ?? innerHeight;
    if (b && b.getBoundingClientRect().bottom > bar) b.scrollIntoView({ block: 'nearest' });
  }, [today.length, folded, editing]);

  if (folded) {
    const top = working.length ? working.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && (b.reps ?? 0) > (a.reps ?? 0)) ? b : a)) : null;
    // The lift he's on first among what's left (owner, 2026-10-22: the plan's next was offered first, mid-way through his curls).
    const on = justDone ? onLiftAfter?.(store.entries) : undefined;
    const offer = on ? [...left.filter((x) => sameExercise(x, on)), ...left.filter((x) => !sameExercise(x, on))] : left;
    return (
      <section className="card folded" data-card={exercise.toLowerCase()} onClickCapture={onTouch}>
        <FoldLine name={exercise} done={complete} count={foldText} pr={today.some((x) => prs.has(x.id))} best={top ? fmtSet(top) : null} test={testDueNow} pts={pts}
          onClick={() => { unfold(); if (testDueNow) setSeekTest((n) => n + 1); }} />
        {/* The set that finished the lift folds its card: its points rise off the folded line instead. */}
        {rise && <span key={rise.id} className="pts-rise" aria-hidden="true" onAnimationEnd={() => setRise(null)}>+{rise.n}</span>}
        {pr && <p role="status" className="pr">{pr}</p>}
        <AchLines us={ach.lines} onOpen={openAch} />
        {justDone && onGo && left.length > 0 && (
          <div className="chips left-row" role="group" aria-label="Left to do">
            <span className="chip-label">Left</span>
            {offer.map((ex) => <button key={ex} type="button" className="chip" onClick={() => onGo(ex)}>{ex}</button>)}
          </div>
        )}
      </section>
    );
  }

  return (
    <section ref={box} className={partnerReady ? 'card partner-ready' : 'card'} data-card={exercise.toLowerCase()} data-partner={partnerReady || undefined} onClickCapture={onTouch}>
      <header className="card-head">
        <button className="link" onClick={() => onOpen(exercise)}>{exercise}</button>
        {testDueNow && <button type="button" className="test-badge" onClick={() => { setEditing(null); setSeekTest((n) => n + 1); }}><span className="tag test-tag">Test due</span></button>}
        {pts > 0 && <span className="pts-pill" aria-label={`${pts} ${pts === 1 ? 'point' : 'points'} from ${exercise} today`}>+{pts} pts</span>}
        {/* Every open card folds from its head (owner, 2026-10-19: a card could only be closed by finishing it). */}
        <button type="button" className="mini icon card-fold" aria-expanded="true" aria-label={`Fold ${exercise}`} onClick={() => { setEditing(null); setShut(true); }}>
          <Icon name="chev-down" size={22} sw={2} />
        </button>
        {onDone && (
          <button type="button" className="mini icon card-done" aria-label={`Done with ${exercise}`} onClick={() => { setEditing(null); setShut(true); onDone(); }}>
            <Icon name="check" size={22} sw={2.25} />
          </button>
        )}
        {best?.set && <span className="muted">Best {fmtSet(best.set)} · e1RM {fmtWeight(Math.round(best.value))} lb</span>}
      </header>
      {supersetWith && supersetWith.length > 0 && (
        <p className="superset-line"><Icon name="switch" size={16} sw={2} /><span>Superset with {andList(supersetWith)}</span>
          {onNotSuperset && <button type="button" className="mini" onClick={onNotSuperset}>Not a superset</button>}</p>
      )}
      {aside}
      {last && <p className="muted card-last">Last ({fmtDay(last.date, realToday)}): {last.sets.map((s, i) => <Fragment key={s.id}>{i > 0 && ' · '}<span className="nw">{fmtSet(s)}</span></Fragment>)}</p>}
      {swappedFrom && <p className="muted card-last">For {swappedFrom}{from && <> · last {from.sets.map((s, i) => <Fragment key={s.id}>{i > 0 && ' · '}<span className="nw">{fmtSet(s)}</span></Fragment>)}</>}</p>}
      {/* Always a target (owner, 2026-12-07): with nothing to go on, the start and what to pick for it. */}
      <p className="target" aria-label="Target">
        {/* The "?" stands where the target's glyph was, as on the rest bar: why this target, line by line (WhyWeight). */}
        <button type="button" className="why-btn" aria-label="Why this weight" aria-haspopup="dialog" onClick={() => setWhy(true)}><Icon name="help" size={22} /></button>
        <span>{targetText}{fmtPerSide(sug.weight ?? 0, exercise, plates) && <span className="target-warm muted">{fmtPerSide(sug.weight ?? 0, exercise, plates)}</span>}{sug.warmups.length > 0 && <span className="target-warm muted">warm-up {fmtRamp(sug)}</span>}{sug.why && !(sug.weight == null && today.length > 0) && <span className="target-warm muted target-why">{sug.why}</span>}</span>
      </p>
      {why && <WhyWeightSheet exercise={exercise} target={targetText} s={sug} today={realToday} onClose={() => setWhy(false)} />}
      <ol className="sets" aria-label={`Sets for ${exercise}`}>
        {today.map((s, i) => (
          <li key={s.id}>
            <button className={editing?.id === s.id ? 'set-row editing' : 'set-row'} aria-current={editing?.id === s.id ? 'true' : undefined} onClick={() => setEditing(s)}>
              <SetRowContent s={s} no={i + 1} estRir={estimateRir(s, today, prior, offset)} pr={prs.has(s.id)} />
            </button>
            {rise?.id === s.id && <span key={s.id} className="pts-rise" aria-hidden="true" onAnimationEnd={() => setRise(null)}>+{rise.n}</span>}
          </li>
        ))}
      </ol>
      {next && !editing && (
        <p className="next-set" aria-label={next.extra ? 'Extra set' : 'Next set'}>
          <span className="next-set-label">{next.extra ? 'Extra set' : 'Next set'}</span> {next.reps}{sug.unit || (next.reps === 1 ? ' rep' : ' reps')}{fmtLoad(next.weight)}
          <span className="target-warm muted">{next.why}</span>
        </p>
      )}
      {due && !snoozedTest && !editing && (
        <div ref={testNote} tabIndex={-1} className="card-test" role="group" aria-label="Time for a test">
          <p><b>Time for a test:</b> {due.body ? <><b>bodyweight</b> for as many good reps as you can (about {due.reps})</>
            : due.jump ? <>this first set at <b>{fmtWeight(due.weight)} lb</b>, as many good reps as you can</>
            : <><b>{fmtWeight(due.weight)} lb</b> for as many good reps as you can (about {due.reps})</>}, with <b>Test</b> ticked.</p>
          <p className="muted small card-test-why">{testWhy(due)}</p>
          <div className="card-test-actions">
            <button type="button" className="mini" onClick={() => void settings.save({ ...settings.get(exercise, hold), testSnoozedUntil: addDays(date, 14) })}>Not now</button>
            {testing ? <button type="button" className="mini" onClick={() => setUpTest(false)}>Not a test</button>
              : <button type="button" className="mini primary" onClick={() => setUpTest(true)}>Set up the test</button>}
          </div>
        </div>
      )}
      {gone && <p className="undo-note" role="status">Set {gone.no} deleted. <button className="mini" onClick={async () => { if (await store.restore(gone.set)) setGone(null); }}>Undo</button></p>}
      {pr && <p role="status" className="pr">{pr}</p>}
      <AchLines us={ach.lines} onOpen={openAch} />
      {sharp && !editing && (
        <div className="pain-stop" role="status">
          <p><b>Sharp pain: stop {exercise} for today.</b>{eased}</p>
          {onGo && away.length > 0 && (
            <div className="chips left-row" role="group" aria-label={`Left without your ${sharp.region}`}>
              <span className="chip-label">Left</span>
              {away.map((ex) => <button key={ex} type="button" className="chip" onClick={() => onGo(ex)}>{ex}</button>)}
            </div>
          )}
        </div>
      )}
      {editing ? (
        <div ref={editBox} className="edit-box">
        <p className="edit-title">Editing set {today.findIndex((x) => x.id === editing.id) + 1}</p>
        <SetForm key={editing.id} exercise={exercise} plates={plates} hold={hold && isTimedSet(editing)} initial={editing} submitLabel="Save" tagPrefs={settings.tags} onTagPrefs={settings.saveTags}
          onCancel={() => setEditing(null)}
          onDelete={async () => {
            const no = today.findIndex((x) => x.id === editing.id) + 1; // the number on the row, not the entry order
            const set = editing;
            if (await store.remove(set.id)) { setEditing(null); setGone({ set, no }); }
          }}
          when={{
            suggest: () => (editing.loggedAt ? hhmm(new Date(editing.loggedAt)) : null),
            always: true,
            max: date === localDate(new Date()) ? () => hhmm(new Date()) : undefined,
          }}
          onSubmit={async (v) => {
            const { at, ...rest } = v;
            const next: SetEntry = { ...editing, ...rest };
            const was = editing.loggedAt ? hhmm(new Date(editing.loggedAt)) : null;
            // Only a changed time is rewritten: re-saving 18:02 would drop the seconds and move the set.
            if (at !== undefined && (at || null) !== was) {
              next.enteredAt = editing.enteredAt ?? editing.loggedAt ?? new Date().toISOString();
              if (at) { const d = new Date(`${date}T${at}:00`); next.loggedAt = d.toISOString(); next.seq = d.getTime(); }
              else delete next.loggedAt;
            }
            // Saved: the editor closes, and a finished lift opened to fix a set folds again (owner, 2026-10-19).
            const ok = await store.update(next); if (ok) { setEditing(null); setShut(null); } return ok;
          }} />
        </div>
      ) : (
        <SetForm key={testing ? 'test' : 'new'} exercise={exercise} plates={plates} hold={hold} initial={initial} submitLabel={who ? `Add set · ${who}` : 'Add set'} onSubmit={addSet} keepDraft day={date} heaviest={heaviest} weightStep={weightStep}
          nextReps={(v) => nextAfter(v)?.reps} setTimer={date === realToday && !testing}
          tagPrefs={settings.tags} onTagPrefs={settings.saveTags}
          when={{ suggest: suggestWhen, always: date < realToday, max: date === localDate(new Date()) ? () => hhmm(new Date()) : undefined }} />
      )}
    </section>
  );
}
