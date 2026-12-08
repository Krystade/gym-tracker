// The arithmetic behind a thread bubble's long press and swipe to reply (ui/ThreadSheet, ui/BubbleMenu, ui/useBubbleGestures): where the reaction bar,
// the lifted bubble and its menu go, and how far a swiped bubble follows the finger. Pure, so it's tested without a page.

/** A hold this long on a bubble opens its reactions and menu. */
export const HOLD_MS = 400;
/** A finger that moves this far before then was a scroll or a swipe, not a hold. */
export const MOVE_SLOP = 10;
/** A swipe right this far (the bubble's own travel) is a reply once let go. */
export const SWIPE_AT = 56;
/** The most a swiped bubble travels, however far the finger goes. */
export const SWIPE_MAX = 70;
/** Sideways counts as a swipe only once it's this many times the way down, so a scroll that drifts stays a scroll. */
export const SWIPE_RATIO = 1.5;

/** How far the bubble has travelled for a finger `dx` to the right: with it to SWIPE_AT, then harder and harder, never past SWIPE_MAX. */
export function swipeOffset(dx: number): number {
  if (dx <= 0) return 0;
  if (dx <= SWIPE_AT) return dx;
  const room = SWIPE_MAX - SWIPE_AT;
  return SWIPE_AT + room * (1 - Math.exp(-(dx - SWIPE_AT) / (room * 2.5)));
}

/** What a finger that's moved (dx, dy) from where it went down is doing: still a hold or tap, a swipe to reply, or a scroll. */
export function intent(dx: number, dy: number): 'still' | 'swipe' | 'scroll' {
  if (Math.hypot(dx, dy) < MOVE_SLOP) return 'still';
  return dx > 0 && dx >= SWIPE_RATIO * Math.abs(dy) ? 'swipe' : 'scroll';
}

/** The bar's and menu's sizes (styles.css .bm-bar, .bm-menu): six 44px targets on a 4px-padded pill; 48px rows. */
export const BAR_H = 52;
export const BAR_W = 6 * 44 + 5 * 2 + 2 * 4;
export const MENU_ROW = 48;
export const MENU_W = 220;
/** The space between the bar, the bubble and the menu. */
export const GAP = 8;

export interface Box { top: number; left: number; width: number; height: number }
export interface Placed {
  bar: { top: number; left: number };
  bubble: { top: number; left: number; height: number };
  menu: { top: number; left: number };
}

/**
 * Where everything goes, in the coordinates of `area` (the part of the sheet that's on the screen). The bubble stays where it is
 * if it can, with the bar above it and the menu below. Near the top the bar goes below it (then the menu); near the bottom the menu
 * goes above it (and the bar above that). A bubble partly out of view, or too tall for either, moves: the three as one stack, kept
 * in the area; a bubble taller than the area left between the bar and the menu is cut to fit (`bubble.height`).
 * Sideways, the bar and menu line up with the bubble's own side (theirs on the left, yours on the right), kept in the area.
 */
export function placeMenu(area: { top: number; bottom: number; left: number; right: number }, b: Box, mine: boolean, rows: number): Placed {
  const menuH = rows * MENU_ROW;
  const fits = (top: number, h: number) => top >= area.top - 0.5 && top + h <= area.bottom + 0.5;
  const side = (w: number) => Math.round(Math.min(Math.max(mine ? b.left + b.width - w : b.left, area.left), area.right - w));
  const at = (bar: number, bubble: number, menu: number, height = b.height): Placed =>
    ({ bar: { top: Math.round(bar), left: side(BAR_W) }, bubble: { top: Math.round(bubble), left: Math.round(b.left), height: Math.round(height) }, menu: { top: Math.round(menu), left: side(MENU_W) } });

  const bTop = b.top, bBottom = b.top + b.height;
  if (fits(bTop, b.height)) {
    // Bar above, menu below.
    if (fits(bTop - GAP - BAR_H, BAR_H) && fits(bBottom + GAP, menuH)) return at(bTop - GAP - BAR_H, bTop, bBottom + GAP);
    // Near the top: both below.
    if (fits(bBottom + GAP, BAR_H + GAP + menuH)) return at(bBottom + GAP, bTop, bBottom + GAP + BAR_H + GAP);
    // Near the bottom: both above.
    if (fits(bTop - GAP - menuH - GAP - BAR_H, BAR_H + GAP + menuH)) return at(bTop - 2 * GAP - menuH - BAR_H, bTop, bTop - GAP - menuH);
  }
  // Moved: the stack (bar, bubble, menu) as near where the bubble was as the area allows.
  const stack = BAR_H + GAP + b.height + GAP + menuH;
  const room = area.bottom - area.top;
  if (stack <= room) {
    const top = Math.min(Math.max(bTop - GAP - BAR_H, area.top), area.bottom - stack);
    return at(top, top + BAR_H + GAP, top + BAR_H + GAP + b.height + GAP);
  }
  // Taller than the area: bar at its top, menu at its foot, the bubble's top between them.
  const height = Math.max(0, room - BAR_H - menuH - 2 * GAP);
  return at(area.top, area.top + BAR_H + GAP, area.bottom - menuH, height);
}
