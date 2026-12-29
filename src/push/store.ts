import { openDB, type IDBPDatabase } from 'idb';
import type { Waiting } from './badge';

// A small database of its own, shared by the service worker and the page: the app's database keeps its version.
export interface PushRecords {
  /** The last push the service worker got, for the diagnostics. */
  lastPush: { at: number; kind: string | null };
  /** Where the last notification tap wanted to go, for a page that opened at the root instead (WebKit 263687). */
  route: { route: string; at: number };
  /** Your private tags for friends, by uid (state/friendCache keeps it in step), for a friend's push to show yours. */
  tags: Record<string, string>;
  /** What the app icon counts, since the app was last open (push/badge): the service worker adds, opening the app takes it. */
  waiting: Waiting;
  /** The opt-in icon badge is on: the gym reminder counts too. */
  gymBadge: boolean;
}
type Key = keyof PushRecords;

let db: Promise<IDBPDatabase> | null = null;
const open = () => (db ??= openDB('gym-tracker-push', 1, { upgrade: (d) => { d.createObjectStore('kv'); } }));

export async function record<K extends Key>(key: K, value: PushRecords[K]): Promise<void> {
  await (await open()).put('kv', value, key);
}
export async function read<K extends Key>(key: K): Promise<PushRecords[K] | undefined> {
  return (await open()).get('kv', key);
}
/** Changes one in a single transaction, so two pushes at once both count. `f` returning null leaves it as it was. */
export async function change<K extends Key>(key: K, f: (v: PushRecords[K] | undefined) => PushRecords[K] | null): Promise<PushRecords[K] | null> {
  const tx = (await open()).transaction('kv', 'readwrite');
  const next = f(await tx.store.get(key));
  if (next != null) await tx.store.put(next, key);
  await tx.done;
  return next;
}
/** Reads and removes, so a stored route is followed once. */
export async function take<K extends Key>(key: K): Promise<PushRecords[K] | undefined> {
  const d = await open();
  const tx = d.transaction('kv', 'readwrite');
  const v = await tx.store.get(key);
  if (v !== undefined) await tx.store.delete(key);
  await tx.done;
  return v;
}
