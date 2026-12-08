import { deleteDB, openDB, type IDBPDatabase, type IDBPObjectStore, type IDBPTransaction } from 'idb';
import type { SetEntry } from '../domain/types';
import type { ExerciseSettings } from '../domain/progression';
import type { Profile } from '../domain/profile';
import type { DayPlan, Program } from '../domain/program';
import { mergeDay, type BodyDay } from '../domain/body';
import { relaxedIfOld, type PhotoMeta } from '../domain/photos';
import type { BackupMark } from '../domain/backup';
import { metaHash, type MetaItems, type Seen } from '../domain/cloud';
import type { Gym } from '../domain/equipment';
import { renameAliases, renameInPlan, renameInProgram, renameSets } from '../domain/rename';
import { settingsKey } from '../domain/progression';
import type { TagPrefs } from '../domain/tags';
import type { CycleDay } from '../domain/cycle';
import { replacements, stillTaken, type Replaced, type Taken } from '../domain/replaced';
import { binKey, markBack, mergeBin, toBin, type BinEntry } from '../domain/bin';
import { cleanStatus } from '../domain/crew';
import { parseBuddies, parseLead, parsePrefs, type BuddyPrefs, type BuddyPrefsMap, type Lead } from '../domain/buddies/kept';
import { parseSpend, type Spend } from '../domain/buddies/gacha';
import { parseSpin, parseSpins, type Spin, type Spins } from '../domain/buddies/spin';
import { asDay, floored } from '../domain/buddies/start';
import { decodeLedger, encodeLedger, hasNew, mergeLedgers, type StoredLedger } from '../domain/together';
import type { KeptSticker } from '../domain/stickerLibrary';

const STORE = 'sets';
/** The first profile: it keeps the original database, so existing data needs no migration. */
export const MAIN = 'main';
export interface Person { id: string; name: string; slug: string }
const dbName = (id: string) => (id === MAIN ? 'gym-tracker' : `gym-tracker~${id}`);
// One connection per profile, kept open: a write started before a switch still finishes in its own database.
const conns = new Map<string, Promise<IDBPDatabase>>();
let current = MAIN;
/** Every db function below calls db() synchronously, before its first await, so it is bound to the profile active at the call. */
export const setProfileDb = (id: string) => { current = id; };
export const activeProfileDb = () => current;
let onBlocked: (() => void) | null = null;
/** Called when an upgrade waits on another open copy of the app (e.g. a Safari tab beside the installed app). */
export const setBlockedHandler = (fn: (() => void) | null) => { onBlocked = fn; };

function db(id = current): Promise<IDBPDatabase> {
  const open = conns.get(id);
  if (open) return open;
  const p: Promise<IDBPDatabase> = openDB(dbName(id), 10, {
    upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) d.createObjectStore(STORE, { keyPath: 'id' }).createIndex('date', 'date');
      if (oldVersion < 2) d.createObjectStore('settings', { keyPath: 'key' });
      if (oldVersion < 3) d.createObjectStore('profile', { keyPath: 'key' });
      if (oldVersion < 4) d.createObjectStore('program', { keyPath: 'key' });
      if (oldVersion < 5) d.createObjectStore('body', { keyPath: 'date' });
      // Metadata apart from the image blobs, so listing the timeline never reads the images.
      if (oldVersion < 6) { d.createObjectStore('photos', { keyPath: 'id' }).createIndex('date', 'date'); d.createObjectStore('photoBlobs'); }
      if (oldVersion < 7) d.createObjectStore('config', { keyPath: 'key' });
      // Cycle phase: private, so apart from body days (friends read those). See domain/cycle.
      if (oldVersion < 8) d.createObjectStore('cycle', { keyPath: 'date' });
      // What a sync replaced on this phone, kept 30 days so it can be put back. See domain/replaced.
      if (oldVersion < 9) d.createObjectStore('replaced', { keyPath: 'key' });
      // Photos relaxed and flexed (domain/photos): each one from before is relaxed, under `date:pose:relaxed`.
      if (oldVersion >= 6 && oldVersion < 10) void relaxOldPhotos(tx);
    },
    blocked() { onBlocked?.(); },
    // A newer version of the app is upgrading the database: step aside, and reload to pick up the new code.
    blocking() {
      void p.then((d) => d.close());
      conns.delete(id);
      if (typeof location !== 'undefined') location.reload();
    },
    terminated() { conns.delete(id); },
  });
  conns.set(id, p);
  p.catch(() => { if (conns.get(id) === p) conns.delete(id); });
  return p;
}

// Shared by every profile: the profile list, gyms, the account link and friends' cache.
let sharedp: Promise<IDBPDatabase> | null = null;
function shared(): Promise<IDBPDatabase> {
  return (sharedp ??= (async () => {
    const d = await openDB('gym-tracker-shared', 1, {
      upgrade(x) { x.createObjectStore('kv', { keyPath: 'key' }); },
      blocking() { d.close(); sharedp = null; if (typeof location !== 'undefined') location.reload(); },
      terminated() { sharedp = null; },
    });
    // Before profiles, gyms lived in the main profile's config: copy them over once, then delete the old copy. (The GitHub
    // backup's settings lived there too: deleted, never copied.)
    if (!(await d.get('kv', 'migrated'))) {
      const old = await db(MAIN);
      const moved = (await Promise.all([old.get('config', 'gyms')])).filter(Boolean);
      const tx = d.transaction('kv', 'readwrite');
      await Promise.all([...moved.map((r) => tx.store.put(r)), tx.store.put({ key: 'migrated', at: new Date().toISOString() }), tx.done]);
      const ot = old.transaction('config', 'readwrite');
      await Promise.all([ot.store.delete('sync'), ot.store.delete('gyms'), ot.done]);
    }
    // The GitHub backup's settings (removed 2026-10-29) held its access token: gone from the phone on the first launch without it.
    await d.delete('kv', 'sync');
    return d;
  })().catch((e) => { sharedp = null; throw e; }));
}

