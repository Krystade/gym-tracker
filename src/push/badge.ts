import { record } from './store';

// The app icon's count: friends' unread (requests, gyms, pings, messages: client.syncBadge, as before), plus, with the opt-in
// icon badge on (More › Notifications), what's due today (domain/glance badgeCount). One number, set here only.

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
let unread = 0, due = 0;

/** The Badging API is here. On iOS it shows only with notification permission, from the Home Screen app. */
export const badgeSupported = () => typeof navigator !== 'undefined' && typeof (navigator as BadgeNav).setAppBadge === 'function';

function apply() {
  const nav = navigator as BadgeNav, n = unread + due;
  try { void (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {}); } catch { /* no badges here */ }
}

/** Friends' unread, as Friends counts it. */
export function setUnread(n: number): void { unread = Math.max(0, n); apply(); }

/**
 * What's due today (0 with the icon badge off), and the day it's for: kept for the service worker too, so a friend's push,
 * whose count is the unread alone, sets unread + due.
 */
export function setDue(n: number, date: string): void {
  due = Math.max(0, n);
  void record('due', { date, n: due }).catch(() => {});
  apply();
}

/** For the service worker: the due count kept for `today`, else 0. */
export const dueFor = (kept: { date: string; n: number } | undefined, today: string): number => (kept && kept.date === today && kept.n > 0 ? kept.n : 0);
