import { describe, expect, it } from 'vitest';
import { BAR_H, BAR_W, GAP, intent, MENU_ROW, MENU_W, placeMenu, SWIPE_AT, SWIPE_MAX, swipeOffset } from './bubbleLayout';

// The thread sheet on the 13 mini: its on-screen part from 10 to 700, 16 in from each side (343 wide).
const AREA = { top: 10, bottom: 700, left: 16, right: 359 };
const theirs = (top: number, height = 38, width = 120) => ({ top, left: 16, width, height });
const mine = (top: number, height = 38, width = 120) => ({ top, left: 359 - width, width, height });
const inside = (p: ReturnType<typeof placeMenu>, rows: number) => {
  for (const [t, h, l, w] of [[p.bar.top, BAR_H, p.bar.left, BAR_W], [p.menu.top, rows * MENU_ROW, p.menu.left, MENU_W], [p.bubble.top, p.bubble.height, null, null]] as const) {
    expect(t).toBeGreaterThanOrEqual(AREA.top);
    expect(t + h).toBeLessThanOrEqual(AREA.bottom);
    if (l != null && w != null) { expect(l).toBeGreaterThanOrEqual(AREA.left); expect(l + w).toBeLessThanOrEqual(AREA.right); }
  }
};
/** Nothing of the three overlaps: in order top to bottom, each GAP or more below the last. */
const apart = (p: ReturnType<typeof placeMenu>, rows: number) => {
  const xs = [[p.bar.top, BAR_H], [p.bubble.top, p.bubble.height], [p.menu.top, rows * MENU_ROW]].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < xs.length; i++) expect(xs[i][0] - (xs[i - 1][0] + xs[i - 1][1])).toBeGreaterThanOrEqual(GAP);
};

describe('placeMenu', () => {
  it('mid-thread: the bubble stays, the bar above it and the menu below, on the bubble’s own side', () => {
    const p = placeMenu(AREA, theirs(300), false, 2);
    expect(p).toEqual({ bar: { top: 300 - GAP - BAR_H, left: 16 }, bubble: { top: 300, left: 16, height: 38 }, menu: { top: 338 + GAP, left: 16 } });
    const q = placeMenu(AREA, mine(300), true, 2);
    expect(q.bar.left + BAR_W).toBe(359);
    expect(q.menu.left + MENU_W).toBe(359);
    expect(q.bubble.top).toBe(300);
  });

  it('near the top: the bar flips below the bubble, the menu under it; near the bottom: both above', () => {
    const top = placeMenu(AREA, theirs(30), false, 2);
    expect(top.bubble.top).toBe(30);
    expect(top.bar.top).toBe(30 + 38 + GAP);
    expect(top.menu.top).toBe(top.bar.top + BAR_H + GAP);
    inside(top, 2); apart(top, 2);
    const bottom = placeMenu(AREA, mine(640), true, 2);
    expect(bottom.bubble.top).toBe(640);
    expect(bottom.menu.top + 2 * MENU_ROW).toBe(640 - GAP);
    expect(bottom.bar.top + BAR_H).toBe(bottom.menu.top - GAP);
    inside(bottom, 2); apart(bottom, 2);
  });

  it('a bubble partly out of view, or a tall one with the keyboard up, moves as one stack and stays in the area', () => {
    const cut = placeMenu(AREA, theirs(-20, 120), false, 2);
    expect(cut.bar.top).toBe(AREA.top);
    inside(cut, 2); apart(cut, 2);
    // The keyboard up: the sheet's on-screen part is 380 high, and the bubble is a 140-character message (7 lines).
    const kb = { ...AREA, bottom: 390 };
    const tall = placeMenu(kb, mine(200, 170, 280), true, 2);
    expect(tall.bubble.height).toBe(170);
    inside({ ...tall }, 2);
    expect(tall.menu.top + 2 * MENU_ROW).toBeLessThanOrEqual(390);
    apart(tall, 2);
  });

  it('a bubble taller than what’s left between the bar and the menu is cut to fit between them', () => {
    const tiny = { ...AREA, bottom: 260 };
    const p = placeMenu(tiny, theirs(40, 200, 300), false, 2);
    expect(p.bar.top).toBe(10);
    expect(p.menu.top + 2 * MENU_ROW).toBe(260);
    expect(p.bubble.top).toBe(10 + BAR_H + GAP);
    expect(p.bubble.height).toBe(260 - 10 - BAR_H - 2 * MENU_ROW - 2 * GAP);
    apart(p, 2);
  });

  it('a bar wider than a narrow bubble is kept on the screen', () => {
    const p = placeMenu(AREA, mine(300, 38, 60), true, 2);
    expect(p.bar.left).toBe(359 - BAR_W);
    const q = placeMenu({ ...AREA, right: 250 }, theirs(300), false, 2);
    expect(q.bar.left + BAR_W).toBe(250);
    expect(q.bar.left).toBeGreaterThanOrEqual(-50); // narrower than the bar: its right edge wins
  });
});

describe('swipe to reply', () => {
  it('follows the finger to the threshold, then gives harder and harder up to the cap', () => {
    expect(swipeOffset(-20)).toBe(0);
    expect(swipeOffset(30)).toBe(30);
    expect(swipeOffset(SWIPE_AT)).toBe(SWIPE_AT);
    const far = [70, 100, 160, 400].map(swipeOffset);
    for (let i = 1; i < far.length; i++) expect(far[i]).toBeGreaterThan(far[i - 1]);
    expect(Math.max(...far)).toBeLessThan(SWIPE_MAX);
    expect(swipeOffset(1e6)).toBeCloseTo(SWIPE_MAX, 5);
    expect(far[0]).toBeLessThan(70); // past the threshold it trails the finger
  });

  it('is a swipe only when clearly sideways and to the right; anything else past the slop is a scroll', () => {
    expect(intent(6, 6)).toBe('still');
    expect(intent(20, 4)).toBe('swipe');
    expect(intent(15, 10)).toBe('swipe');
    expect(intent(15, 11)).toBe('scroll'); // a drifting scroll stays a scroll
    expect(intent(-30, 0)).toBe('scroll'); // left is nothing of ours
    expect(intent(2, 30)).toBe('scroll');
  });
});