/** `retired`: the folder names (slugs) of deleted profiles, from the GitHub backup's days. */
export async function getPeople(): Promise<{ people: Person[]; active: string; retired: string[] }> {
  const x: { people: Person[]; active: string; retired?: string[] } | undefined = await (await shared()).get('kv', 'people');
  return { people: x?.people ?? [{ id: MAIN, name: 'Me', slug: 'me' }], active: x?.active ?? MAIN, retired: x?.retired ?? [] };
}
export const putPeople = async (people: Person[], active: string, retired: string[] = []): Promise<void> => { await (await shared()).put('kv', { key: 'people', people, active, retired }); };
/** Deletes everything one profile logged on this phone. The main profile's database is never deleted. */
export async function deletePersonData(id: string): Promise<void> {
  if (id === MAIN) throw new Error('The first profile’s data can’t be deleted here.');
  const p = conns.get(id);
  conns.delete(id);
  if (p) (await p.catch(() => null))?.close();
  await deleteDB(dbName(id));
}

export const resetDbForTests = () => {
  for (const p of [...conns.values(), ...(sharedp ? [sharedp] : [])]) p.then((d) => d.close()).catch(() => {});
  conns.clear(); sharedp = null; current = MAIN;
};
export const getAllSets = async (): Promise<SetEntry[]> => (await db()).getAll(STORE);
export const putSet = async (e: SetEntry): Promise<void> => { await (await db()).put(STORE, e); };
/**
 * Builds a set from the sets stored for its day and saves it in one transaction, so two open copies of the app can't take the
 * same set number. Only `date`'s sets are read, not the whole log: `make` gets those, and its set must be on that day.
 */
export async function addSet(date: string, make: (sameDay: SetEntry[]) => SetEntry): Promise<SetEntry> {
  const tx = (await db()).transaction(STORE, 'readwrite');
  const e = make((await tx.store.index('date').getAll(date)) as SetEntry[]);
  await tx.store.put(e);
  await tx.done;
  return e;
}
export const deleteSet = async (id: string): Promise<void> => { await (await db()).delete(STORE, id); };
/**
 * The tombstones row: deleted set ids, and since round 10 when each delete made on this phone went (`at`, epoch ms), so an edit
 * on another phone after it can beat it in sync. Ids from before, and deletes a sync brought (the cloud keeps their time), have none.
 */
interface Tombstones { key: 'deleted'; ids: string[]; at?: Record<string, number> }
const withTombstones = (cur: Tombstones | undefined, ids: string[], at: number | null): Tombstones => {
  const times = { ...cur?.at };
  for (const id of ids) { if (at == null) delete times[id]; else times[id] = at; }
  return { key: 'deleted', ids: [...new Set([...(cur?.ids ?? []), ...ids])], at: times };
};

/**
 * Deletes a set and records its tombstone in one transaction, so a crash can't leave a deleted set that sync brings back.
 * `at`: when it was deleted; null for a delete another phone made, which the cloud has the time of.
 */
export const deleteSetWithTombstone = (id: string, at: number | null = Date.now()): Promise<void> => deleteSetsWithTombstones([id], at);
/**
 * deleteSetWithTombstone for many sets at once (Duplicate imports): all of them and their tombstones, or none. A delete made here
 * (`at` given) keeps each set whole in the bin for 30 days (domain/bin), to restore from More › Deleted sets.
 */
export async function deleteSetsWithTombstones(ids: string[], at: number | null = Date.now()): Promise<void> {
  const tx = (await db()).transaction([STORE, 'config'], 'readwrite');
  try {
    const sets = tx.objectStore(STORE);
    const gone = at == null ? [] : (await Promise.all(ids.map((id) => sets.get(id) as Promise<SetEntry | undefined>))).filter((s): s is SetEntry => !!s);
    for (const id of ids) sets.delete(id).catch(() => {}); // tx.done carries the failure
    const cfg = tx.objectStore('config');
    await cfg.put(withTombstones(await cfg.get('deleted'), ids, at));
    if (at != null && gone.length) await cfg.put(binRow(toBin(binItems(await cfg.get('bin')), gone, at)));
  } catch (e) {
    // Otherwise the delete would still commit without its tombstone. A failed write may have aborted it already.
    try { tx.abort(); } catch { /* already aborted: keep the real error */ }
    await tx.done.catch(() => {});
    throw e;
  }
  await tx.done;
}

/** Undoes a delete: the set goes back and its tombstone goes, in one transaction. */
export const restoreSet = (e: SetEntry): Promise<void> => restoreSets([e]);
/**
 * restoreSet for many sets at once (Duplicate imports' Undo). Each set's newest delete in the bin is marked put back (domain/bin
 * markBack), so Deleted sets no longer offers it; `key`: the bin entry being restored instead (a set put back under a new id).
 */
export async function restoreSets(es: SetEntry[], key?: string): Promise<void> {
  const tx = (await db()).transaction([STORE, 'config'], 'readwrite');
  const cfg = tx.objectStore('config');
  const [cur, bin] = await Promise.all([cfg.get('deleted') as Promise<Tombstones | undefined>, cfg.get('bin') as Promise<BinRow | undefined>]);
  const back = new Set(es.map((e) => e.id));
  const at = Object.fromEntries(Object.entries(cur?.at ?? {}).filter(([id]) => !back.has(id)));
  const now = es[0]?.restoredAt ?? Date.now();
  const items = binItems(bin);
  const marked = key ? items.map((e) => (binKey(e) === key && e.back == null ? { ...e, back: now } : e)) : markBack(items, es.map((e) => e.id), now);
  const sets = tx.objectStore(STORE);
  await Promise.all([...es.map((e) => sets.put(e)), cfg.put({ key: 'deleted', ids: (cur?.ids ?? []).filter((x) => !back.has(x)), at }),
    ...(bin ? [cfg.put(binRow(marked))] : []), tx.done]);
}

/** The bin (domain/bin): sets deleted in the last 30 days, kept whole, on this phone and synced. */
interface BinRow { key: 'bin'; items: BinEntry[] }
const binItems = (r: BinRow | undefined): BinEntry[] => (Array.isArray(r?.items) ? r.items : []);
const binRow = (items: BinEntry[]): BinRow => ({ key: 'bin', items });
/** The bin as it stands, the entries past 30 days left out. */
export async function getBin(): Promise<BinEntry[]> {
  return mergeBin(binItems(await (await db()).get('config', 'bin')), [], Date.now());
}
/** Puts a deleted set back from the bin: `set` (domain/bin restoredSet) and its entry `key` marked put back, in one transaction. */
export const restoreFromBin = (set: SetEntry, key: string): Promise<void> => restoreSets([set], key);
/** A sync's copy of the bin's entries (CloudMonth.bin), merged into this phone's (domain/bin mergeBin). */
export async function mergeSyncedBin(entries: readonly BinEntry[], now = Date.now()): Promise<void> {
  if (!entries.length) return;
  const tx = (await db()).transaction('config', 'readwrite');
  const cur = binItems(await tx.store.get('bin'));
  await Promise.all([tx.store.put(binRow(mergeBin(cur, entries, now))), tx.done]);
}

