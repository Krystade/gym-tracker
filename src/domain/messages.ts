import { cut, isPreset, isReaction, MAX_MESSAGE, PRESETS, REACTIONS, STICKER_TEXT, type ReactionKey } from '../push/payload';

// Pings and messages between friends, as the app shows them. Stored in users/{to}/inbox (firestore.rules); this file is
// the arithmetic on what was read: the thread, what's unread, how long ago.

export { MAX_MESSAGE, PRESET_KEYS, PRESETS, REACTION_KEYS, REACTIONS, type PresetKey, type ReactionKey } from '../push/payload';

/**
 * One inbox document as read: a ping (`e`, a preset key), a message (`t`), a sticker (`sticker`, its data URL: domain/sticker),
 * or a reaction (`r`: `re` the message it's on, `e` a reaction key; none, one taken back). A message or sticker sent as a reply
 * has `re`, the one it answers, and `q`, a few words of it as it was (quoteOf), so it still reads once that one's gone. `at` is
 * the server's time, in ms.
 */
export interface InboxDoc { id: string; from: string; kind: 'p' | 'm' | 's' | 'r'; e?: string; t?: string; sticker?: string; re?: string; q?: string; at: number }

/** The reactions on one item: yours and theirs (each a reaction key; none, no reaction). */
export interface Reactions { me?: string; them?: string }

/**
 * One line in a thread: yours on the right, theirs on the left; a gym they sent shows with Add and Dismiss; a sticker, its image
 * (`sticker`). `re` and `q`: the item a reply answers and its quote; `r`: the reactions on it.
 */
export interface ThreadItem {
  id: string; mine: boolean; at: number; kind: 'p' | 'm' | 's' | 'gym'; text: string; sticker?: string;
  re?: string; q?: string; r?: Reactions;
}

/** Older than this, the recipient's phone deletes it (Spark has no automatic expiry). */
export const KEEP_MS = 30 * 864e5;
/** The last this many show in a thread. */
export const THREAD_MAX = 20;
/** A reply's quote of what it answers: this many characters at most, as firestore.rules count them (UTF-16 units). */
export const MAX_QUOTE = 60;
/** What a reaction or reply may point at: a Firestore document id, as the rules take it. */
export const docIdOk = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(s);

/**
 * A ping or message as text: a ping's emoji alone ("💪"; it's stored as its key, so every ping ever sent shows this way),
 * the message itself, or "Ping" for a preset this version doesn't know.
 */
export function itemText(d: Pick<InboxDoc, 'kind' | 'e' | 't'>): string {
  if (d.kind === 'm') return d.t ?? '';
  if (d.kind === 's') return 'Sticker';
  return isPreset(d.e) ? PRESETS[d.e].emoji : 'Ping';
}

