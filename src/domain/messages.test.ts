import { describe, expect, it } from 'vitest';
import {
  docIdOk, foldReactions, itemShort, itemText, KEEP_MS, latestOf, MAX_QUOTE, messageOk, nextReaction, quoteOf, reactionEmoji, shortAgo, superseded, thread, toClear, unreadOf,
  type InboxDoc,
} from './messages';

const p = (id: string, from: string, at: number, e = 'strong'): InboxDoc => ({ id, from, kind: 'p', e, at });
const m = (id: string, from: string, at: number, t: string): InboxDoc => ({ id, from, kind: 'm', t, at });

describe('messages', () => {
  it('shows a ping as its emoji alone (no words), a message as itself, and an unknown ping plainly', () => {
    expect(itemText(p('1', 'a', 0, 'fire'))).toBe('🔥');
    expect(itemText(p('1', 'a', 0, 'gym'))).toBe('🏋️');
    expect(itemText(p('1', 'a', 0, 'kiss'))).toBe('Ping');
    expect(itemText(m('1', 'a', 0, 'gym at 6?'))).toBe('gym at 6?');
    expect(itemShort(p('1', 'a', 0, 'salute'))).toBe('🫡');
    expect(itemShort(m('1', 'a', 0, 'see you   at the\nsquat rack tonight then'))).toBe('see you at the squat ra…');
  });

  it('a sticker shows as its image in the thread and as "sent a sticker" in a row', () => {
    const st: InboxDoc = { id: 's1', from: 'jake', kind: 's', sticker: 'data:image/png;base64,AAAA', at: 5 };
    expect(itemShort(st)).toBe('sent a sticker');
    expect(thread([], [st], [])).toEqual([{ id: 's1', mine: false, at: 5, kind: 's', text: 'Sticker', sticker: 'data:image/png;base64,AAAA' }]);
    expect(thread([p('p1', 'me', 1)], [], [])[0]).not.toHaveProperty('sticker');
  });

  it('merges a thread oldest first, mine and theirs and their gyms, keeping the last 20', () => {
    const t = thread([p('m1', 'me', 10), m('m2', 'me', 30, 'hi')], [p('t1', 'jake', 20, 'clap')], [{ id: 'g1', sent: 25, name: 'Home' }]);
    expect(t.map((x) => [x.id, x.mine, x.kind, x.text])).toEqual([
      ['m1', true, 'p', '💪'], ['t1', false, 'p', '👏'], ['g1', false, 'gym', 'Home'], ['m2', true, 'm', 'hi'],
    ]);
    const many = Array.from({ length: 30 }, (_, i) => p(`x${String(i).padStart(2, '0')}`, 'jake', i));
    expect(thread([], many, []).map((x) => x.id)).toEqual(many.slice(10).map((x) => x.id));
  });

  it('counts unread per friend after their read time, only for friends; finds each one\'s latest', () => {
    const inbox = [p('1', 'jake', 100), p('2', 'jake', 200), m('3', 'jake', 300, 'yo'), p('4', 'ana', 50), p('5', 'gone', 999)];
    expect(unreadOf(inbox, { jake: 150 }, new Set(['jake', 'ana']))).toEqual({ jake: 2, ana: 1 });
    expect(unreadOf(inbox, { jake: 300, ana: 50 }, new Set(['jake', 'ana']))).toEqual({});
    expect(latestOf(inbox).jake.id).toBe('3');
  });

  it('clears what is over 30 days old or from someone no longer a friend', () => {
    const now = 100 * 864e5;
    expect(toClear([p('old', 'jake', now - KEEP_MS - 1), p('new', 'jake', now - 1000), p('ex', 'gone', now)], new Set(['jake']), now)).toEqual(['old', 'ex']);
  });

  it('says how long ago in a few characters', () => {
    const now = 10 * 864e5;
    expect([30e3, 5 * 60e3, 2 * 3600e3, 3 * 864e5].map((d) => shortAgo(now - d, now))).toEqual(['now', '5m', '2h', '3d']);
    expect(shortAgo(now + 5000, now)).toBe('now'); // a clock a little ahead
  });

  it('a reaction is never a line of its own: the latest from each person on an item shows on it, yours and theirs apart', () => {
    const r = (id: string, from: string, at: number, re: string, e?: string): InboxDoc => ({ id, from, kind: 'r', re, at, ...(e && { e }) });
    const mine = [m('m1', 'me', 10, 'leg day?'), r('r1', 'me', 30, 't1', 'fire'), r('r2', 'me', 40, 't1', 'heart')];
    const theirs = [m('t1', 'jake', 20, 'yes'), r('r3', 'jake', 50, 'm1', 'laugh'), r('r4', 'jake', 60, 't1', 'clap')];
    const t = thread(mine, theirs, []);
    expect(t.map((x) => [x.id, x.r])).toEqual([['m1', { them: 'laugh' }], ['t1', { me: 'heart', them: 'clap' }]]);
    // Taken back: the latest has no key, and the item shows no reaction of theirs (yours stays).
    expect(thread(mine, [...theirs, r('r5', 'jake', 70, 't1')], []).find((x) => x.id === 't1')!.r).toEqual({ me: 'heart' });
    expect(thread(mine, [...theirs, r('r5', 'jake', 70, 'm1')], []).find((x) => x.id === 'm1')).not.toHaveProperty('r');
    // Reactions never take one of the 20 places: 20 messages and 30 reactions still show all 20 messages.
    const many = Array.from({ length: 20 }, (_, i) => m(`x${String(i).padStart(2, '0')}`, 'jake', i, 'hi'));
    const rs = Array.from({ length: 30 }, (_, i) => r(`y${i}`, 'jake', 100 + i, 'x00', 'fire'));
    expect(thread([], [...many, ...rs], []).map((x) => x.id)).toEqual(many.map((x) => x.id));
  });

  it('folds reactions: the latest per person and item wins, by time then id; one with no key takes it back', () => {
    const r = (id: string, from: string, at: number, re: string, e?: string): InboxDoc => ({ id, from, kind: 'r', re, at, ...(e && { e }) });
    const f = foldReactions([r('a', 'jake', 10, 'm1', 'fire'), r('b', 'jake', 5, 'm1', 'clap'), r('c', 'ana', 7, 'm1', 'heart'), r('d', 'jake', 1, 'm2', 'bang'), r('e', 'jake', 2, 'm2')]);
    expect([...f.entries()].map(([k, v]) => [k, Object.fromEntries(v)])).toEqual([['m1', { jake: 'fire', ana: 'heart' }]]);
    // Out of order and on the same ms: the later id wins, whatever order they were read in.
    expect(Object.fromEntries(foldReactions([r('z', 'jake', 9, 'm1', 'laugh'), r('y', 'jake', 9, 'm1', 'fire')]).get('m1')!)).toEqual({ jake: 'laugh' });
    expect(superseded([r('a', 'jake', 10, 'm1', 'fire'), r('b', 'jake', 5, 'm1', 'clap'), r('c', 'ana', 7, 'm1', 'heart'), m('m9', 'jake', 1, 'hi')])).toEqual(['b']);
  });

  it('a reaction is no news: no unread, never the latest, and one replaced is cleared', () => {
    const now = 100 * 864e5;
    const r = (id: string, at: number, e?: string): InboxDoc => ({ id, from: 'jake', kind: 'r', re: 'm1', at, ...(e && { e }) });
    const inbox = [m('1', 'jake', now - 5000, 'yo'), r('2', now - 1000, 'fire'), r('3', now - 500, 'heart')];
    expect(unreadOf(inbox, { jake: now - 2000 }, new Set(['jake']))).toEqual({});
    expect(latestOf(inbox).jake.id).toBe('1');
    expect(latestOf([r('2', now)])).toEqual({});
    expect(toClear(inbox, new Set(['jake']), now)).toEqual(['2']);
    // Old or from someone gone: once, however many reasons.
    expect(toClear([r('2', now - KEEP_MS - 9, 'fire'), r('3', now - KEEP_MS - 5)], new Set(['jake']), now)).toEqual(['2', '3']);
  });

  it('a reply keeps what it answers as a quote: a message on one line, 60 characters at most, never half an emoji', () => {
    expect(quoteOf({ kind: 'm', text: 'see you\n\nat  6' })).toBe('see you at 6');
    expect(quoteOf({ kind: 's', text: 'Sticker' })).toBe('Sticker');
    expect(quoteOf({ kind: 'p', text: '🔥' })).toBe('🔥');
    const long = 'Are you going tomorrow at 6? I was thinking squats then a long walk on the incline';
    expect(quoteOf({ kind: 'm', text: long })).toBe(`${long.slice(0, 59).trimEnd()}…`);
    expect(quoteOf({ kind: 'm', text: 'x'.repeat(60) })).toBe('x'.repeat(60));
    const emoji = quoteOf({ kind: 'm', text: '💪'.repeat(40) });
    expect(emoji.length).toBeLessThanOrEqual(MAX_QUOTE);
    expect(emoji).toBe(`${'💪'.repeat(29)}…`);
    // A thread item carries its quote and what it answers, both or neither.
    const reply: InboxDoc = { id: 'm2', from: 'me', kind: 'm', t: 'ok', re: 't1', q: 'yes', at: 3 };
    expect(thread([reply], [], [])[0]).toMatchObject({ re: 't1', q: 'yes' });
    expect(thread([{ ...reply, q: undefined }], [], [])[0]).not.toHaveProperty('re');
  });

  it('a tap on a reaction: another one swaps it in, the same one again takes it back', () => {
    expect(nextReaction(undefined, 'fire')).toBe('fire');
    expect(nextReaction('fire', 'heart')).toBe('heart');
    expect(nextReaction('heart', 'heart')).toBeNull();
    expect(reactionEmoji('bang')).toBe('‼️');
    expect(reactionEmoji('kiss')).toBeNull();
    expect([docIdOk('AbC_d-9'), docIdOk('x'.repeat(40)), docIdOk('x'.repeat(41)), docIdOk('a/b'), docIdOk(''), docIdOk(7)]).toEqual([true, true, false, false, false, false]);
  });

  it('takes 1 to 140 characters as the rules count them (an emoji like 💪 is two)', () => {
    expect([messageOk(''), messageOk('   '), messageOk('x'), messageOk('x'.repeat(140)), messageOk('x'.repeat(141))]).toEqual([false, false, true, true, false]);
    expect([messageOk('💪'.repeat(70)), messageOk('💪'.repeat(71))]).toEqual([true, false]);
  });
});
