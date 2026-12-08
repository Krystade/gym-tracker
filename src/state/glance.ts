import type { CalEvent } from '../domain/ics';

// The widget substitutes' switches, on this phone (More › Notifications): the icon badge, and the calendar feed this phone
// publishes (its account and token; firestore.rules hold the account's one token in users/{uid}/private/calendar). Both off
// until turned on. `sent`: what was last published, so the same events aren't written again.

export interface GlanceLocal {
  badge?: boolean;
  cal?: { uid: string; token: string } | null;
  sent?: string;
}
const KEY = 'gym-tracker:glance';
const load = (): GlanceLocal => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as GlanceLocal; } catch { return {}; } };
const subs = new Set<() => void>();
export function saveGlance(patch: Partial<GlanceLocal>): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })); } catch { /* private mode: lives for the page */ }
  for (const f of subs) f();
}
export const glanceState = load;
export const subscribeGlance = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** The feed this phone publishes for account `uid`, if it's on for it. */
export const calFor = (uid: string | null | undefined): string | null => { const c = load().cal; return uid && c?.uid === uid ? c.token : null; };

/**
 * The events as they stand, from the app's data (state/useGlance registers it): what turning the feed on publishes at once, so a
 * calendar subscribed straight after isn't empty.
 */
let provider: (() => CalEvent[]) | null = null;
export const setEventsProvider = (f: (() => CalEvent[]) | null) => { provider = f; };
export function currentEvents(): CalEvent[] {
  try { return provider?.() ?? []; } catch { return []; }
}