/**
 * Renames a lift, or merges it into another, in one transaction: its sets (old ids tombstoned, so sync can't bring them back),
 * program slots, day plans, settings (the target's own win) and name mappings. Returns how many sets moved.
 */
export async function renameLift(from: string, to: string): Promise<number> {
  const tx = (await db()).transaction([STORE, 'config', 'settings', 'program'], 'readwrite');
  try {
    const sets = tx.objectStore(STORE), cfg = tx.objectStore('config'), st = tx.objectStore('settings'), prog = tx.objectStore('program');
    const { put, remove } = renameSets((await sets.getAll()) as SetEntry[], from, to);
    for (const id of remove) sets.delete(id).catch(() => {}); // tx.done carries the failure
    // Stamped as edited: a change of case keeps the id, and the other phone's copy must not win it back.
    const now = Date.now();
    for (const e of put) sets.put({ ...e, editedAt: now }).catch(() => {});
    await cfg.put(withTombstones(await cfg.get('deleted'), remove, now));
    const al: { map: Record<string, string> } | undefined = await cfg.get('aliases');
    await cfg.put({ key: 'aliases', map: renameAliases(al?.map ?? {}, from, to) });
    const [fk, tk] = [settingsKey(from), settingsKey(to)];
    if (fk !== tk) {
      const old: ExerciseSettings | undefined = await st.get(fk);
      if (old && !(await st.get(tk))) await st.put({ ...old, key: tk });
      if (old) await st.delete(fk);
    }
    for (const row of (await prog.getAll()) as (Program | DayPlan)[]) {
      const next = row.key === 'program' ? renameInProgram(row as Program, from, to) : row.key.startsWith('day:') ? renameInPlan(row as DayPlan, from, to) : null;
      if (next) await prog.put(next);
    }
    await tx.done;
    return put.length;
  } catch (e) {
    try { tx.abort(); } catch { /* already aborted */ }
    await tx.done.catch(() => {});
    throw e;
  }
}

export const getAllSettings = async (): Promise<ExerciseSettings[]> => (await db()).getAll('settings');
export const putSettings = async (s: ExerciseSettings): Promise<void> => { await (await db()).put('settings', s); };
/**
 * A one-time rewrite of the settings rows (round 69: the isolation default's 10–15 became 8–12): each row `fix` returns is put
 * back, then `key` is marked done in config, so it runs once per profile (a range typed as 10–15 later stays). Returns how many.
 */
export async function migrateSettingsOnce(key: string, fix: (s: ExerciseSettings) => ExerciseSettings | null): Promise<number> {
  const tx = (await db()).transaction(['config', 'settings'], 'readwrite');
  const cfg = tx.objectStore('config');
  if (await cfg.get(key)) { await tx.done; return 0; }
  const st = tx.objectStore('settings');
  let n = 0;
  for (const s of (await st.getAll()) as ExerciseSettings[]) { const x = fix(s); if (x) { await st.put(x); n++; } }
  await cfg.put({ key, at: new Date().toISOString(), n });
  await tx.done;
  return n;
}
/** One lift's settings, by settingsKey: gone when another phone renamed that lift. */
export const deleteSettings = async (key: string): Promise<void> => { await (await db()).delete('settings', key); };
/** The tag row: hidden built-ins and their own tags. Absent until first changed. */
export const getTags = async (): Promise<TagPrefs | undefined> => (await db()).get('config', 'tags');
export const putTags = async (t: TagPrefs): Promise<void> => { await (await db()).put('config', t); };
/** Your Crew status phrase (domain/crew): '' once cleared, absent until first set. */
export const getStatus = async (): Promise<string | undefined> => ((await (await db()).get('config', 'status')) as { text: string } | undefined)?.text;
export const putStatus = async (text: string): Promise<void> => { await (await db()).put('config', { key: 'status', text }); };
/** The stickers this profile sent last, newest first (domain/sticker withRecent): this phone's alone, never synced or backed up. */
export const getRecentStickers = async (): Promise<string[]> => {
  const x = (await (await db()).get('config', 'stickers')) as { list?: unknown } | undefined;
  return Array.isArray(x?.list) ? x.list.filter((s): s is string => typeof s === 'string') : [];
};
export const putRecentStickers = async (list: string[]): Promise<void> => { await (await db()).put('config', { key: 'stickers', list }); };