/** The short form for a row: a ping's emoji alone, "sent a sticker", a message cut to fit. */
export function itemShort(d: Pick<InboxDoc, 'kind' | 'e' | 't'>, max = 24): string {
  if (d.kind === 'p') return isPreset(d.e) ? PRESETS[d.e].emoji : 'Ping';
  if (d.kind === 's') return STICKER_TEXT;
  const t = (d.t ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * The quote a reply keeps of what it answers: a message's words on one line, cut to MAX_QUOTE UTF-16 units (an emoji is never
 * split; a cut ends in "…"), "Sticker" for a sticker, a ping's emoji for a ping.
 */
export function quoteOf(i: Pick<ThreadItem, 'kind' | 'text'>): string {
  if (i.kind === 's') return 'Sticker';
  const t = i.text.replace(/\s+/g, ' ').trim();
  if (t.length <= MAX_QUOTE) return t || 'Message';
  let n = MAX_QUOTE - 1, s = '';
  do { s = `${cut(t, n).trimEnd()}…`; n--; } while (s.length > MAX_QUOTE && n > 0);
  return s;
}

/** The emoji a reaction key shows as, or null for one this version doesn't know (or none). */
export const reactionEmoji = (k: string | undefined): string | null => (isReaction(k) ? REACTIONS[k].emoji : null);

/** Later first: by the server's time, then by id (two at the same ms can't come from one sender: firestore.rules sendRate). */
const later = (a: InboxDoc, b: InboxDoc) => a.at - b.at || a.id.localeCompare(b.id);

/**
 * Each person's reaction on each item: the latest reaction document from them on it wins; one with no key takes theirs back.
 * Keyed by the item's id, then the reactor's uid.
 */
export function foldReactions(docs: readonly InboxDoc[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const d of latestReactions(docs).values()) {
    if (!d.e) continue;
    const m = out.get(d.re!) ?? new Map<string, string>();
    m.set(d.from, d.e);
    out.set(d.re!, m);
  }
  return out;
}

/** The reaction documents a later one from the same person on the same item has replaced: nothing reads them again. */
export function superseded(docs: readonly InboxDoc[]): string[] {
  const last = latestReactions(docs);
  return docs.filter((d) => d.kind === 'r' && d.re && last.get(`${d.from}\n${d.re}`) !== d).map((d) => d.id);
}
/** The latest reaction document per person and item, keyed "from\nre". */
function latestReactions(docs: readonly InboxDoc[]): Map<string, InboxDoc> {
  const last = new Map<string, InboxDoc>();
  for (const d of docs) {
    if (d.kind !== 'r' || !d.re) continue;
    const k = `${d.from}\n${d.re}`, o = last.get(k);
    if (!o || later(d, o) > 0) last.set(k, d);
  }
  return last;
}

/** Pings, messages and stickers: what shows as a bubble and counts as news (a reaction is neither). */
const said = (d: InboxDoc) => d.kind !== 'r';

/**
 * Both halves of a conversation and the gyms they sent, oldest first, the last `max` of them. Reactions show on what they're on,
 * never as a line of their own (and never count toward the `max`).
 */
export function thread(mine: InboxDoc[], theirs: InboxDoc[], gyms: { id: string; sent: number; name: string }[], max = THREAD_MAX): ThreadItem[] {
  // Yours are among what you sent; theirs, in your inbox.
  const yours = foldReactions(mine), their = foldReactions(theirs);
  const one = (m: Map<string, string> | undefined) => (m ? [...m.values()][0] : undefined);
  const reactionsOn = (id: string): Reactions | undefined => {
    const me = one(yours.get(id)), them = one(their.get(id));
    return me || them ? { ...(me && { me }), ...(them && { them }) } : undefined;
  };
  const item = (d: InboxDoc, isMine: boolean): ThreadItem => {
    const r = reactionsOn(d.id);
    return {
      id: d.id, mine: isMine, at: d.at, kind: d.kind as ThreadItem['kind'], text: itemText(d), ...(d.sticker && { sticker: d.sticker }),
      ...(d.re && d.q && { re: d.re, q: d.q }), ...(r && { r }),
    };
  };
  const items: ThreadItem[] = [
    ...mine.filter(said).map((d) => item(d, true)),
    ...theirs.filter(said).map((d) => item(d, false)),
    ...gyms.map((g) => ({ id: g.id, mine: false, at: g.sent, kind: 'gym' as const, text: g.name })),
  ];
  return items.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(-max);
}

/**
 * Per friend: how many of their pings and messages came after you last opened their thread. Only current friends count, and
 * never a reaction (it rings, but leaves no dot).
 */
export function unreadOf(inbox: InboxDoc[], readAt: Record<string, number | undefined>, friends: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of inbox) if (said(d) && friends.has(d.from) && d.at > (readAt[d.from] ?? 0)) out[d.from] = (out[d.from] ?? 0) + 1;
  return out;
}

/** Per friend, the newest thing they sent (a reaction isn't: a row never says "reacted"). */
export function latestOf(inbox: InboxDoc[]): Record<string, InboxDoc> {
  const out: Record<string, InboxDoc> = {};
  for (const d of inbox) if (said(d) && (!out[d.from] || d.at > out[d.from].at)) out[d.from] = d;
  return out;
}

/**
 * What the recipient's phone clears: anything over 30 days old, anything from someone no longer a friend, and reactions a later
 * one from the same person on the same item replaced.
 */
export const toClear = (inbox: InboxDoc[], friends: ReadonlySet<string>, now: number) => {
  const old = inbox.filter((d) => d.at < now - KEEP_MS || !friends.has(d.from)).map((d) => d.id);
  const gone = new Set(old);
  return [...old, ...superseded(inbox).filter((id) => !gone.has(id))];
};

/** "now", "5m", "2h", "3d": how long ago, for a row. */
export function shortAgo(at: number, now: number): string {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 24 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

/** A message the rules will take: 1 to 140 characters as they count them (a JS string's length) after trimming. */
export const messageOk = (t: string) => t.trim().length >= 1 && t.trim().length <= MAX_MESSAGE;

/** The next reaction after a tap on `k`: the same one again takes yours back (null), another replaces it. */
export const nextReaction = (current: string | undefined, k: ReactionKey): ReactionKey | null => (current === k ? null : k);
