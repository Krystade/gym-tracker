import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { BIN_MAX, binKey, markBack, mergeBin, restoredSet, shownBin, toBin, unskipped, type BinEntry } from './bin';
import { mergeMonth, mergeMonthKept, splitByMonth, type CloudMonth } from './cloud';
import type { SetEntry } from './types';
import type { DayPlan, Program } from './program';
import { deleteSetsWithTombstones, deleteSetWithTombstone, getAllSets, getBin, getSyncSnapshot, mergeSyncedBin, putSet, renameLift, resetDbForTests, restoreFromBin, restoreSet, restoreSets } from '../db/db';

// Deleted sets kept whole for 30 days to restore (owner, 2026-11-30). Synthetic sets only.
const DAY = 24 * 3600 * 1000;
const NOW = Date.parse('2026-11-30T18:00:00Z');
const set = (date: string, setNo: number, over: Partial<SetEntry> = {}): SetEntry =>
  ({ id: `app|${date}|db curl|${setNo}`, date, seq: Date.parse(`${date}T18:00:00Z`) + setNo, exercise: 'DB Curl', setNo, weight: 40, reps: 10, flags: [], source: 'app', ...over });

describe('mergeBin', () => {
  it('one entry per delete, put back if either side was, past 30 days gone, the same either way round', () => {
    const a = { at: NOW - DAY, set: set('2026-11-29', 1) }, b = { at: NOW - 2 * DAY, set: set('2026-11-28', 1) };
    const old = { at: NOW - 31 * DAY, set: set('2026-10-29', 1) };
    const backA = { ...a, back: NOW - 3600_000 };
    const one = mergeBin([a, b, old], [backA], NOW), two = mergeBin([backA], [old, b, a], NOW);
    expect(one).toEqual(two);
    expect(one.map(binKey)).toEqual([binKey(b), binKey(a)]);
    expect(one[1].back).toBe(backA.back);
    expect(shownBin(one).map(binKey)).toEqual([binKey(b)]);
    // Not an entry: left out, never thrown on.
    expect(mergeBin([null, { at: 'x' }, { at: 1 }, a], [], NOW)).toEqual([a]);
  });
  it('the same set number deleted twice is two entries: a set logged again under the id keeps the old copy', () => {
    const first = { at: NOW - 3 * DAY, set: set('2026-11-27', 3, { weight: 45 }) }, again = { at: NOW - DAY, set: set('2026-11-27', 3, { weight: 50 }) };
    expect(mergeBin([first], [again], NOW)).toHaveLength(2);
    // An Undo puts back the newest delete of that id, not the older one.
    const marked = markBack([first, again], [first.set.id], NOW);
    expect(marked.map((e) => e.back)).toEqual([undefined, NOW]);
  });
  it('keeps the newest BIN_MAX', () => {
    const many = Array.from({ length: BIN_MAX + 5 }, (_, i) => ({ at: NOW - DAY + i, set: set('2026-11-29', i + 1) }));
    const kept = mergeBin(many, [], NOW);
    expect(kept).toHaveLength(BIN_MAX);
    expect(kept[0].at).toBe(NOW - DAY + 5);
  });
});

describe('restoredSet', () => {
  const e: BinEntry = { at: NOW - DAY, set: set('2026-11-29', 2) };
  it('under its own id, stamped, when the id is free', () => {
    expect(restoredSet(e, [set('2026-11-29', 1)], NOW)).toEqual({ ...e.set, restoredAt: NOW });
  });
  it('as the lift’s next set that day when a set logged since holds its id', () => {
    const log = [set('2026-11-29', 1), set('2026-11-29', 2, { weight: 50 })];
    expect(restoredSet(e, log, NOW)).toMatchObject({ id: 'app|2026-11-29|db curl|3', setNo: 3, weight: 40, restoredAt: NOW });
  });
});

describe('unskipped', () => {
  const program: Program = { key: 'program', perSession: 4, createdAt: '', days: [{ name: 'A', slots: [{ exercise: 'DB Curl', sets: 3, repMin: 8, repMax: 12 }, { exercise: 'Cable Row', sets: 3, repMin: 8, repMax: 12 }] }] };
  const plan: DayPlan = { key: 'day:2026-11-29', date: '2026-11-29', day: 0, skips: ['DB Curl', 'Cable Row'], swaps: {} };
  it('takes the lift’s skip off, swaps applied; nothing to take back is null', () => {
    expect(unskipped(program, plan, 'DB Curl')?.skips).toEqual(['Cable Row']);
    expect(unskipped(program, { ...plan, swaps: { 'Cable Row': 'Seated Row' } }, 'Seated Row')?.skips).toEqual(['DB Curl']);
    expect(unskipped(program, { ...plan, skips: [] }, 'DB Curl')).toBeNull();
    expect(unskipped(null, plan, 'DB Curl')).toBeNull();
    expect(unskipped(program, undefined, 'DB Curl')).toBeNull();
  });
});

