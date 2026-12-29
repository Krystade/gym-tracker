// The app icon's count: what has arrived since the app was last open (owner, 2026-12-28). Only the service worker raises it, as
// a push comes: friends' requests, gyms, pings and messages, and, with the opt-in icon badge on (More › Notifications), the gym
// reminder. Opening the app clears it, read or not, and says once what it was for (ui/IconNote); what's unread keeps its dot
// in Friends.

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** The Badging API is here. On iOS it shows only with notification permission, from the Home Screen app. */
export const badgeSupported = () => typeof navigator !== 'undefined' && typeof (navigator as BadgeNav).setAppBadge === 'function';

export function clearIcon(): void {
  try { void (navigator as BadgeNav).clearAppBadge?.()?.catch(() => {}); } catch { /* no badges here */ }
}

/** What the icon counts, kept by the service worker till the app opens (push/store `waiting`). */
export interface Waiting {
  /** Friends' things, as the Worker counts them; and whether the gym reminder came. */
  n: number; gym: boolean;
  /** When the newest came, what it said, and where it opens. */
  at: number; title: string; body: string; route: string;
  /** A few words for each, newest first, no two the same. */
  from: string[];
}
export interface Arrived { kind: string | null; badge: number | null; at: number; title: string; body: string; route: string }
const KEEP = 3;

export const iconCount = (w: Waiting): number => w.n + (w.gym ? 1 : 0);

/** What waits with this push in, or null when the icon doesn't count it. `gymOn`: the opt-in icon badge. */
export function withPush(w: Waiting | undefined, p: Arrived, gymOn: boolean): Waiting | null {
  const gym = p.kind === 'remind' && gymOn;
  if (p.badge == null && !gym) return null;
  const words = p.kind === 'ping' || p.kind === 'message' || p.kind === 'remind' ? p.title : p.body || p.title;
  return {
    n: p.badge ?? w?.n ?? 0, gym: gym || !!w?.gym, at: p.at, title: p.title, body: p.body, route: p.route,
    from: [words, ...(w?.from ?? []).filter((x) => x !== words)].slice(0, KEEP),
  };
}

/** The note's words: the one thing itself, or how many and what. */
export const noteText = (w: Waiting): { title: string; body: string } =>
  (iconCount(w) === 1 ? { title: w.title, body: w.body } : { title: 'While you were away', body: w.from.join(' · ') });
