import { platesOf } from '../domain/plates';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import type { Profile } from '../domain/profile';
import { adherence, FLEX_NAME, planToRecord, quickDay } from '../domain/program';
import type { SetsStore } from '../state/useSets';
import type { SettingsStore } from '../state/useSettings';
import type { ProgramStore } from '../state/useProgram';
import { dayOrder, doneAt, exerciseNames, sameExercise } from '../domain/stats';
import { fmtDay, plural } from '../domain/format';
import { ExerciseCard } from './ExerciseCard';
import { SwipeRemove } from './SwipeRemove';
import { SessionSummary } from './SessionSummary';
import { Energy } from './Energy';
import { CycleRow } from './Cycle';
import { plannedMinutes, plannedSets, suggest } from '../domain/suggest';
import { countsAsSet, isWorking, settingsKey } from '../domain/progression';
import { activeProfileDb } from '../db/db';
import { getDraft, saveDraft } from '../state/drafts';

const CARDS = '#cards';
import { ExercisePicker } from './ExercisePicker';
import { isHoldLift, swapSuggestions } from '../domain/care';
import { dayRestDelta, inPlanOrder, leftToDo, plannedNames, planSlots, TodayPlan, todayPlanFor } from './TodayPlan';
import { DELTA } from '../domain/learn/rest';
import { WeighIn } from './WeighIn';
import { closeTimers, currentRest, offerFinish, RestTimer, revertSwitch, takeLiftAsk, useLiftAsk } from './RestTimer';
import { FinishCard, LastWorkoutLine } from './FinishCard';
import { sessionClose, showSummary } from '../domain/finish';
import { quietAfter } from '../domain/learn/session';
import { finishedOn, markFinished } from '../state/finish';
import { onMinute } from '../state/clock';
import type { BodyStore } from '../state/useBody';
import type { GymsStore } from '../state/useGyms';
import { availableSet } from '../domain/equipment';
import { PROGRAM_LIFTS } from '../domain/catalog';
import { addDays, weekStart } from '../domain/analytics';
import type { ThreadWith } from './ThreadSheet';
import { TodayDigest } from './WeekDigest';
import { SuggestedToday } from './SuggestedToday';
import { ProgramUpdateCard, useProgramUpdate } from './ProgramUpdate';
import type { Program } from '../domain/program';
import { Icon } from './icons';
import { BOX, BuddySprite, drawnSize, heldDrop, heldRise } from './buddies/BuddySprite';
import type { BuddyDef } from '../domain/buddies/roster';
import type { Ledger } from '../domain/buddies/gacha';
import type { Spin, Spins, SpinTotals } from '../domain/buddies/spin';
import { DailySpin } from './DailySpin';
import { hurts, type SetEntry } from '../domain/types';
import { paces, setWork, setWorks, switchFor, type RestPart } from '../domain/timing';
import { lastSupersets, restsOf, supersets, switchesOf, timedWorking, type Superset } from '../domain/superset';
import { pairHistory, pairId, pairsFor, type PairPlan } from '../domain/supersetPlan';
import { setSupersetOrder, supersetOrder } from '../state/supersetOrder';
import { gapModel } from '../domain/learn/switch';
import { allNotSupersets, markNotSuperset, notSupersets } from '../state/notSuperset';
import { carryOver, flatFor, rotation, type Carry, type Rotation } from '../domain/rotation';
import { applyRotation, FlatNote, inProgram, RotationSuggestion } from './RotationSuggestion';
import { FriendName } from './FriendName';
import { persistentPain } from '../domain/painPlan';
import { PainPrompt } from './PainPrompt';
import { MorningCheck } from './MorningCheck';
import { systemic } from '../domain/learn/deload';
import { photoDayDue, type PhotoMeta } from '../domain/photos';
import { photoDaySnoozed, photoEvery, snoozePhotoDay } from '../state/photoDay';
import { deloadSnoozed, endLight, lightOn, snoozeDeload, startLight, tappedLight } from '../state/lightWeek';
import { DeloadPrompt, LightWeekLine } from './DeloadPrompt';
import { ReadyCard, WeekCard } from './ReadyTile';
import { goalsFor, weekCount } from '../domain/weekGoal';
import { WeekRings } from './WeekRings';
import { StatsSheet } from './StatsSheet';
import { WeekSheet } from './StatsTiles';
import { readyMorning, readyNow, stripView, suggestedDay, type ReadyInput } from './readyView';
import { PastDay, PlannedDay } from './DayReview';
import { restDatesOf } from '../push/activity';
import { PUSH_ON } from '../push/config';
import { setRestDates } from '../push/usePush';
import { sizing } from '../domain/learn/session';
import { kneePlan } from '../domain/learn/rest';
import { warmupCount } from '../domain/suggest';
import { usualMinutes } from '../domain/timing';
import { onLift } from '../domain/upNext';
import { glideTo, holdScrolls, releaseScrolls, switchScrolling } from './switchScroll';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** The same array while it holds the same sets (a set logged today makes a new log with the same days before it). */
function useSameRefs<T>(xs: readonly T[]): readonly T[] {
  const last = useRef(xs);
  const a = last.current;
  if (a !== xs && !(a.length === xs.length && a.every((x, i) => x === xs[i]))) last.current = xs;
  return last.current;
}

