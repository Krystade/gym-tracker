import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeFirestore } from './fakeFirestore';
import { inboxDoc, SEND_WAIT_MS, sendMessage, sendPing, sendReaction, sendSticker } from './friends';

// A send the server never answers (owner, 2026-11-12: a sticker that "looked good" and never came, and no write of it ever
// reached Firestore): it says so, and the sends after it to that friend aren't held behind it.

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock('../push/client', () => ({ notifyFriend: notify, notifyLimit: () => {} }));
const STICKER = `data:image/png;base64,${'A'.repeat(4000)}`;
type Batch = { commit: () => Promise<void> };

/** The fake Firestore with every commit left unanswered while `stall.on`. */
function stalling() {
  const w = fakeFirestore({});
  const F = w.cloud.F as unknown as { writeBatch: () => Batch };
  const real = F.writeBatch, stall = { on: true };
  F.writeBatch = () => { const b = real(); if (stall.on) b.commit = () => new Promise<void>(() => {}); return b; };
  return { w, stall };
}

describe('a send that gets no answer', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('fails with a plain reason once SEND_WAIT_MS pass, not before; the next send to that friend then goes', async () => {
    vi.useFakeTimers();
    const { w, stall } = stalling();
    let out: unknown = 'waiting';
    void sendSticker(w.cloud, 'me', 'ana', STICKER).then(() => { out = 'sent'; }, (e: unknown) => { out = e; });
    await vi.advanceTimersByTimeAsync(SEND_WAIT_MS - 1);
    expect(out).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(out).toMatchObject({ plain: true, message: expect.stringMatching(/no answer/i) });
    expect(Object.keys(w.docs).filter((p) => p.startsWith('users/ana/inbox/'))).toEqual([]);

    stall.on = false;
    const next = sendPing(w.cloud, 'me', 'ana', 'strong');
    await vi.advanceTimersByTimeAsync(0);
    await expect(next).resolves.toEqual(expect.any(String));
    expect(Object.values(w.docs).filter((d) => d.kind === 'p')).toHaveLength(1);
  });

  it('one answered in time leaves no timer behind', async () => {
    vi.useFakeTimers();
    const { w, stall } = stalling();
    stall.on = false;
    const sent = sendSticker(w.cloud, 'me', 'bo', STICKER);
    await vi.advanceTimersByTimeAsync(0);
    await expect(sent).resolves.toEqual(expect.any(String));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('reactions and replies', () => {
  const inbox = (w: ReturnType<typeof fakeFirestore>, to: string) => Object.entries(w.docs).filter(([p]) => p.startsWith(`users/${to}/inbox/`))
    .map(([p, d]) => { const { at: _at, ...rest } = d; return { id: p.split('/').pop(), ...rest }; });

  it('a reaction is a document of its own naming the item, counted as any send; one taken back is null and rings nobody', async () => {
    const w = fakeFirestore({});
    notify.mockClear();
    const a = await sendReaction(w.cloud, 'me', 'ana', 'msg_1-A', 'fire');
    expect(notify).toHaveBeenLastCalledWith('inbox', 'ana', a);
    const b = await sendReaction(w.cloud, 'me', 'ana', 'msg_1-A', null);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(inbox(w, 'ana')).toEqual([{ id: a, from: 'me', kind: 'r', re: 'msg_1-A', e: 'fire' }, { id: b, from: 'me', kind: 'r', re: 'msg_1-A', e: null }]);
    expect((w.docs['users/me/sendRate/ana'] as { n: number }).n).toBe(2);
    // Nothing the rules would refuse is even tried.
    expect(() => sendReaction(w.cloud, 'me', 'ana', 'a/b', 'fire')).toThrow();
    expect(() => sendReaction(w.cloud, 'me', 'ana', 'm1', 'kiss' as never)).toThrow();
  });

  it('a reply carries what it answers and its quote; a bad one goes as a plain message', async () => {
    const w = fakeFirestore({});
    const st = `data:image/png;base64,${'A'.repeat(400)}`;
    const m = await sendMessage(w.cloud, 'me', 'ana', ' on my way ', { re: 'm1', q: 'Leaving now?' });
    const s = await sendSticker(w.cloud, 'me', 'ana', st, { re: 'm1', q: 'Leaving now?' });
    const plain = await sendMessage(w.cloud, 'me', 'ana', 'hi', { re: 'm1', q: 'x'.repeat(61) });
    expect(inbox(w, 'ana')).toEqual([
      { id: m, from: 'me', kind: 'm', t: 'on my way', re: 'm1', q: 'Leaving now?' },
      { id: s, from: 'me', kind: 's', sticker: st, re: 'm1', q: 'Leaving now?' },
      { id: plain, from: 'me', kind: 'm', t: 'hi' },
    ]);
  });

  it('reads a reaction and a reply back; an older kind or a bad pointer is dropped', () => {
    const at = { toMillis: () => 5 };
    const read = (x: Record<string, unknown>) => inboxDoc({ id: 'd1', data: () => ({ from: 'ana', at, ...x }) });
    expect(read({ kind: 'r', re: 'm1', e: 'heart' })).toEqual({ id: 'd1', from: 'ana', kind: 'r', re: 'm1', e: 'heart', at: 5 });
    expect(read({ kind: 'r', re: 'm1', e: null })).toEqual({ id: 'd1', from: 'ana', kind: 'r', re: 'm1', at: 5 });
    expect(read({ kind: 'r', re: 'a/b', e: 'heart' })).toBeNull();
    expect(read({ kind: 'r', e: 'heart' })).toBeNull();
    expect(read({ kind: 'x', t: 'from a newer app' })).toBeNull();
    expect(read({ kind: 'm', t: 'ok', re: 'm1', q: 'yes?' })).toEqual({ id: 'd1', from: 'ana', kind: 'm', t: 'ok', re: 'm1', q: 'yes?', at: 5 });
    expect(read({ kind: 'm', t: 'ok', re: 'm1' })).toEqual({ id: 'd1', from: 'ana', kind: 'm', t: 'ok', at: 5 });
  });
});