describe('the bin in a month’s sync', () => {
  const gone = set('2026-11-29', 2);
  const entry: BinEntry = { at: NOW - DAY, set: gone };
  const local = (bin?: BinEntry[]) => ({ sets: [set('2026-11-29', 1)], body: [], tombstones: new Set([gone.id]), tombAt: { [gone.id]: NOW - DAY }, ...(bin && { bin }) });
  const remote = (over: Partial<CloudMonth> = {}): CloudMonth => ({ sets: [set('2026-11-29', 1)], body: [], deleted: { [gone.id]: NOW - DAY }, updatedAt: 1, ...over });
  it('goes up with the month, comes down from it, and is no change once both have it', () => {
    const up = mergeMonth(local([entry]), remote(), NOW);
    expect(up.doc.bin).toEqual([entry]);
    expect(up.changed).toBe(true);
    const down = mergeMonth(local(), remote({ bin: [entry] }), NOW);
    expect(down.doc.bin).toEqual([entry]);
    expect(down.changed).toBe(false);
    expect(mergeMonth(local([entry]), remote({ bin: [entry] }), NOW).changed).toBe(false);
    // Put back on one phone: the mark wins on both.
    const back = mergeMonth(local([{ ...entry, back: NOW }]), remote({ bin: [entry] }), NOW);
    expect(back.doc.bin).toEqual([{ ...entry, back: NOW }]);
    expect(back.changed).toBe(true);
  });
  it('an empty bin leaves the month as it was before bins; one past 30 days is dropped', () => {
    expect('bin' in mergeMonth(local(), remote(), NOW).doc).toBe(false);
    const stale = mergeMonth(local(), remote({ bin: [{ ...entry, at: NOW - 31 * DAY }] }), NOW);
    expect('bin' in stale.doc).toBe(false);
    expect(stale.changed).toBe(true);
  });
  it('mergeMonthKept carries the month’s bin through to what it writes', () => {
    const r = mergeMonthKept(local([{ ...entry, back: NOW }]), remote({ bin: [entry] }), null, NOW);
    expect(r.write.month?.bin).toEqual([{ ...entry, back: NOW }]);
    expect(mergeMonthKept(local(), remote({ bin: [entry] }), null, NOW).doc.bin).toEqual([entry]);
  });
  it('splitByMonth hands each month its own deleted sets', () => {
    const oct = { at: NOW - DAY, set: set('2026-10-20', 1) };
    const m = splitByMonth([set('2026-11-29', 1)], [], new Set([gone.id, oct.set.id]), {}, [entry, oct]);
    expect(m.get('2026-11')?.bin).toEqual([entry]);
    expect(m.get('2026-10')?.bin).toEqual([oct]);
  });
});

describe('the bin on the phone (db)', () => {
  beforeEach(() => { globalThis.indexedDB = new IDBFactory(); resetDbForTests(); });
  it('a delete made here keeps the sets whole; Undo marks them put back', async () => {
    const a = set('2026-11-29', 1), b = set('2026-11-29', 2, { note: 'kept' });
    await putSet(a); await putSet(b);
    await deleteSetsWithTombstones([a.id, b.id]);
    expect(await getAllSets()).toEqual([]);
    const bin = await getBin();
    expect(bin.map((e) => e.set)).toEqual([a, b]);
    expect((await getSyncSnapshot()).bin).toEqual(bin);
    await restoreSets([{ ...a, restoredAt: Date.now() }]);
    expect(shownBin(await getBin()).map((e) => e.set.id)).toEqual([b.id]);
    // One set's delete and its Undo, the same.
    await deleteSetWithTombstone(a.id);
    expect(shownBin(await getBin()).map((e) => e.set.id).sort()).toEqual([a.id, b.id]);
    await restoreSet({ ...a, restoredAt: Date.now() });
    expect(shownBin(await getBin()).map((e) => e.set.id)).toEqual([b.id]);
  });
  it('restoreFromBin puts the set back and marks that entry; a delete another phone made, or a rename, keeps nothing here', async () => {
    const a = set('2026-11-29', 1);
    await putSet(a);
    await deleteSetsWithTombstones([a.id]);
    const [e] = await getBin();
    await restoreFromBin({ ...a, restoredAt: Date.now() }, binKey(e));
    expect(await getAllSets()).toEqual([{ ...a, restoredAt: expect.any(Number) }]);
    expect(shownBin(await getBin())).toEqual([]);
    await deleteSetsWithTombstones([a.id], null); // a sync's: its copy comes with the month
    expect(shownBin(await getBin())).toEqual([]);
    const c = set('2026-11-29', 4, { exercise: 'Curl' , id: 'app|2026-11-29|curl|4' });
    await putSet(c);
    await renameLift('Curl', 'DB Curl');
    expect(shownBin(await getBin())).toEqual([]);
  });
  it('a sync’s bin merges in', async () => {
    const e: BinEntry = { at: Date.now() - DAY, set: set('2026-11-28', 1) };
    await mergeSyncedBin([e]);
    await mergeSyncedBin([e]);
    expect(await getBin()).toEqual([e]);
    expect(toBin(await getBin(), [], Date.now())).toEqual([e]);
  });
});