// Your stickers (domain/stickerLibrary), per account, in the shared store: one record each (`sticker:<uid>:<id>`), so sending
// one rewrites that one alone, and the ids you removed (`sticker-removed:<uid>`), so a thread doesn't bring them back. This
// phone's alone: never synced or backed up, and gone on signing out (state/stickers forgetStickers).
const stickerKey = (uid: string, id = '') => `sticker:${uid}:${id}`;
const stickerRange = (uid: string) => IDBKeyRange.bound(stickerKey(uid), `sticker:${uid};`, false, true); // `;` follows `:`
const REMOVED_MAX = 500;
export async function getStickerLibrary(uid: string): Promise<{ lib: KeptSticker[]; removed: string[] }> {
  const d = await shared();
  const [rows, gone] = await Promise.all([d.getAll('kv', stickerRange(uid)), d.get('kv', `sticker-removed:${uid}`)]);
  const lib = (rows as (KeptSticker & { key: string })[]).filter((r) => typeof r.src === 'string' && typeof r.id === 'string' && typeof r.at === 'number')
    .map(({ key: _key, ...s }) => s);
  const removed = Array.isArray((gone as { ids?: unknown } | undefined)?.ids) ? (gone as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string') : [];
  return { lib, removed };
}
/** One transaction: `put` written, `drop` deleted, and the removed ids (newest last) as given, when given. */
export async function putStickerLibrary(uid: string, put: KeptSticker[], drop: string[], removed?: string[]): Promise<void> {
  const tx = (await shared()).transaction('kv', 'readwrite');
  await Promise.all([
    ...put.map((s) => tx.store.put({ ...s, key: stickerKey(uid, s.id) })),
    ...drop.map((id) => tx.store.delete(stickerKey(uid, id))),
    ...(removed ? [tx.store.put({ key: `sticker-removed:${uid}`, ids: removed.slice(-REMOVED_MAX) })] : []),
    tx.done,
  ]);
}
/** Every account's stickers off this phone. */
export async function deleteStickerLibraries(): Promise<void> {
  const d = await shared();
  const keys = [
    ...(await d.getAllKeys('kv', IDBKeyRange.bound('sticker:', 'sticker;', false, true))),
    ...(await d.getAllKeys('kv', IDBKeyRange.bound('sticker-removed:', 'sticker-removed;', false, true))),
  ];
  const tx = d.transaction('kv', 'readwrite');
  await Promise.all([...keys.map((k) => tx.store.delete(k)), tx.done]);
}

/**
 * The day this profile's achievements count from (domain/achievements `since`; owner 2026-10-21: everyone starts from 0): its
 * first run of a build with achievements. Absent until then; synced as the meta item `achievements`, the earliest of the phones'.
 */
interface AchStart { key: 'achievements'; since: string }
/** A kept start that is a day, else none (a bad synced value starts again rather than counting from nonsense). */
const achDay = (r: unknown): string | undefined => { const v = (r as AchStart | undefined)?.since; return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined; };
export const getAchStart = async (): Promise<string | undefined> => achDay(await (await db()).get('config', 'achievements'));
/**
 * The start kept, or `today` kept and returned if there's none yet: one transaction, so two open copies agree on one day. Either
 * is kept no later than domain/buddies/start COUNT_FLOOR (owner 2026-10-30), and a sync keeps the earliest, so it stays there.
 */
export async function startAchievements(today: string): Promise<string> {
  const tx = (await db()).transaction('config', 'readwrite');
  const had = achDay(await tx.store.get('achievements')), day = floored(had ?? today);
  if (day !== had) await tx.store.put({ key: 'achievements', since: day } satisfies AchStart);
  await tx.done;
  return day;
}

/**
 * Gym Buddies (domain/buddies/kept), in the config store: each owned buddy's name and wear (`buddies`), the lead (`buddy-lead`),
 * the day buddies count from (`buddy-start`) and the spends (`spends`, synced one item each as `spend:<id>`). Read as untrusted.
 */
export const getBuddyPrefs = async (): Promise<BuddyPrefsMap> => parseBuddies(((await (await db()).get('config', 'buddies')) as { map?: unknown } | undefined)?.map);
/** One buddy's name and wear, saved over its others' in one transaction, stamped `at` (later wins per buddy across phones). */
export async function putBuddyPrefs(id: string, p: Omit<BuddyPrefs, 'at'>, at = Date.now()): Promise<void> {
  const tx = (await db()).transaction('config', 'readwrite');
  const map = parseBuddies((await tx.store.get('buddies'))?.map);
  const next = parsePrefs({ ...p, at });
  if (next) await tx.store.put({ key: 'buddies', map: { ...map, [id]: next } });
  await tx.done;
}
export const getBuddyLead = async (): Promise<Lead | undefined> => parseLead(await (await db()).get('config', 'buddy-lead')) ?? undefined;
export const putBuddyLead = async (id: string, at = Date.now()): Promise<void> => { await (await db()).put('config', { key: 'buddy-lead', id, at } satisfies Lead & { key: string }); };
export const getBuddyStart = async (): Promise<string | undefined> => asDay((await (await db()).get('config', 'buddy-start'))?.since);
/** The buddies' start kept, or `today` kept and returned if there's none yet; no later than COUNT_FLOOR, like startAchievements. */
export async function startBuddies(today: string): Promise<string> {
  const tx = (await db()).transaction('config', 'readwrite');
  const had = asDay((await tx.store.get('buddy-start'))?.since), day = floored(had ?? today);
  if (day !== had) await tx.store.put({ key: 'buddy-start', since: day });
  await tx.done;
  return day;
}
/** Every spend kept (each under its own id); one that doesn't read is left out. */
export async function getSpends(): Promise<Spend[]> {
  const map = ((await (await db()).get('config', 'spends')) as { map?: Record<string, unknown> } | undefined)?.map ?? {};
  return Object.entries(map).map(([id, v]) => { const s = parseSpend(v); return s && s.id === id ? s : null; }).filter((s): s is Spend => !!s);
}
/** The daily spins kept (config `spins`, synced as one item), each under its day; one that doesn't read is left out. */
export const getSpins = async (): Promise<Spins> => parseSpins(((await (await db()).get('config', 'spins')) as { map?: unknown } | undefined)?.map);
/** Keeps a day's spin; false (and nothing changed) if that day has one already: one spin a day, never replaced. */
export async function addSpin(sp: Spin): Promise<boolean> {
  const s = parseSpin(sp);
  if (!s) throw new Error('not a spin');
  const tx = (await db()).transaction('config', 'readwrite');
  const map = parseSpins(((await tx.store.get('spins')) as { map?: unknown } | undefined)?.map);
  const fresh = !map[s.day];
  if (fresh) await tx.store.put({ key: 'spins', map: { ...map, [s.day]: s } });
  await tx.done;
  return fresh;
}
/** Keeps a spend; false (and nothing changed) if one with its id is kept already: a roll is never replaced. */
export async function addSpend(sp: Spend): Promise<boolean> {
  const s = parseSpend(sp);
  if (!s) throw new Error('not a spend');
  const tx = (await db()).transaction('config', 'readwrite');
  const row = (await tx.store.get('spends')) as { map?: Record<string, unknown> } | undefined;
  const fresh = !row?.map?.[s.id];
  if (fresh) await tx.store.put({ key: 'spends', map: { ...row?.map, [s.id]: s } });
  await tx.done;
  return fresh;
}

/**
 * Together's ledger (domain/together): what friends' windows showed, kept so nothing earned goes when a window moves on. For
 * one account (`uid`): another account signed in on this profile starts with none. `rev` moves with each local change;
 * `synced`, the rev and time the account's copy (users/{uid}/private/together) was last merged with (cloud/together).
 */
export interface TogetherRow { key: 'together'; uid: string; ledger: StoredLedger; rev: number; synced?: { rev: number; at: number } }
const NO_TOGETHER = (uid: string): TogetherRow => ({ key: 'together', uid, ledger: { v: 1, f: {} }, rev: 0 });
const togetherRow = (r: unknown, uid: string): TogetherRow => {
  const x = r as TogetherRow | undefined;
  return x && x.uid === uid && typeof x.rev === 'number' ? { ...x, ledger: encodeLedger(decodeLedger(x.ledger)) } : NO_TOGETHER(uid);
};
export const getTogether = async (uid: string): Promise<TogetherRow> => togetherRow(await (await db()).get('config', 'together'), uid);
/** What windows show now, into the ledger: true if it held anything new (then it waits for the next sync to go up). */
export async function addTogether(uid: string, add: StoredLedger): Promise<boolean> {
  const tx = (await db()).transaction('config', 'readwrite');
  const row = togetherRow(await tx.store.get('together'), uid), had = decodeLedger(row.ledger), more = decodeLedger(add);
  const changed = hasNew(had, more);
  if (changed) await tx.store.put({ ...row, ledger: encodeLedger(mergeLedgers(had, more)), rev: row.rev + 1 } satisfies TogetherRow);
  await tx.done;
  return changed;
}
/**
 * The account's copy merged in: `pulled` (the union, when the account's had something this phone hadn't) joins what's here
 * now, and the rev the sync started from is marked synced, unless the ledger moved meanwhile (then the next sync goes again).
 */
export async function finishTogetherSync(uid: string, rev: number, pulled: StoredLedger | null, at: number): Promise<void> {
  const tx = (await db()).transaction('config', 'readwrite');
  const row = togetherRow(await tx.store.get('together'), uid);
  const ledger = pulled ? encodeLedger(mergeLedgers(decodeLedger(row.ledger), decodeLedger(pulled))) : row.ledger;
  await tx.store.put({ ...row, ledger, synced: row.rev === rev ? { rev, at } : row.synced } satisfies TogetherRow);
  await tx.done;
}
/** Signed out: the ledger names friends' accounts, so it goes with them (the account keeps its copy). */
export const clearTogether = async (): Promise<void> => { await (await db()).delete('config', 'together'); };

export const getProfile = async (): Promise<Profile | undefined> => (await db()).get('profile', 'profile');
export const putProfile = async (p: Profile): Promise<void> => { await (await db()).put('profile', p); };

export const getProgram = async (): Promise<Program | undefined> => (await db()).get('program', 'program');
export const putProgram = async (p: Program): Promise<void> => { await (await db()).put('program', p); };
/** Day plans share the program store under 'day:YYYY-MM-DD' keys. */
export const getDayPlans = async (): Promise<DayPlan[]> =>
  (await (await db()).getAll('program', IDBKeyRange.bound('day:', 'day:￿'))) as DayPlan[];
export const putDayPlan = async (p: DayPlan): Promise<void> => { await (await db()).put('program', p); };
export const deleteDayPlan = async (key: string): Promise<void> => { if (key.startsWith('day:')) await (await db()).delete('program', key); };

export async function putMany(entries: SetEntry[]): Promise<{ added: number; updated: number }> {
  const tx = (await db()).transaction(STORE, 'readwrite');
  const existing = new Set((await tx.store.getAllKeys()) as string[]);
  let added = 0;
  for (const e of entries) { if (!existing.has(e.id)) added++; existing.add(e.id); tx.store.put(e).catch(() => {}); } // tx.done carries the failure
  await tx.done;
  return { added, updated: entries.length - added };
}

export async function requestPersistence(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
}

// Asked once, at launch: the answer is the phone's, not a person's. A Data screen that asked on every mount (and every switch of
// person remounts it) set state as it opened; landing mid-keystroke, that re-render put the field's old value back.
let persistence: Promise<boolean | null> | undefined;
let persistenceAnswer: boolean | null | undefined;
export const storagePersistence = (): Promise<boolean | null> =>
  persistence ??= requestPersistence().then((v) => (persistenceAnswer = v), () => (persistenceAnswer = null));
/** The launch's answer, or undefined while it's still pending. */
export const knownStoragePersistence = (): boolean | null | undefined => persistenceAnswer;

export const getBody = async (): Promise<BodyDay[]> => (await db()).getAll('body');
export const putBody = async (d: BodyDay): Promise<void> => { await (await db()).put('body', d); };
export async function putBodyMany(days: BodyDay[]): Promise<void> {
  const tx = (await db()).transaction('body', 'readwrite');
  await Promise.all([...days.map((d) => tx.store.put(d)), tx.done]);
}

/**
 * The cycle setting and sync state. `tracking` is absent until set on this phone (then the account's copy fills it in).
 * `rev` counts changes here; `synced` is the account and `rev` the cloud last took; `wiped`: deleted here, not yet in the cloud.
 */
export interface CycleConfig { key: 'cycle'; tracking?: boolean; rev: number; synced?: { uid: string; rev: number }; wiped?: boolean }
const NO_CYCLE: CycleConfig = { key: 'cycle', rev: 0 };
export async function getCycle(): Promise<{ days: CycleDay[]; cfg: CycleConfig }> {
  const tx = (await db()).transaction(['cycle', 'config']);
  const [days, cfg] = await Promise.all([tx.objectStore('cycle').getAll() as Promise<CycleDay[]>, tx.objectStore('config').get('cycle') as Promise<CycleConfig | undefined>, tx.done]);
  return { days, cfg: cfg ?? NO_CYCLE };
}
/** A change to the cycle data, and its mark for the next sync, in one transaction. */
async function cycleChange(f: (days: IDBPObjectStore<unknown, string[], 'cycle', 'readwrite'>, cfg: CycleConfig) => Promise<unknown> | void, set: Partial<CycleConfig> = {}): Promise<void> {
  const tx = (await db()).transaction(['cycle', 'config'], 'readwrite');
  const cfg: CycleConfig = (await tx.objectStore('config').get('cycle')) ?? NO_CYCLE;
  await f(tx.objectStore('cycle'), cfg);
  await Promise.all([tx.objectStore('config').put({ ...cfg, ...set, rev: cfg.rev + 1 }), tx.done]);
}
/** A phase for a day, or `null` to clear it (kept as a mark until the cloud has the clearing too). */
export const putCycleDay = (d: CycleDay): Promise<void> => cycleChange((s) => s.put(d));
export const putCycleTracking = (on: boolean): Promise<void> => cycleChange(() => {}, { tracking: on });
/** Every cycle day on this phone; the next sync deletes the account's copy. The setting stays as it is. */
export const clearCycle = (): Promise<void> => cycleChange((s) => s.clear(), { wiped: true });
/**
 * After a cycle sync: saves the account's days this phone lacked and its setting if this phone has none. Only when nothing
 * changed here since `rev` was read does it drop the cleared-day marks and count the cloud as up to date. Returns whether it
 * took the account's setting.
 */
export async function finishCycleSync(uid: string, rev: number, pull: CycleDay[], tracking: boolean | undefined): Promise<boolean> {
  const tx = (await db()).transaction(['cycle', 'config'], 'readwrite');
  const days = tx.objectStore('cycle'), cf = tx.objectStore('config');
  const cfg: CycleConfig = (await cf.get('cycle')) ?? NO_CYCLE;
  for (const d of pull) if (!(await days.getKey(d.date))) await days.put(d);
  const same = cfg.rev === rev;
  if (same) for (const d of (await days.getAll()) as CycleDay[]) if (d.phase == null) await days.delete(d.date);
  const next: CycleConfig = { ...cfg, tracking: cfg.tracking ?? tracking, ...(same ? { synced: { uid, rev }, wiped: false } : {}) };
  await Promise.all([cf.put(next), tx.done]);
  return cfg.tracking == null && tracking != null;
}

/** In the upgrade's own transaction: each photo's meta and both its images move to the new id together, or none do. */
async function relaxOldPhotos(tx: IDBPTransaction<unknown, string[], 'versionchange'>) {
  const metas = tx.objectStore('photos'), blobs = tx.objectStore('photoBlobs');
  for (const old of (await metas.getAll()) as PhotoMeta[]) {
    const m = relaxedIfOld(old);
    if (m.id === old.id) continue;
    for (const kind of ['full', 'thumb']) {
      const image: unknown = await blobs.get(`${old.id}:${kind}`);
      if (image !== undefined) { await blobs.put(image, `${m.id}:${kind}`); await blobs.delete(`${old.id}:${kind}`); }
    }
    await metas.delete(old.id);
    await metas.put(m);
  }
}

export const getPhotoMetas = async (): Promise<PhotoMeta[]> => (await db()).getAll('photos');
// Stored as ArrayBuffers: WebKit rejects Blobs in IndexedDB in ephemeral sessions (private browsing, test browsers).
interface StoredImage { type: string; data: ArrayBuffer }
export async function getPhotoBlob(id: string, kind: 'full' | 'thumb'): Promise<Blob | undefined> {
  const x: StoredImage | undefined = await (await db()).get('photoBlobs', `${id}:${kind}`);
  return x && new Blob([x.data], { type: x.type });
}
export async function putPhoto(meta: PhotoMeta, full: Blob, thumb: Blob): Promise<void> {
  // Read the images before opening the transaction: it would auto-commit while awaiting them.
  const dp = db(); // bound to the profile active now, not after the images are read
  const [f, t]: StoredImage[] = await Promise.all([full, thumb].map(async (b) => ({ type: b.type, data: await b.arrayBuffer() })));
  const tx = (await dp).transaction(['photos', 'photoBlobs'], 'readwrite');
  await Promise.all([tx.objectStore('photos').put(meta), tx.objectStore('photoBlobs').put(f, `${meta.id}:full`), tx.objectStore('photoBlobs').put(t, `${meta.id}:thumb`), tx.done]);
}
/** Metas alone, the images untouched (an alignment, domain/photos Align): all in one go, or none. */
export async function putPhotoMetas(metas: readonly PhotoMeta[]): Promise<void> {
  const tx = (await db()).transaction('photos', 'readwrite');
  await Promise.all([...metas.map((m) => tx.store.put(m)), tx.done]);
}
export async function deletePhoto(id: string): Promise<void> {
  const tx = (await db()).transaction(['photos', 'photoBlobs'], 'readwrite');
  await Promise.all([tx.objectStore('photos').delete(id), tx.objectStore('photoBlobs').delete(`${id}:full`), tx.objectStore('photoBlobs').delete(`${id}:thumb`), tx.done]);
}

/** The last backup file saved of this profile, and the nudge put off (domain/backup BackupMark). Absent until the first. */
export async function getBackupMark(): Promise<BackupMark | undefined> {
  const x: (BackupMark & { key: string }) | undefined = await (await db()).get('config', 'backup');
  if (!x) return undefined;
  const { key: _key, ...mark } = x;
  return mark;
}
export const putBackupMark = async (m: BackupMark): Promise<void> => { await (await db()).put('config', { ...m, key: 'backup' }); };
/** The account this phone is signed in to, and which person on the phone it belongs to. */
export interface CloudLink { key: 'cloud'; uid: string; email: string; person: string }
export const getCloudLink = async (): Promise<CloudLink | undefined> => (await shared()).get('kv', 'cloud');
export const putCloudLink = async (c: CloudLink): Promise<void> => { await (await shared()).put('kv', c); };
export const deleteCloudLink = async (): Promise<void> => { await (await shared()).delete('kv', 'cloud'); };
/**
 * Friends as last read for one account (src/state/friendCache.ts): their lists, Crew lines, news and threads, so Friends opens
 * from the phone and refreshes quietly. Only what the account may read anyway; forgotten on sign-out.
 */
export const getFriendCache = async <T>(uid: string): Promise<T | undefined> => {
  const x: (T & { key?: string }) | undefined = await (await shared()).get('kv', `friends:${uid}`);
  if (!x) return undefined;
  const { key: _key, ...rest } = x;
  return rest as T;
};
export const putFriendCache = async (uid: string, v: object): Promise<void> => { await (await shared()).put('kv', { ...v, key: `friends:${uid}` }); };
export async function deleteFriendCaches(): Promise<void> {
  const d = await shared();
  const keys = await d.getAllKeys('kv', IDBKeyRange.bound('friends:', 'friends;', false, true)); // ';' follows ':'
  const tx = d.transaction('kv', 'readwrite');
  await Promise.all([...keys.map((k) => tx.store.delete(k)), tx.done]);
}
/** What this person's last cloud sync left each month as (see domain/cloud monthsToSync), for one account. */
export interface CloudSeen { key: 'cloud-seen'; uid: string; seen: Seen; at?: string; /** Settings, program and the rest: see cloud/sync MetaSeen. */ meta?: { items: Record<string, string>; at: number } }
export async function getCloudSeen(): Promise<CloudSeen | undefined> { return (await db()).get('config', 'cloud-seen'); }
export async function putCloudSeen(c: CloudSeen): Promise<void> { await (await db()).put('config', c); }

/** Ids of sets deleted on this phone, so sync never brings them back. */
export async function getTombstones(): Promise<Set<string>> {
  const x: Tombstones | undefined = await (await db()).get('config', 'deleted');
  return new Set(x?.ids ?? []);
}
/** When each set deleted on this phone went, where known (see Tombstones). */
export async function getTombstoneTimes(): Promise<Record<string, number>> {
  const x: Tombstones | undefined = await (await db()).get('config', 'deleted');
  return x?.at ?? {};
}
export async function addTombstone(id: string, at: number | null = Date.now()): Promise<void> {
  const tx = (await db()).transaction('config', 'readwrite');
  await Promise.all([tx.store.put(withTombstones(await tx.store.get('deleted'), [id], at)), tx.done]);
}

/** The log as a sync reads it: sets, body days and tombstones in one read, so a change can't land between them. */
export async function getSyncSnapshot(): Promise<{ sets: SetEntry[]; body: BodyDay[]; tombstones: Set<string>; tombAt: Record<string, number>; bin: BinEntry[] }> {
  const tx = (await db()).transaction([STORE, 'body', 'config']);
  const [sets, body, t, b] = await Promise.all([tx.objectStore(STORE).getAll() as Promise<SetEntry[]>, tx.objectStore('body').getAll() as Promise<BodyDay[]>,
    tx.objectStore('config').get('deleted') as Promise<Tombstones | undefined>, tx.objectStore('config').get('bin') as Promise<BinRow | undefined>, tx.done]);
  return { sets, body, tombstones: new Set(t?.ids ?? []), tombAt: t?.at ?? {}, bin: binItems(b) };
}

/**
 * Saves what a sync takes onto this phone, and keeps this phone's values it replaces (domain/replaced), in one transaction: only
 * what's still as the sync read it (`base`), so an edit made here while the sync was out is never overwritten, deleted, or kept
 * as a copy it isn't; the next sync merges it. Sets another phone deleted go with their tombstone (no time: the cloud has it).
 */
export async function applySynced(base: { sets: SetEntry[]; body: BodyDay[] }, taken: Taken, now: number): Promise<{ taken: Taken; replaced: Replaced[]; skipped: number }> {
  const tx = (await db()).transaction([STORE, 'body', 'config', 'replaced'], 'readwrite');
  try {
    const sets = tx.objectStore(STORE), days = tx.objectStore('body'), cfg = tx.objectStore('config');
    const ids = [...new Set([...taken.importSets.map((s) => s.id), ...taken.deleteIds])];
    const cur = {
      sets: new Map(await Promise.all(ids.map(async (id) => [id, (await sets.get(id)) as SetEntry | undefined] as const))),
      body: new Map(await Promise.all(taken.importBody.map(async (d) => [d.date, (await days.get(d.date)) as BodyDay | undefined] as const))),
    };
    const { taken: t, skipped } = stillTaken(base, cur, taken);
    const replaced = replacements(base, t, now);
    const writes: Promise<unknown>[] = [
      ...replaced.map((r) => tx.objectStore('replaced').put(r)), ...t.importSets.map((s) => sets.put(s)), ...t.deleteIds.map((id) => sets.delete(id)),
      ...t.importBody.map((d) => days.put(mergeDay(cur.body.get(d.date), d))),
    ];
    if (t.deleteIds.length) writes.push(cfg.put(withTombstones(await cfg.get('deleted'), t.deleteIds, null)));
    await Promise.all([...writes, tx.done]);
    return { taken: t, replaced, skipped };
  } catch (e) {
    try { tx.abort(); } catch { /* already aborted: keep the real error */ }
    await tx.done.catch(() => {});
    throw e;
  }
}

/** Where one synced settings item (cloud/meta readMeta) lives in a profile's database; null for gyms (shared) or a key this build doesn't know. */
type Row = any; // a stored row, whichever store it's in
function metaRow(k: string): { store: string; key: string; get: (r: Row) => unknown; put: (v: unknown, r: Row) => Row; del: (r: Row) => Row | null } | null {
  const whole = { get: (r: Row) => r, put: (v: unknown) => v, del: () => null };
  if (k === 'profile') return { store: 'profile', key: k, ...whole };
  if (k === 'program' || k.startsWith('day:')) return { store: 'program', key: k, ...whole };
  if (k.startsWith('settings:')) return { store: 'settings', key: k.slice(9), ...whole };
  if (k === 'tags') return { store: 'config', key: k, ...whole };
  // Both starts come down no later than COUNT_FLOOR (domain/buddies/start): another phone's later day never moves one back up.
  if (k === 'achievements') return { store: 'config', key: k, get: (r) => r?.since, put: (v) => ({ key: k, since: asDay(v) ? floored(v as string) : v }), del: () => null };
  if (k === 'buddy-start') return { store: 'config', key: k, get: (r) => asDay(r?.since), put: (v) => (asDay(v) ? { key: k, since: floored(v as string) } : undefined), del: () => null };
  if (k === 'buddy-lead') return { store: 'config', key: k, get: (r) => parseLead(r) ?? undefined, put: (v) => { const l = parseLead(v); return l ? { key: k, ...l } : undefined; }, del: () => null };
  if (k === 'buddies') {
    const item = (r: Row) => { const m = parseBuddies(r?.map); return Object.keys(m).length ? m : undefined; };
    return { store: 'config', key: k, get: item, put: (v) => { const m = parseBuddies(v); return Object.keys(m).length ? { key: k, map: m } : undefined; }, del: () => null };
  }
  if (k === 'spins') {
    const item = (r: Row) => { const m = parseSpins(r?.map); return Object.keys(m).length ? m : undefined; };
    return { store: 'config', key: k, get: item, put: (v) => { const m = parseSpins(v); return Object.keys(m).length ? { key: k, map: m } : undefined; }, del: () => null };
  }
  if (k.startsWith('spend:')) {
    const id = k.slice(6), read = (v: unknown) => { const s = parseSpend(v); return s && s.id === id ? s : undefined; };
    return { store: 'config', key: 'spends', get: (r) => read(r?.map?.[id]),
      put: (v, r) => { const s = read(v); return s ? { key: 'spends', map: { ...r?.map, [id]: s } } : undefined; }, del: (r) => r };
  }
  if (k === 'status') return { store: 'config', key: k, get: (r) => r?.text, put: (v) => ({ key: 'status', text: cleanStatus(v) }), del: () => null };
  if (k.startsWith('alias:')) {
    const name = k.slice(6);
    return { store: 'config', key: 'aliases', get: (r) => r?.map?.[name], put: (v, r) => ({ key: 'aliases', map: { ...r?.map, [name]: v } }),
      del: (r) => { const { [name]: _gone, ...map } = r?.map ?? {}; return { key: 'aliases', map }; } };
  }
  return null;
}
const itemHash = (v: unknown) => (v === undefined ? '' : metaHash(v));
const gymsItem = (r: Row) => (r?.gyms?.length ? { gyms: r.gyms, active: r.active } : undefined); // as readMeta has it

/**
 * Saves the settings a sync takes onto this phone (`pull`) and deletes those another phone deleted (`remove`), each only if it's
 * still as the sync read it (`base`, from readMeta): one changed here while the sync was out stays, and the next sync sends it up.
 */
export async function applySyncedMeta(base: MetaItems, pull: MetaItems, remove: string[]): Promise<{ pulled: number; removed: number; skipped: number }> {
  const out = { pulled: 0, removed: 0, skipped: 0 };
  const ops = [...Object.entries(pull).map(([k, v]) => ({ k, v, gone: false })), ...remove.map((k) => ({ k, v: undefined as unknown, gone: true }))];
  const count = (o: { gone: boolean }) => { if (o.gone) out.removed++; else out.pulled++; };
  const tx = (await db()).transaction(['profile', 'program', 'settings', 'config'], 'readwrite');
  try {
    for (const o of ops) {
      const at = metaRow(o.k);
      if (!at) continue;
      const s = tx.objectStore(at.store), row = await s.get(at.key);
      if (itemHash(at.get(row)) !== itemHash(base[o.k])) { out.skipped++; continue; }
      const next = o.gone ? at.del(row) : at.put(o.v, row);
      if (next === undefined) { out.skipped++; continue; } // doesn't read (a synced value is untrusted): this phone's stays
      if (next) await s.put(next); else await s.delete(at.key);
      count(o);
    }
    await tx.done;
  } catch (e) {
    try { tx.abort(); } catch { /* already aborted: keep the real error */ }
    await tx.done.catch(() => {});
    throw e;
  }
  const gyms = ops.find((o) => o.k === 'gyms');
  if (gyms) {
    const g = (await shared()).transaction('kv', 'readwrite');
    const row = await g.store.get('gyms');
    if (itemHash(gymsItem(row)) !== itemHash(base.gyms)) out.skipped++;
    else { await g.store.put(gyms.gone ? { key: 'gyms', gyms: [] } : { key: 'gyms', ...(gyms.v as object) }); count(gyms); }
    await g.done;
  }
  return out;
}

/** This phone's copies that a sync replaced (domain/replaced). */
export const getReplaced = async (): Promise<Replaced[]> => (await db()).getAll('replaced');
/** Saved before the sync takes the other copy; the same key again (a sync redone) replaces the record. */
export async function putReplaced(xs: Replaced[]): Promise<void> {
  const tx = (await db()).transaction('replaced', 'readwrite');
  await Promise.all([...xs.map((x) => tx.store.put(x)), tx.done]);
}
export const deleteReplaced = async (key: string): Promise<void> => { await (await db()).delete('replaced', key); };
/** Deletes the copies replaced before `before` (epoch ms); returns how many went. */
export async function pruneReplaced(before: number): Promise<number> {
  const tx = (await db()).transaction('replaced', 'readwrite');
  let n = 0;
  for (let c = await tx.store.openCursor(); c; c = await c.continue()) if ((c.value as Replaced).at < before) { void c.delete(); n++; }
  await tx.done;
  return n;
}

/** Note-name → exercise mappings the user confirmed while pasting notes. On this device only. */
export async function getAliases(): Promise<Record<string, string>> {
  const x: { map: Record<string, string> } | undefined = await (await db()).get('config', 'aliases');
  return x?.map ?? {};
}
export const putAliases = async (map: Record<string, string>): Promise<void> => { await (await db()).put('config', { key: 'aliases', map }); };

/** Gyms and which one is active. Shared by everyone using this phone. */
export async function getGyms(): Promise<{ gyms: Gym[]; active?: string }> {
  const x: { gyms: Gym[]; active?: string } | undefined = await (await shared()).get('kv', 'gyms');
  return { gyms: x?.gyms ?? [], active: x?.active };
}
export const putGyms = async (v: { gyms: Gym[]; active?: string }): Promise<void> => { await (await shared()).put('kv', { key: 'gyms', ...v }); };

// Everything that belongs to one person. A profile's screens use these through boundDb, never the bare functions above.
const PER_PROFILE = {
  getAllSets, putSet, addSet, deleteSet, deleteSetWithTombstone, deleteSetsWithTombstones, restoreSet, restoreSets, renameLift, putMany, getAllSettings, putSettings, migrateSettingsOnce, deleteSettings, getTags, putTags, getStatus, putStatus, getAchStart, startAchievements, getBuddyPrefs, putBuddyPrefs, getBuddyLead, putBuddyLead, getBuddyStart, startBuddies, getSpends, addSpend, getSpins, addSpin, getTogether, addTogether, finishTogetherSync, clearTogether, getProfile, putProfile, getProgram, putProgram, getDayPlans, putDayPlan, deleteDayPlan,
  getBody, putBody, putBodyMany, getCycle, putCycleDay, putCycleTracking, clearCycle, finishCycleSync, getPhotoMetas, getPhotoBlob, putPhoto, putPhotoMetas, deletePhoto, getBackupMark, putBackupMark, getTombstones, getTombstoneTimes, addTombstone, getAliases, putAliases, getCloudSeen, putCloudSeen,
  getReplaced, putReplaced, deleteReplaced, pruneReplaced, getSyncSnapshot, applySynced, applySyncedMeta, getBin, restoreFromBin, mergeSyncedBin,
};
export type ProfileDb = typeof PER_PROFILE;
const bound = new Map<string, ProfileDb>();
/**
 * The db functions pinned to one profile. Each picks its database synchronously, so setting `current` around the call pins it —
 * including a call made long after a switch, like a sync importing what it pulled or a photo saved after encoding.
 */
export function boundDb(id: string): ProfileDb {
  let b = bound.get(id);
  if (!b) {
    b = Object.fromEntries(Object.entries(PER_PROFILE).map(([k, f]) => [k, (...args: unknown[]) => {
      const prev = current; current = id;
      try { return (f as (...a: unknown[]) => unknown)(...args); } finally { current = prev; }
    }])) as ProfileDb;
    bound.set(id, b);
  }
  return b;
}