export function TodayScreen({ me, who, store, settings, programs, body, gyms, profile, date, today, carried, news, recap, onSplit, onDay, onOpen, onOpenProgram, onOpenGym, onOpenNews, onOpenDay, lead, onOpenBuddies, buddies, spin, photos, onOpenPhotos }: {
  /** Whose sets these are, named only when several people share the phone. */
  who?: string;
  /** The signed-in account, for your tag for whoever the news is from. */ me?: string | null;
  store: SetsStore; settings: SettingsStore; programs: ProgramStore; body: BodyStore; gyms: GymsStore; profile: Profile; date: string; today: string;
  carried?: boolean; onSplit?: () => void; onDay: (d: string) => void; onOpen: (name: string) => void; onOpenProgram: () => void; onOpenGym?: () => void;
  /** The lead buddy (Gym Buddies §16.4), beside the day; a tap opens Buddies. None before the first is picked. */
  lead?: { def: BuddyDef; name: string; /** What it holds, drawn as its card draws it. */ held?: string } | null; onOpenBuddies?: () => void;
  /** Gym Buddies' start and spends (state/useBuddies), for what the workout paid on its summary; none until read. */
  buddies?: { start: string; ledger: Ledger | null; /** What the daily spins paid. */ spun?: SpinTotals } | null;
  /** The daily spin (ui/DailySpin): the kept spins (none until read), whose draw it is (none until known), and keeping one. */
  spin?: { spins: Spins | null; key: string | null | undefined; onSpin: (s: Spin) => Promise<boolean> };
  /** Progress photos' dates, for the photo-day line (domain/photos photoDayDue); a tap opens Photos. */
  photos?: readonly PhotoMeta[]; onOpenPhotos?: () => void;
  /** A friend's newest unread ping or message: one line, and a tap opens their thread to reply. */
  news?: { uid: string; name: string; text: string } | null; onOpenNews?: (f: ThreadWith) => void;
  /** When the weekly recap push was tapped: Today opens at the week's digest. */
  recap?: number;
  /** A day in History, opened and scrolled to (the unseen past workout's line). */
  onOpenDay?: (date: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  // The rings tapped: the week as Stats' "This week" shows it (owner, 2026-11-22), for the week of the day shown.
  const [weekOpen, setWeekOpen] = useState(false);
  // Owner, 2026-10-23: a day tapped in Ready's Week row, shown in today's place, read only (a future day: its plan). Never kept:
  // the app opens on today, and so does coming back to it after 5 minutes away.
  const [look, setLook] = useState<string | null>(null);
  const pick = (d: string) => { setLook(d === today ? null : d); window.scrollTo(0, 0); };
  useEffect(() => {
    let hid = 0;
    const on = () => { if (document.visibilityState === 'hidden') hid = Date.now(); else if (hid && Date.now() - hid > 5 * 60_000) setLook(null); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  // A recap tap with a picker up (it takes Today's place): the picker goes, so the digest shows.
  const [recapSeen, setRecapSeen] = useState(recap);
  if (recap !== recapSeen) { setRecapSeen(recap); setPicking(false); setSwapFor(null); }
  // Cards added but not logged yet: kept per profile for the day, so leaving the tab or switching profile keeps them.
  const [owner] = useState(activeProfileDb);
  // Not now on the photo-day line is kept in prefs; this only reads it again.
  const [, setPhotoTaps] = useState(0);
  const photoDue = date === today && photos ? photoDayDue(photos, today, photoEvery(owner), photoDaySnoozed(owner)) : null;
  // One list per day, so opening a past day doesn't overwrite today's.
  const [extra, setExtra] = useState<string[]>(() => getDraft<string[]>(owner, `${CARDS}:${date}`, date) ?? []);
  useEffect(() => { saveDraft(owner, `${CARDS}:${date}`, date, extra); }, [owner, date, extra]);
  const logged = dayOrder(store.entries, date);
  // Readiness S4: the day's READY tile and week plan (learn/schedule), as the day started; its session for today is Today's
  // suggestion (the plan may reorder the program's days).
  const isToday0 = date === today;
  // Item 06's light week as tapped on this phone (a tap bumps deloadTaps), read here first: the tile reads it too.
  const [deloadTaps, setDeloadTaps] = useState(0);
  const tapped = tappedLight(owner);
  const before = useSameRefs(store.entries.filter((e) => e.date < today));
  const gymCtx = useMemo(() => (gyms.active ? { available: availableSet(gyms.active, [...PROGRAM_LIFTS, ...exerciseNames(before as SetEntry[]), ...gyms.active.include]), include: gyms.active.include } : {}), [gyms.active, before]);
  // No program: the quick day for the time he usually has (as Suggested today builds it), the session it reads.
  const quickForReady = useMemo(() => {
    if (programs.program || !isToday0) return null;
    const warm = (ex: string) => warmupCount(before as SetEntry[], ex, today);
    const size = sizing(before, today, { warmups: warm, knee: kneePlan(before, today) ?? undefined });
    const mins = usualMinutes(before as SetEntry[], today);
    return quickDay(profile, before as SetEntry[], today, (sl) => size.seconds(sl) <= mins * 60, gymCtx);
  }, [programs.program, isToday0, before, today, profile, gymCtx]);
  // The week's rings (owner, 2026-11-21): the viewed day's calendar week against both goals (domain/weekGoal).
  const week = useMemo(() => ({ goals: goalsFor(profile, store.entries)(date), count: weekCount(store.entries, date) }), [profile, store.entries, date]);
  const readyIn: ReadyInput = useMemo(() => ({ entries: store.entries, body: body.days, program: programs.program, plans: programs.plans, profile, quick: quickForReady, today, tz: ZONE, tapped }),
    [store.entries, body.days, programs.program, programs.plans, profile, quickForReady, today, owner, deloadTaps]); // `tapped` changes only with a tap
  const morning = useMemo(() => (isToday0 ? readyMorning(readyIn) : null), [isToday0, readyIn]);
  const suggested = morning ? suggestedDay(morning) : null;
  // Readiness S5 (owner Q6): the plan's rest dates for the Worker's reminder, from the plan as it stands (after a set today, with
  // today's session in it, so the days after it can rest on it). Read once the log settles; a refinement, never a reason to fail.
  const loggedToday = isToday0 && store.entries.some((e) => e.date === today);
  useEffect(() => {
    if (!PUSH_ON || !isToday0 || !morning) return;
    const t = setTimeout(() => { try { setRestDates(restDatesOf(loggedToday ? readyNow(readyIn) : morning, today)); } catch { /* the reminder as before */ } }, 500);
    return () => clearTimeout(t);
  }, [isToday0, morning, loggedToday, readyIn, today]);
  const plan = todayPlanFor(programs, store.entries, date, isToday0 ? suggested : null);
  // The lifts today's plan holds (its skips and swaps in), for Ready › Why's muscles (IA A9); with no program, the quick day.
  // A plan not saved yet is a new object each render, so it's keyed by what it says.
  const planSig = plan && JSON.stringify(plan);
  const todaySlots = useMemo(() => (programs.program && plan ? planSlots(programs.program, plan) : quickForReady ?? []),
    [programs.program, planSig, quickForReady]);
  // The day's δ for his rest knees (item 17): the timer and the plan's length use the same (keyed by planSig, above).
  const restDelta = useMemo(() => (programs.program && plan ? dayRestDelta(programs.program, plan, store.entries, (ex) => settings.get(ex).rest) : DELTA),
    [programs.program, planSig, store.entries, settings]);
  // Item 06: a light week on the day (started here, or read from the log's light sets), and, on today outside one, whether his
  // strength is down across lifts with a second signal: then a light week is offered, and rotation offers wait.
  const light = lightOn(owner, store.entries, date);
  const sys = useMemo(() => (date === today ? systemic(store.entries, body.days, today, tapped) : null),
    [store.entries, body.days, today, date, deloadTaps]); // `tapped` changes only with a tap, which bumps deloadTaps
  const offerDeload = sys?.verdict === 'deload' && !deloadSnoozed(owner, today);
  // `extra` is the day's card order: logging a set must not move an added card. Lifts logged elsewhere come first.
  // Planned lifts keep the plan's order, whichever was opened first.
  const lifting = store.entries.some((e) => e.date === today);
  const cards = inPlanOrder([...logged.filter((l) => !extra.some((x) => sameExercise(l, x))), ...extra], programs.program && plan ? plannedNames(programs.program, plan) : []);
  // Record the day once a working set is logged, so rotation and adherence don't depend on tapping the plan.
  // Only today: looking back at an older day must not record it and move today's rotation.
  useEffect(() => {
    if (!programs.program || date !== today) return;
    const r = planToRecord(programs.program, programs.plans, store.entries, date, suggested);
    if (r) void programs.savePlan(r);
  }, [programs.program, programs.plans, programs.savePlan, store.entries, date, today, suggested]);
  const addCard = (n: string) => setExtra((xs) => (xs.some((x) => sameExercise(x, n)) ? xs : [...xs, n]));
  // The planned slot a lift on today's cards fills (swaps applied), if any.
  const slotFor = (n: string) => (programs.program && plan
    ? (plan.quick != null ? plan.slots ?? [] : (programs.program.days[plan.day] ?? programs.program.days[0]).slots).find((s) => sameExercise(plan.swaps[s.exercise] ?? s.exercise, n))
    : undefined);
  /** Today's plan skips the slot `n` fills (the program left as it is): the slot skipped, or null when there was none to skip. */
  const skipFor = (n: string): string | null => {
    const slot = slotFor(n);
    const skipped = slot && plan && !plan.skips.includes(slot.exercise) ? slot.exercise : null;
    if (skipped && plan) void programs.savePlan({ ...plan, skips: [...plan.skips, skipped] });
    return skipped;
  };
  const unskip = (skipped: string | null) => { if (skipped && plan) void programs.savePlan({ ...plan, skips: plan.skips.filter((x) => x !== skipped) }); };
  // A rest running for this lift's next set has nothing to lead to now.
  const endRestFor = (n: string) => { if (date === today && currentRest()?.card === n.toLowerCase()) closeTimers(); };
  // Owner, 2026-11-30 (a lift's sets were lost to its ×): the × on an open card is Done. Its card folds (the card does that) and
  // its planned sets still to do are skipped for today, so the plan and Up Next go on past it; nothing is deleted. A card with
  // nothing logged on it goes, as there is nothing to fold. Undo for 5 s takes the skip back and opens the card again.
  const [finished, setFinished] = useState<{ name: string; skipped: string | null; left: number; at: number } | null>(null);
  useLayoutEffect(() => { if (!finished) return; const t = setTimeout(() => setFinished(null), 5000); return () => clearTimeout(t); }, [finished]);
  const doneCard = (n: string) => {
    const done = store.entries.filter((e) => e.date === date && sameExercise(e.exercise, n) && countsAsSet(e)).length;
    const planned = plannedSets(programs.program, plan, n);
    const any = store.entries.some((e) => e.date === date && sameExercise(e.exercise, n));
    const at = any ? -1 : extra.findIndex((x) => sameExercise(x, n));
    if (!any) setExtra((xs) => xs.filter((x) => !sameExercise(x, n)));
    endRestFor(n);
    setRemoved(null);
    setFinished({ name: n, skipped: skipFor(n), left: planned != null ? Math.max(0, planned - done) : 0, at });
  };
  const undoDone = () => {
    const f = finished;
    if (!f) return;
    unskip(f.skipped);
    if (f.at >= 0) setExtra((xs) => (xs.some((x) => sameExercise(x, f.name)) ? xs : [...xs.slice(0, f.at), f.name, ...xs.slice(f.at)]));
    else setGo({ to: f.name, open: true });
    setFinished(null);
  };
  // Item 8 (owner): deleting a lift off today is a swipe, and asks first (SwipeRemove, owner 2026-11-30). Its sets today go with
  // it; a planned lift is skipped for today, the program left as it is. Undo for 5 s puts back the sets, the card where it was,
  // and the plan; after that the sets stay in More › Deleted sets for 30 days.
  const [removed, setRemoved] = useState<{ name: string; sets: SetEntry[]; at: number; skipped: string | null } | null>(null);
  useLayoutEffect(() => { if (!removed) return; const t = setTimeout(() => setRemoved(null), 5000); return () => clearTimeout(t); }, [removed]);
  const removeCard = async (n: string) => {
    const sets = store.entries.filter((e) => e.date === date && sameExercise(e.exercise, n));
    if (sets.length && !(await store.removeMany(sets.map((e) => e.id)))) return;
    const at = extra.findIndex((x) => sameExercise(x, n));
    setExtra((xs) => xs.filter((x) => !sameExercise(x, n)));
    endRestFor(n);
    setFinished(null);
    setRemoved({ name: n, sets, at, skipped: skipFor(n) });
  };
  const undoRemove = async () => {
    const r = removed;
    if (!r || (r.sets.length && !(await store.restoreMany(r.sets)))) return;
    if (r.at >= 0) setExtra((xs) => (xs.some((x) => sameExercise(x, r.name)) ? xs : [...xs.slice(0, r.at), r.name, ...xs.slice(r.at)]));
    unskip(r.skipped);
    setRemoved(null);
  };
  const setsOn = (n: string) => store.entries.filter((e) => e.date === date && sameExercise(e.exercise, n)).length;
  // Null = automatic: open while the day has lifts left, folded once every planned lift is done or skipped.
  const [planOpen, setPlanOpen] = useState<boolean | null>(null);
  // A new card lands at the bottom, off-screen: bring it up. The plan stays as it was; it's the list of what's next.
  // A folded (finished) card the plan sends you to opens. Each request is used once, by the render that shows its card,
  // and stays in state after: clearing it would take Today through another render for nothing.
  // `quiet`: open it without the jump (a superset's switch brings it up itself).
  const [go, setGo] = useState<{ to: string; open: boolean; quiet?: boolean } | null>(null);
  const used = useRef<typeof go>(null);
  const openReq = go !== used.current && go?.open ? go : null;
  // When he last tapped each card, or the plan sent him to it: with the sets' own times, which lift he's on (domain/upNext onLift).
  const touched = useRef(new Map<string, number>());
  const touch = (n: string) => { touched.current.set(n.toLowerCase(), Date.now()); };
  const goTo = (n: string) => { touch(n); addCard(n); setGo({ to: n, open: true }); };
  useEffect(() => {
    if (!go || go === used.current || picking || swapFor) return;
    used.current = go;
    if (!go.quiet) document.querySelector(`[data-card="${CSS.escape(go.to.toLowerCase())}"]`)?.scrollIntoView({ block: 'start' });
  }, [go, picking, swapFor]);
  // The weight the card will suggest, worked out the same way, so the row tells you what to load before you open it: a lift with
  // nothing of its own shows the start it will (an estimate from the lift it was swapped in for, or one like it; bodyweight).
  const loadFor = (ex: string, sets: number): number | null => {
    const st = settings.get(ex, isHoldLift(ex, store.entries));
    const from = plan ? Object.entries(plan.swaps).find(([, to]) => sameExercise(to, ex))?.[0] : undefined;
    return suggest(store.entries, ex, st, date, sets, !!light, gyms.active?.name, from).weight;
  };
  const left = programs.program && plan ? leftToDo(programs.program, plan, store.entries) : [];
  const done = !!programs.program && !!plan && left.length === 0 && store.entries.some((e) => e.date === date && isWorking(e));
  const open = planOpen ?? !done;
  const hasPlan = date >= today || programs.plans.some((p) => p.date === date) || logged.length > 0;

  // Finishing (owner, 2026-10-20; domain/finish): the session closes on Finish, or by itself once nothing has been logged for his
  // quiet time (learn/session quietAfter), never while a rest is still on the timer; a set logged after opens it again. Then, or
  // once everything planned is done, the plan turns into the day's summary. Today only (the session day, past midnight too).
  const [finishRev, setFinishRev] = useState(0);
  const fin = useMemo(() => finishedOn(owner, date), [owner, date, finishRev]);
  const isToday = date === today;
  const quiet = useMemo(() => (isToday ? quietAfter(store.entries, date)?.seconds ?? null : null), [store.entries, date, isToday]);
  const closeAt = (now: number) => sessionClose(store.entries, date, now, { quiet, tapped: fin.done, restUntil: currentRest()?.until });
  const close = closeAt(Date.now());
  // Each minute (and on coming back), whether it has closed since: only a change renders Today (a minute going by renders nothing).
  const [, recheck] = useReducer((n: number) => n + 1, 0);
  const howNow = useRef<() => boolean>(() => false);
  howNow.current = () => isToday && closeAt(Date.now()).how !== close.how;
  useEffect(() => onMinute(() => { if (howNow.current()) recheck(); }), []);
  const worked = store.entries.some((e) => e.date === date && isWorking(e));
  const summary = isToday && showSummary(close, done, fin.more ?? null, worked);
  // Closed by itself: the Finish bar and any rest go, and the rest's lock-screen alert is called off.
  useEffect(() => { if (isToday && close.how === 'auto') closeTimers(); }, [isToday, close.how]);
  // The summary has been on screen: a session that closes by itself later doesn't wait for the next open (below).
  useEffect(() => { if (summary && !fin.seen) markFinished(owner, date, { seen: true }); }, [summary, fin.seen, owner, date]);
  // The plan's last planned set (owner: "a set timer still starts after my last one"): no rest, Finish or Keep going instead.
  const completesPlan = isToday && programs.program && plan
    ? (after: SetEntry[]) => leftToDo(programs.program!, plan, store.entries).length > 0 && leftToDo(programs.program!, plan, after).length === 0
    : undefined;
  const onPlanDone = (resume: () => void) => offerFinish({ resume, finish: () => { markFinished(owner, date, { done: Date.now() }); setFinishRev((n) => n + 1); } });
  const addMore = () => { markFinished(owner, date, { more: Date.now() }); setFinishRev((n) => n + 1); setPlanOpen(true); };
  // A session before today's that closed by itself while the app was away: its summary waits for the next open, until dismissed
  // or today's first set (a week back at most).
  const lastDay = useMemo(() => {
    if (!isToday || logged.length) return null;
    const d = store.entries.reduce((m, e) => (e.date < date && e.date >= addDays(date, -7) && e.date > m && isWorking(e) ? e.date : m), '');
    return d || null;
  }, [store.entries, date, isToday, logged.length]);
  const lastUnseen = lastDay != null && !finishedOn(owner, lastDay).seen ? lastDay : null;

  // Supersets, noticed from the day's log: lifts gone round with short switches. "Not a superset" holds for the day.
  const [notSuper, setNotSuper] = useState(() => notSupersets(owner, date));
  // His gap model (learn/switch), fitted on the days before this one: what tells a switch from a rest, and his switch's length.
  const model = useMemo(() => gapModel(store.entries, date, allNotSupersets(owner)), [store.entries, date, owner, notSuper]);
  // Last session's groups start today's from the first set, for a session with all of a group's lifts (cards or planned).
  const session = [...cards, ...(programs.program && plan ? plannedNames(programs.program, plan).filter((n) => plannedSets(programs.program, plan, n) != null) : [])].join('\n');
  const last = useMemo(() => lastSupersets(store.entries, date, model, { lifts: session.split('\n'), dismissedOn: (d) => notSupersets(owner, d) }),
    [store.entries, date, model, owner, session]);
  // Suggested supersets (owner, 2026-11-22): today's planned lifts he has done as a pair at this gym, low overlap, grouped in
  // the plan (domain/supersetPlan). Swap order and Not today hold for the day; a suggested pair starts today's groups in its order.
  const [pairTaps, setPairTaps] = useState(0);
  const gymName = gyms.active?.name;
  const pairHist = useMemo(() => pairHistory(store.entries, date, model, gymName), [store.entries, date, model, gymName]);
  const planLifts = programs.program && plan ? planSlots(programs.program, plan).filter((s) => s.minutes == null) : [];
  const planKey = planLifts.map((s) => `${s.exercise}:${s.sets}`).join('|');
  const pace = useMemo(() => paces(store.entries), [store.entries]);
  const pairs = useMemo(() => pairsFor(planLifts.map((s) => s.exercise), pairHist, {
    sets: (x) => planLifts.find((s) => sameExercise(s.exercise, x))?.sets ?? 3, straight: (x) => pace.perSet.get(settingsKey(x)),
    swapped: supersetOrder(owner, date), skip: new Set(notSuper.filter((k) => k.length === 2).map((k) => pairId(k[0], k[1]))),
  }), [planKey, pairHist, pace, owner, date, notSuper, pairTaps]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestedCarry = pairs.map((p) => ({ lifts: [...p.lifts], keys: p.lifts.map(settingsKey) }));
  const groupsIn = (entries: SetEntry[]) => supersets(entries, date, model, { dismissed: notSuper, planned: (ex) => plannedSets(programs.program, plan, ex),
    carried: [...suggestedCarry, ...last.filter((c) => !suggestedCarry.some((s) => s.keys.some((k) => c.keys.includes(k))))] });
  const groups = groupsIn(store.entries);
  const groupOf = (n: string) => groups.find((g) => g.live && g.lifts.some((x) => sameExercise(x, n)));
  // After the set `id`, inside a group with a lift still to go in the round: that lift, and the switch to it (timing.switchFor),
  // moved by the day's rests and this group's switches so far.
  const switchAfter = (entries: SetEntry[], id: string): { to: string; seconds: number; parts: RestPart[] } | undefined => {
    const g = groupsIn(entries).find((x) => x.after.has(id)), to = g?.after.get(id);
    const from = entries.find((e) => e.id === id);
    if (!g || !to || !from) return undefined;
    const day = timedWorking(entries, date);
    // The partner's set itself: his median for it once timed (timing.setWork), else 4 s a rep of its last set today.
    const reps = day.findLast((e) => sameExercise(e.exercise, to))?.reps;
    return { to, ...switchFor(model, from.exercise, to, { rests: restsOf(day), switches: switchesOf(day, g.keys, g.after) }, setWork(setWorks(entries), to, reps)) };
  };
  // After the set `id`, when it ended a round of a group: the group's lifts, for whichever starts the next round.
  const roundAfter = (entries: SetEntry[], id: string): readonly string[] | undefined => {
    const g = groupsIn(entries).find((x) => x.after.has(id));
    return g && g.after.get(id) === null ? g.lifts : undefined;
  };
  const dismiss = (g: Superset) => { markNotSuperset(owner, date, g.keys); setNotSuper(notSupersets(owner, date)); revertSwitch(); };
  const pairActs = {
    swap: (p: PairPlan) => { setSupersetOrder(owner, date, p.id, settingsKey(p.lifts[1])); setPairTaps((n) => n + 1); },
    notToday: (p: PairPlan) => { markNotSuperset(owner, date, p.keys); setNotSuper(notSupersets(owner, date)); },
  };
  // After a set with another lift to go in the round, that lift's card comes up, ready for its set. A new request each time,
  // so the same lift comes up again; not cleared after, which would render Today again.
  // `partner`: a superset's switch (not the rest banner's tap): the partner's card is outlined until a set lands on it.
  // Every switch in a superset, a round's end too (owner, 2026-11-30): a smooth glide to the card's top just under the notch,
  // its Add set clear of the timer's bar and the tab bar, re-aimed as the page settles (switchScroll). The card opens if it was
  // folded by hand, so its form is there.
  const [switchTo, setSwitchTo] = useState<{ to: string; partner?: number } | null>(null);
  const bringUp = (to: string, partner?: number) => { holdScrolls(); addCard(to); setGo({ to, open: true, quiet: true }); setSwitchTo({ to, partner }); };
  useEffect(() => {
    if (!switchTo) return;
    const card = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(switchTo.to.toLowerCase())}"]`);
    if (!card) { releaseScrolls(); return; }
    card.querySelector<HTMLElement>('.card-head .link')?.focus({ preventScroll: true });
    return glideTo(card, { watch: inner.current, room: (px) => { const o = outer.current; if (o) { floor.current = o.offsetHeight + px; o.style.minHeight = `${floor.current}px`; } } });
  }, [switchTo]);
  // The rest banner tapped (on any screen): that lift's card comes up the same way, opened (and added, should it be the plan's
  // next lift without a card yet). Taken once. A picker in the cards' place (Add exercise, Swap) goes first (owner, 2026-11-23);
  // a Week row day shown in today's place has the rest bar on screen, so no banner comes over it.
  const ask = useLiftAsk();
  useEffect(() => {
    if (!ask) return;
    takeLiftAsk();
    setPicking(false); setSwapFor(null);
    touch(ask.lift);
    bringUp(ask.lift);
  }, [ask]);

  // A card folding shrinks the page; near the bottom the browser then clamps the scroll and the page jumps. The screen
  // keeps the tallest height it has had, letting the extra go once it is below the viewport, where losing it moves nothing.
  const outer = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), floor = useRef(0);
  const shown = !picking && !(swapFor && plan);
  useLayoutEffect(() => {
    const o = outer.current, i = inner.current;
    if (!o || !i) return;
    floor.current = 0;
    const ro = new ResizeObserver(() => { if (i.offsetHeight > floor.current) { floor.current = i.offsetHeight; o.style.minHeight = `${floor.current}px`; } });
    ro.observe(i);
    // Not while a switch glides down to a card: the room it made below is still below the screen until it lands.
    const onScroll = () => {
      if (switchScrolling()) return;
      const f = Math.max(i.offsetHeight, Math.min(floor.current, innerHeight - o.getBoundingClientRect().top));
      if (f < floor.current) { floor.current = f; o.style.minHeight = `${floor.current}px`; }
    };
    addEventListener('scroll', onScroll, { passive: true });
    return () => { ro.disconnect(); removeEventListener('scroll', onScroll); };
  }, [shown]);

  const available = useMemo(() => (gyms.active ? availableSet(gyms.active, [...PROGRAM_LIFTS, ...exerciseNames(store.entries), ...gyms.active.include]) : undefined),
    [gyms.active, store.entries]);
  // Owner decision 2: at a 3-week block boundary, the program offers to step toward his ranges (never by itself).
  const ctx = useMemo(() => (available ? { available, include: gyms.active!.include } : {}), [available, gyms.active]);
  const [updateTaps, setUpdateTaps] = useState(0);
  const [replaced, setReplaced] = useState<Program | null>(null);
  useEffect(() => { if (!replaced) return; const t = setTimeout(() => setReplaced(null), 8000); return () => clearTimeout(t); }, [replaced]);
  const update = useProgramUpdate({ owner, program: date === today ? programs.program : null, entries: store.entries, body: body.days, profile, today, ctx, keptRest: undefined, taps: updateTaps });

  // A stalled lift's next variation, on its card: today only, for a lift in the program, before its first working set
  // (once it's started, switching would only muddle today's plan). Worked out once per lift per log change.
  const rotations = useMemo(() => new Map<string, { r: Rotation; carry: Carry | null; known: boolean } | null>(), [store.entries, today, programs.program, available, settings.get, body.days, deloadTaps]);
  const rotationOf = (n: string) => {
    const k = n.toLowerCase();
    if (!rotations.has(k)) {
      const r = rotation(store.entries, n, today, { available, include: gyms.active?.include, program: programs.program, body: body.days, light: tapped });
      rotations.set(k, r && { r, carry: carryOver(store.entries, r.from, r.to, today, settings.get(r.to)), known: store.entries.some((e) => sameExercise(e.exercise, r.to)) });
    }
    return rotations.get(k)!;
  };
  const [switched, setSwitched] = useState<{ from: string; to: string; undo: () => Promise<void> } | null>(null);
  useEffect(() => { if (!switched) return; const t = setTimeout(() => setSwitched(null), 8000); return () => clearTimeout(t); }, [switched]);
  const rotate = async (r: Rotation, carry: Carry | null) => {
    const undo = await applyRotation(r, carry, programs, settings, today, plan);
    // The new lift's card takes the old one's place.
    setExtra((xs) => (xs.some((x) => sameExercise(x, r.from)) ? xs.map((x) => (sameExercise(x, r.from) ? r.to : x)) : [...xs, r.to]));
    setGo({ to: r.to, open: true });
    setSwitched({ from: r.from, to: r.to, undo });
  };
  const undoRotate = async () => {
    if (!switched) return;
    const { from, to, undo } = switched;
    setSwitched(null);
    await undo();
    setExtra((xs) => xs.map((x) => (sameExercise(x, to) ? from : x)));
    setGo({ to: from, open: false });
  };
  const asideFor = (n: string) => {
    // Just switched: the new lift's card says so, with the undo, where you're looking.
    if (switched && sameExercise(switched.to, n)) {
      return <p className="undo-note rotate-undo" role="status"><span>Switched from {switched.from}.</span><button className="mini" onClick={() => void undoRotate()}>Undo</button></p>;
    }
    if (date !== today || store.entries.some((e) => e.date === date && sameExercise(e.exercise, n) && isWorking(e))) return null;
    // Likelier than not to hurt again (item 08): a swap for today's plan, when it's planned.
    const pain = persistentPain(store.entries, n, today);
    const planned = programs.program && plan && plannedNames(programs.program, plan).some((p) => sameExercise(p, n))
      ? Object.entries(plan.swaps).find(([, to]) => sameExercise(to, n))?.[0] ?? n : null;
    const lastPain = pain ? store.entries.reduce((d, e) => (sameExercise(e.exercise, n) && hurts(e) && e.date > d ? e.date : d), '') : '';
    const sore = pain && <PainPrompt owner={owner} lift={n} pain={pain} lastPain={lastPain} onSwap={planned ? () => setSwapFor(planned) : undefined} />;
    const x = programs.program && inProgram(programs, n) ? rotationOf(n) : null;
    // No swap offered: the softer note, a lift with no new best for 3 weeks (owner 2026-10-29), in or out of the program.
    const fl = !x ? flatFor(store.entries, n, today) : null;
    const rot = x ? <RotationSuggestion owner={owner} r={x.r} carry={x.carry} known={x.known} today={today} onSwitch={() => void rotate(x.r, x.carry)} />
      : fl && <FlatNote owner={owner} lift={n} flat={fl} today={today} />;
    return sore || rot ? <>{sore}{rot}</> : null;
  };
  // The week as Ready's Week row shows it, for the day tapped (only while one is).
  const lookWeek = useMemo(() => (look && morning ? stripView(worked ? readyNow(readyIn) : morning, store.entries) : null), [look, morning, worked, readyIn, store.entries]);
  if (look && isToday0 && lookWeek) {
    const label = fmtDay(look, today);
    return (
      <div>
        <div className="today-head">
          <div className="day-switch review-head">
            <button className="mini review-back" onClick={() => pick(today)}><Icon name="chev-left" size={28} sw={2} />Back to today</button>
            <h1>{label}</h1>
          </div>
        </div>
        <WeekCard s={lookWeek} shown={look} onPick={pick} />
        {look < today ? <PastDay entries={store.entries} date={look} onOpen={onOpen} /> : <PlannedDay d={lookWeek.days.find((d) => d.date === look)} label={label} entries={store.entries} settings={settings} />}
        <RestTimer />
      </div>
    );
  }
  if (picking) return <ExercisePicker recent={exerciseNames(store.entries)} gym={gyms.active} onCancel={() => setPicking(false)}
    onPick={(n) => { goTo(n); setPicking(false); }} />;
  // The day's other lifts (planned and logged): a swap never suggests one of them or another variation of one.
  const swapSession = swapFor && plan ? [...(programs.program ? planSlots(programs.program, plan).map((s) => s.exercise) : []), ...logged]
    .filter((n) => !sameExercise(n, plan.swaps[swapFor] ?? swapFor)) : [];
  if (swapFor && plan) return <ExercisePicker recent={exerciseNames(store.entries)} gym={gyms.active} title={`Swap ${swapFor}`} suggested={swapSuggestions(swapFor, store.entries, date, 5, available, swapSession)} onCancel={() => setSwapFor(null)}
    onPick={(n) => {
      void programs.savePlan({ ...plan, swaps: { ...plan.swaps, [swapFor]: n } });
      // The replaced lift's card goes with it while nothing is logged on it today (a logged lift's card stays: it's in the log).
      const replaced = plan.swaps[swapFor] ?? swapFor;
      if (!store.entries.some((e) => e.date === date && sameExercise(e.exercise, replaced))) setExtra((xs) => xs.filter((x) => !sameExercise(x, replaced)));
      goTo(n); setSwapFor(null);
    }} />;

  // A tall lead buddy hangs into the title's right end (TodayLead): the rings go up beside the day arrows instead.
  const up = !!lead && !!onOpenBuddies && leadFit(lead.def, lead.held).tall;
  return (
    <div ref={outer}><div ref={inner}>
      <div className={`today-head has-rings${up ? ' rings-up' : ''}`}>
        <button type="button" className="today-rings" aria-haspopup="dialog" aria-label="This week" onClick={() => setWeekOpen(true)}>
          <WeekRings count={week.count} goals={week.goals} />
        </button>
        <div className="day-switch" data-tour="day">
          <button className="mini" aria-label="Previous day" onClick={() => onDay(addDays(date, -1))}><Icon name="chev-left" size={28} sw={2} /></button>
          <h1>{fmtDay(date, today)}</h1>
          <button className="mini" aria-label="Next day" disabled={date >= today} onClick={() => onDay(addDays(date, 1))}><Icon name="chev-right" size={28} sw={2} /></button>
        </div>
        {lead && onOpenBuddies && <TodayLead def={lead.def} name={lead.name} held={lead.held} onOpen={onOpenBuddies} />}
      </div>
      {weekOpen && (
        <StatsSheet title="This week" onClose={() => setWeekOpen(false)}>
          <p className="st-sub">Week of <b>{new Date(`${weekStart(date)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</b></p>
          <WeekSheet entries={store.entries} profile={profile} today={date}
            program={programs.program ? adherence(programs.program, programs.plans, store.entries, addDays(date, -27), date) : null} />
        </StatsSheet>
      )}
      {/* Which gym only matters once there's a choice of them. */}
      {gyms.gyms.length > 1 && gyms.active && <button className="gym-line" onClick={onOpenGym}><span>at <b className="pname">{gyms.active.name}</b></span><Icon name="chev-right" size={16} sw={2} /></button>}
      {/* Plan S6: one line once the last photos are N days old (picked on Photos); gone once he shoots or taps Not now. The first
          card on Today, above Ready (owner, 2026-11-30). */}
      {photoDue != null && onOpenPhotos && (
        <div className="card note-card photo-day" role="group" aria-label="Photo day">
          <span><b>Photo day</b> · {photoDue} days since your last photos</span>
          <span className="photo-day-acts">
            <button type="button" className="mini primary" onClick={onOpenPhotos}>Take them</button>
            <button type="button" className="mini" onClick={() => { snoozePhotoDay(owner, today); setPhotoTaps((n) => n + 1); }}>Not now</button>
          </span>
        </div>
      )}
      {/* Owner Q5: the tile at the top of Today, about today only; the Energy chips in it. */}
      {date === today && morning && <ReadyCard input={readyIn} morning={morning} body={body} worked={worked} sys={sys} slots={todaySlots} onOpenLift={onOpen} onPickDay={pick} />}
      {news && onOpenNews && (
        <button className="today-news" onClick={() => onOpenNews({ uid: news.uid, name: news.name })}>
          <Icon name="message" size={22} /><span><FriendName me={me} friend={news} bare inButton /> {news.text}</span><span className="small reply">tap to reply</span>
        </button>
      )}
      {date < today && <p className="card note-card past-day"><span>Logging to a past day</span><button className="mini" style={{ whiteSpace: 'nowrap' }} onClick={() => onDay(today)}>Back to today</button></p>}
      {carried && <p className="card note-card past-day"><span>{close.how ? `${fmtDay(today, today)}’s workout is done` : `Still logging ${fmtDay(today, today)}’s workout`}</span><button className="mini" style={{ whiteSpace: 'nowrap' }} onClick={onSplit}>Today</button></p>}
      {/* The pain question sits at the top: its 11:00 push lands on Today's top (push/routes). */}
      {date === today && <MorningCheck store={store} today={today} />}
      {/* A past day: its weigh-in, energy and cycle phase here (today's are in the tile). */}
      {date !== today && <><WeighIn body={body} date={date} /><Energy body={body} date={date} /><CycleRow date={date} /></>}
      {/* The daily spin (owner 2026-12-07, mock A's place): above the plan and the lift cards, the wheel until it's spun, then one
          slim row for the rest of the day. */}
      {date === today && spin && !lifting && <DailySpin entries={store.entries} profile={profile} today={today} spins={spin.spins} seedKey={spin.key} onSpin={spin.onSpin} />}
      {/* IA A1 (owner, 2026-10-21): the plan straight under Ready and the ping, so its first lift and target are on the first screen;
          the summary takes its place once every planned set is done. The other cards come after it. */}
      {summary && (
        <FinishCard entries={store.entries} date={date} today={today} profile={profile} program={programs.program} plans={programs.plans} how={close.how} body={body.days} settings={settings} owner={owner}
          planName={programs.program && plan ? (plan.quick != null ? FLEX_NAME : (programs.program.days[plan.day] ?? programs.program.days[0])?.name) : undefined} onMore={addMore}
          buddies={buddies} onOpenBuddies={onOpenBuddies} />
      )}
      {programs.program && plan && hasPlan && !summary && (
        <TodayPlan program={programs.program} plan={plan} entries={store.entries} past={date < today} open={open} onToggle={() => setPlanOpen(!open)} onEdit={onOpenProgram}
          buildQuick={(fits) => quickDay(profile, store.entries, date, fits, available ? { available, include: gyms.active!.include } : {})}
          onChange={(p) => void programs.savePlan(p)} onOpen={goTo} onSwap={setSwapFor} loadFor={loadFor} rangeFor={settings.get} keptRest={(ex) => settings.get(ex).rest} restDelta={restDelta}
          pairs={date === today ? pairs : []} onSwapPair={pairActs.swap} onPairNotToday={pairActs.notToday} />
      )}
      {/* No program: where the plan goes, the way to build one (the header's Program button moved to the plan). */}
      {!programs.program && date === today && (
        <p className="card note-card no-program"><span>No program yet</span>
          <button type="button" className="plan-edit" data-tour="program" onClick={onOpenProgram}>Program<Icon name="chev-right" size={18} sw={2} /></button></p>
      )}
      {/* No program: a quick session from what the week is behind on, once there's a history to go by. Never on a past day. */}
      {!programs.program && date === today && !summary && store.entries.some((e) => e.date < date) && (
        <SuggestedToday profile={profile} entries={store.entries} date={date} gym={gyms.active} loadFor={loadFor} onOpen={goTo} />
      )}
      {date === today && <TodayDigest owner={owner} entries={store.entries} profile={profile} today={today} recap={recap} />}
      {light && <LightWeekLine to={light.to} today={today} onEnd={() => { endLight(owner, store.entries, date); snoozeDeload(owner, today); setDeloadTaps((n) => n + 1); }} />}
      {offerDeload && sys && <DeloadPrompt s={sys} onStart={() => { startLight(owner, today); setDeloadTaps((n) => n + 1); }} onLater={() => { snoozeDeload(owner, today); setDeloadTaps((n) => n + 1); }} />}
      {date === today && update && programs.program && <ProgramUpdateCard owner={owner} program={programs.program} update={update}
        onUpdate={(next) => { setReplaced(programs.program); void programs.save(next); }} onLater={() => setUpdateTaps((n) => n + 1)} />}
      {replaced && <p className="undo-note" role="status">Program updated. <button className="mini" onClick={() => { void programs.save(replaced); setReplaced(null); }}>Undo</button></p>}
      {/* A session that closed while the app was away: one line, into History at that day (seen once opened). */}
      {lastUnseen && <LastWorkoutLine entries={store.entries} date={lastUnseen} today={today} profile={profile}
        onOpen={() => { markFinished(owner, lastUnseen, { seen: true }); setFinishRev((n) => n + 1); onOpenDay?.(lastUnseen); }} />}
      {cards.length === 0 && <p className="muted">{date < today ? 'Nothing logged that day.' : 'Nothing logged yet today.'}</p>}
      {cards.map((n) => <SwipeRemove key={n.toLowerCase()} onRemove={() => void removeCard(n)} confirm={setsOn(n) > 0 ? `Delete ${plural(setsOn(n), 'set')}?` : null}><ExerciseCard exercise={n} date={date} today={today} store={store} settings={settings} onOpen={onOpen} onDone={() => doneCard(n)}
        plannedSets={plannedSets(programs.program, plan, n)} plannedMinutes={plannedMinutes(programs.program, plan, n)} gym={gyms.active?.name} plates={platesOf(gyms.active)} who={who} left={hasPlan ? left : []} onGo={goTo}
        swappedFrom={plan ? Object.entries(plan.swaps).find(([, to]) => sameExercise(to, n))?.[0] : undefined}
        openReq={openReq && sameExercise(openReq.to, n) ? openReq : null}
        supersetWith={groupOf(n)?.lifts.filter((x) => !sameExercise(x, n))} onNotSuperset={() => { const g = groupOf(n); if (g) dismiss(g); }}
        switchAfter={switchAfter} roundAfter={roundAfter} plannedOf={(ex) => plannedSets(programs.program, plan, ex)} onSwitch={(to) => bringUp(to, Date.now())}
        partnerReady={!!switchTo?.partner && sameExercise(switchTo.to, n) && !store.entries.some((e) => e.date === date && sameExercise(e.exercise, n) && doneAt(e) >= switchTo.partner!)} aside={asideFor(n)} restDelta={restDelta} light={!!light}
        completesPlan={completesPlan} onPlanDone={onPlanDone} onTouch={() => touch(n)}
        onLiftAfter={(after) => onLift({ exercise: n, entries: after, date, planned: (ex) => plannedSets(programs.program, plan, ex), lifts: cards, touched: (l) => touched.current.get(l.toLowerCase()) })} /></SwipeRemove>)}
      {/* Once a set is in today, the spin goes under the lifts: the card you're logging on keeps the first screen (setform). */}
      {date === today && spin && lifting && <DailySpin entries={store.entries} profile={profile} today={today} spins={spin.spins} seedKey={spin.key} onSpin={spin.onSpin} />}
      {removed && (
        <p className="remove-toast" role="status"><span>{removed.name} removed from today{removed.sets.length > 0 && ` · ${plural(removed.sets.length, 'set')} deleted`}</span>
          <button type="button" className="mini" onClick={() => void undoRemove()}>Undo</button></p>
      )}
      {finished && (
        <p className="remove-toast" role="status"><span>{finished.name} done{finished.left > 0 && ` · ${plural(finished.left, 'planned set')} skipped`}</span>
          <button type="button" className="mini" onClick={undoDone}>Undo</button></p>
      )}
      {/* Below the cards, so the card you're logging on never moves down. */}
      {!summary && <SessionSummary entries={store.entries} date={date} past={date < today} />}
      <button className="wide add-exercise" data-tour="add" onClick={() => setPicking(true)}>Add exercise</button>
      <RestTimer />
    </div></div>
  );
}

/**
 * The lead beside the day, holding what its card does (ui/buddies/BuddySprite: placed, guessed, else on the anchor). What it holds
 * stays in the room the lead has (BOX.today, up to the status backdrop): the sprite gives up the height the item rises above it,
 * and one too tall to sit on the slot's floor hangs that much lower from the top, so nothing covers the arrows or the status bar.
 * An item held low, below its feet, lifts it off the slot's floor by as much, so it never hangs onto the week rings' button under
 * the slot; when that lift would take it past the room's top, it counts as tall (the rings go up).
 */
/** How the lead buddy sits in the header: its room, the rise its held item needs, the lift one held low needs, and whether it's tall (hangs from the top into the title's right end). */
function leadFit(def: BuddyDef, held?: string) {
  const room = [BOX.today[0], BOX.today[1] - heldRise(def, 3, BOX.today, held)] as const, rise = heldRise(def, 3, room, held);
  const drop = heldDrop(def, 3, room, held), size = drawnSize(def, 3, room)[1];
  const tall = size + rise + drop > 60;
  return { room, rise, drop: tall ? 0 : drop, tall };
}

function TodayLead({ def, name, held, onOpen }: { def: BuddyDef; name: string; held?: string; onOpen: () => void }) {
  const { room, rise, drop, tall } = leadFit(def, held);
  return (
    <button className="today-buddy" aria-label={`${name}, your lead buddy: open Buddies`} onClick={onOpen} style={{ '--rise': `${rise}px`, '--drop': `${drop}px` } as CSSProperties}>
      <BuddySprite def={def} scale={3} box={room} held={held} className={tall ? 'tall' : undefined} />
    </button>
  );
}
