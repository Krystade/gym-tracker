import { buildIcs, parseEvents, TOKEN_RE } from '../../src/domain/ics';
import type { Env } from './env';
import { FirestoreError, getDoc } from './firestore';

// GET /cal/<token>.ics: the calendar feed (opt-in in the app, More › Notifications). The phone publishes its events to
// calendars/{token} (src/cloud/calendar.ts); this reads that document as nobody (firestore.rules let anyone get one by its
// token, none list them) and formats it (src/domain/ics.ts). No sign-in: a calendar app can't send one. An unknown token is 404.

export const CAL_ROUTE = /^\/cal\/([^/]+)\.ics$/;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
/** The UIDs' per-feed key: a hash of the token, so the token itself never shows in the feed. */
export const uidKey = async (token: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`gym-cal:${token}`))).slice(0, 16);

const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function serveCal(token: string, env: Env, head = false): Promise<Response> {
  if (!TOKEN_RE.test(token)) return text('not found', 404);
  // Per feed, as the app's routes are per account: a calendar polls hourly, so 60 a minute is never a real one.
  const { success } = await env.LIMIT.limit({ key: `cal:${token}` }).catch(() => ({ success: false }));
  if (!success) return text('slow down', 429);
  let d: Awaited<ReturnType<typeof getDoc>>;
  try { d = await getDoc(env, null, ['calendars', token]); } catch (e) { if (e instanceof FirestoreError) return text('try again', 502); throw e; }
  if (!d || d === 'denied') return text('not found', 404);
  const at = typeof d.fields.at === 'number' && Number.isFinite(d.fields.at) ? d.fields.at : d.createTime;
  const ics = buildIcs(parseEvents(d.fields.events), { stamp: at, uidKey: await uidKey(token) });
  return new Response(head ? null : ics, {
    status: 200,
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300', 'content-disposition': 'inline; filename="gym.ics"' },
  });
}
