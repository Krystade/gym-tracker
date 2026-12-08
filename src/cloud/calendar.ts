import type { CalEvent } from '../domain/ics';
import { WORKER_URL } from '../push/config';
import type { Cloud } from './firebase';

// The calendar feed's cloud side (opt-in, More › Notifications). The phone publishes the next two weeks' events (domain/glance,
// titles and times only) to calendars/{token}; the Worker serves them as an .ics at /cal/{token}.ics (worker/src/cal.ts),
// reading Firestore as nobody. users/{uid}/private/calendar names the account's one token, and firestore.rules let only that
// account write or delete the feed it names: a new token and the old feed's delete go in one write, so the old link dies with it.

export const calPath = (uid: string) => `users/${uid}/private/calendar`;
export const feedPath = (token: string) => `calendars/${token}`;

/** 24 random bytes as base64url: 32 characters, 192 bits. */
export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The https feed, and the webcal:// one iOS opens its Subscribe dialog for. */
export const feedUrl = (token: string) => `${WORKER_URL}/cal/${token}.ics`;
export const webcalUrl = (token: string) => feedUrl(token).replace(/^https?:\/\//, 'webcal://');

/** The feed's owner as firestore.rules check it: SHA-256 of "<uid>:<token>", hex. No uid in a document anyone with the link reads. */
export async function feedOwner(uid: string, token: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${uid}:${token}`));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const body = async ({ F }: Cloud, uid: string, token: string, events: readonly CalEvent[]) =>
  ({ v: 1, events: JSON.stringify(events), at: F.serverTimestamp(), o: await feedOwner(uid, token) });

/** The account's feed token, or null with none. */
export async function readFeed({ F, db }: Cloud, uid: string): Promise<string | null> {
  const t = (await F.getDoc(F.doc(db, calPath(uid)))).data()?.token;
  return typeof t === 'string' ? t : null;
}
const feedThere = async ({ F, db }: Cloud, token: string) => (await F.getDoc(F.doc(db, feedPath(token)))).exists();

/** A feed under a new token (turning it on, or Reset): an old one goes in the same write, and its link stops working. */
export async function startFeed(c: Cloud, uid: string, events: readonly CalEvent[]): Promise<string> {
  const { F, db } = c;
  const old = await readFeed(c, uid);
  const token = newToken();
  const b = F.writeBatch(db);
  if (old && await feedThere(c, old)) b.delete(F.doc(db, feedPath(old)));
  b.set(F.doc(db, calPath(uid)), { token });
  b.set(F.doc(db, feedPath(token)), await body(c, uid, token, events));
  await b.commit();
  return token;
}

/** Off: the feed and its token go (a subscribed calendar then gets a 404 and shows nothing new). */
export async function stopFeed(c: Cloud, uid: string): Promise<void> {
  const { F, db } = c;
  const old = await readFeed(c, uid);
  if (!old) return;
  const b = F.writeBatch(db);
  if (await feedThere(c, old)) b.delete(F.doc(db, feedPath(old)));
  await b.delete(F.doc(db, calPath(uid))).commit();
}

/** The events as they stand now, to the feed. Refused when the token isn't the account's any more (Reset on another phone). */
export async function publishFeed(c: Cloud, uid: string, token: string, events: readonly CalEvent[]): Promise<void> {
  await c.F.setDoc(c.F.doc(c.db, feedPath(token)), await body(c, uid, token, events));
}
