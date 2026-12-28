import { useEffect, useState, useSyncExternalStore } from 'react';
import { loadCloud } from '../cloud/firebase';
import { publishFeed, readFeed } from '../cloud/calendar';
import type { BodyDay } from '../domain/body';
import type { Gym } from '../domain/equipment';
import { badgeCount, calendarEvents, gymCtxOf, gymDueToday, quickSlots, type CalIn } from '../domain/glance';
import { photoDayDue, type PhotoMeta } from '../domain/photos';
import type { Profile } from '../domain/profile';
import type { DayPlan, Program } from '../domain/program';
import type { SetEntry } from '../domain/types';
import { activeProfileDb } from '../db/db';
import { setDue } from '../push/badge';
import { calFor, glanceState, saveGlance, setEventsProvider, subscribeGlance } from './glance';
import { tappedLight } from './lightWeek';
import { onPhotoDay, photoDaySnoozed, photoEvery } from './photoDay';

// The icon badge and the calendar feed (opt-in, More › Notifications), kept current for the person on screen: worked out a
// moment after the log, the plan, the photos or the day change, and each time the app comes back to the front. The badge is
// this phone's; the feed is published only for the signed-in account's own person (`uid`).

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const BADGE_MS = 1500, PUBLISH_MS = 3000;

export interface GlanceData {
  entries: readonly SetEntry[]; body: readonly BodyDay[]; program: Program | null; plans: readonly DayPlan[];
  /** The fitted profile, as Today reads it. */
  profile: Profile;
  photos: readonly PhotoMeta[]; gym: Gym | null; today: string;
  /** The account's uid when it is this person's; else null (no feed published). */
  uid: string | null;
}

function inputOf(d: GlanceData): CalIn {
  const owner = activeProfileDb();
  const before = d.entries.filter((e) => e.date < d.today);
  const quick = d.program?.days.length ? null : quickSlots(d.profile, before, d.today, gymCtxOf(d.gym, before));
  return {
    entries: d.entries, body: d.body, program: d.program, plans: d.plans, profile: d.profile, quick, today: d.today, tz: ZONE,
    tapped: tappedLight(owner), photos: d.photos, photoEvery: photoEvery(owner), photoSnoozed: photoDaySnoozed(owner),
    nowMin: (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })(),
  };
}

export function useGlance(d: GlanceData): void {
  const local = useSyncExternalStore(subscribeGlance, () => JSON.stringify(glanceState()));
  const badge = !!(JSON.parse(local) as ReturnType<typeof glanceState>).badge;
  const token = calFor(d.uid);
  // Coming back to the front, or a photo day put off: everything again (a day may have turned).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1); };
    document.addEventListener('visibilitychange', on);
    const off = onPhotoDay(() => setTick((n) => n + 1));
    return () => { document.removeEventListener('visibilitychange', on); off(); };
  }, []);
  const { entries, body, program, plans, profile, photos, gym, today, uid } = d;
  const deps = [entries, body, program, plans, profile, photos, gym, today, tick] as const;

  // What turning the feed on publishes at once.
  useEffect(() => {
    setEventsProvider(() => calendarEvents(inputOf({ entries, body, program, plans, profile, photos, gym, today, uid })));
    return () => setEventsProvider(null);
  }, [...deps, uid]);

  useEffect(() => {
    if (!badge) { setDue(0, today); return; }
    const t = setTimeout(() => {
      let n = 0;
      try {
        const i = inputOf({ entries, body, program, plans, profile, photos, gym, today, uid });
        n = badgeCount({ gym: gymDueToday(i), photo: photoDayDue(photos, today, i.photoEvery, i.photoSnoozed) != null });
      } catch { /* a count beside the app: never a reason to fail */ }
      setDue(n, today);
    }, BADGE_MS);
    return () => clearTimeout(t);
  }, [badge, ...deps]);

  useEffect(() => {
    if (!token || !uid) return;
    let live = true;
    const t = setTimeout(() => {
      void (async () => {
        const events = calendarEvents(inputOf({ entries, body, program, plans, profile, photos, gym, today, uid }));
        const key = `${token}|${JSON.stringify(events)}`;
        if (glanceState().sent === key) return;
        const c = await loadCloud();
        try {
          await publishFeed(c, uid, token, events);
          if (live) saveGlance({ sent: key });
        } catch (e) {
          // Not this account's token any more (Reset or off on another phone): take the account's as it is now.
          if ((e as { code?: string }).code !== 'permission-denied') return;
          const now = await readFeed(c, uid).catch(() => undefined);
          if (now !== undefined && live) saveGlance({ cal: now ? { uid, token: now } : null, sent: undefined });
        }
      })().catch(() => { /* offline: the next change or open tries again */ });
    }, PUBLISH_MS);
    return () => { live = false; clearTimeout(t); };
  }, [token, uid, ...deps]);
}

/** useGlance as a component that renders nothing: its own re-reads (the app back in front) re-render it alone. */
export function Glance(d: GlanceData): null { useGlance(d); return null; }
