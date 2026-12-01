import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { goto } from './nav';

// Owner, 2026-11-30: every switch in a superset, a round's end too (B→A, a tri-set's C→A), glides to the next lift's card and
// lands its top just under the notch (no profile bar on a phone with one profile). At the 13 mini's 375×812 with its notch
// (insets faked as in e2e/superset). Synthetic log only.
const TOP = 47, BOTTOM = 34, GAP = 8;
const SHOTS = 'screenshots/r69';
mkdirSync(SHOTS, { recursive: true });
test.use({ serviceWorkers: 'block' });

async function notched(page: Page) {
  const inset = (s: string) => s.replace(/env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g, (_, side: string) => `${side === 'top' ? TOP : side === 'bottom' ? BOTTOM : 0}px`);
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (!req.url().startsWith('http://127.0.0.1')) return route.abort();
    if (!['document', 'stylesheet'].includes(req.resourceType())) return route.continue();
    const res = await route.fetch();
    return route.fulfill({ response: res, body: inset(await res.text()) });
  });
}

const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
// Last week's session of the three lifts, imported without times: each card has its Last and target lines, nothing grouped yet.
const LAST_WEEK = ['Cable Curl,,{n},40,12', 'Cable Pushdown,,{n},50,12', 'Face Pull,,{n},30,12']
  .flatMap((r) => [1, 2, 3].map((n) => `2026-10-09,${r.replace('{n}', String(n))},,,,sample`));

async function start(page: Page) {
  await notched(page);
  await page.clock.install({ time: new Date('2026-10-16T18:00:00') });
  await page.goto('/');
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...LAST_WEEK].join('\n')) });
  await expect(page.getByText(`✓ Imported ${LAST_WEEK.length} new sets`)).toBeVisible();
  await goto(page, 'Today');
}

async function addCard(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill(name);
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
  return page.locator(`[data-card="${name.toLowerCase()}"]`);
}

/** Every scroll position the page passes through from here, as its scroll events report them (not timer-driven). */
const record = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { ys: number[] };
  w.ys = [scrollY];
  if (!(window as unknown as { rec?: boolean }).rec) {
    (window as unknown as { rec?: boolean }).rec = true;
    addEventListener('scroll', () => w.ys.push(scrollY), { passive: true });
  }
});

/** Waits for the page to stop scrolling: the same position for 300 ms. Returns positions sampled every ~20 ms on the way. */
async function settle(page: Page): Promise<number[]> {
  const ys: number[] = [];
  let still = 0;
  for (let i = 0; i < 200 && still < 15; i++) {
    const y = await page.evaluate(() => scrollY);
    still = ys.length && y === ys.at(-1) ? still + 1 : 0;
    ys.push(y);
    await page.waitForTimeout(20);
  }
  return ys;
}

/**
 * A set on `card` at `at` on Oct 16 (the clock held there), with weight and reps the first time. Then the page's glide: the
 * positions it passed through, and where it came to rest.
 */
async function logSet(page: Page, card: Locator, at: string, weight?: string) {
  if (weight) {
    await card.getByRole('textbox', { name: 'Weight' }).fill(weight);
    await card.getByRole('textbox', { name: 'Reps' }).fill('12');
  }
  await page.clock.pauseAt(new Date(`2026-10-16T${at}`));
  const add = card.getByRole('button', { name: /^Add set/ });
  await add.scrollIntoViewIfNeeded();
  await record(page);
  await add.click();
  const sampled = await settle(page);
  const ys = await page.evaluate(() => (window as unknown as { ys: number[] }).ys);
  return { ys, sampled };
}

/** It glided (several positions between where it was and where it stopped, not one jump) and `card`'s top is under the notch. */
async function glidedTo(page: Page, card: Locator, g: { ys: number[]; sampled: number[] }, what: string) {
  const from = g.ys[0], to = g.ys.at(-1)!;
  const between = new Set(g.ys.filter((y) => Math.abs(y - from) > 1 && Math.abs(y - to) > 1));
  console.log(`${what}: ${from} → ${to}, scroll events at ${g.ys.join(' ')}; sampled every ~20 ms ${g.sampled.join(' ')}`);
  expect(Math.abs(to - from), `${what}: it scrolled`).toBeGreaterThan(40);
  expect(between.size, `${what}: animated, not one jump`).toBeGreaterThanOrEqual(3);
  const top = (await card.boundingBox())!.y;
  expect(top, `${what}: the card's top just under the notch`).toBeGreaterThanOrEqual(TOP + GAP - 2);
  expect(top, `${what}: the card's top just under the notch`).toBeLessThanOrEqual(TOP + GAP + 2);
  await expect(card.locator('.card-head .link')).toBeFocused();
  const add = (await card.getByRole('button', { name: /^Add set/ }).boundingBox())!;
  const bar = (await page.locator('.rest-timer').boundingBox())!;
  expect(add.y + add.height, `${what}: its Add set above the timer's bar`).toBeLessThanOrEqual(bar.y);
}

test('a pair: A→B and the round’s end B→A both glide to the card, its top under the notch', async ({ page }) => {
  await start(page);
  const curl = await addCard(page, 'Cable Curl'), push = await addCard(page, 'Cable Pushdown');
  const sw = page.getByRole('timer', { name: 'Switch' }), rest = page.getByRole('timer', { name: 'Rest' });
  // A round each on its own, then back to curls: a pair.
  await logSet(page, curl, '18:30:00', '40');
  await logSet(page, push, '18:31:00', '50');
  const ab = await logSet(page, curl, '18:33:30');
  await expect(sw).toBeVisible();
  await glidedTo(page, push, ab, 'A→B');
  await page.screenshot({ path: `${SHOTS}/switch-a-b.png` });
  // The pushdown ends the round: the full rest, and the curls (the next round's first) come up.
  const ba = await logSet(page, push, '18:34:30');
  await expect(rest).toBeVisible();
  await glidedTo(page, curl, ba, 'B→A');
  await expect(curl).toHaveClass(/partner-ready/);
  await page.screenshot({ path: `${SHOTS}/switch-b-a.png` });
});

test('a tri-set: B→C, then the round’s end C→A glides to the first lift', async ({ page }) => {
  await start(page);
  const curl = await addCard(page, 'Cable Curl'), push = await addCard(page, 'Cable Pushdown'), pull = await addCard(page, 'Face Pull');
  await logSet(page, curl, '18:30:00', '40');
  await logSet(page, push, '18:31:00', '50');
  await logSet(page, pull, '18:32:00', '30');
  await glidedTo(page, push, await logSet(page, curl, '18:34:30'), 'A→B');
  await glidedTo(page, pull, await logSet(page, push, '18:35:30'), 'B→C');
  const ca = await logSet(page, pull, '18:36:30');
  await expect(page.getByRole('timer', { name: 'Rest' })).toBeVisible();
  await glidedTo(page, curl, ca, 'C→A');
  await page.screenshot({ path: `${SHOTS}/switch-c-a.png` });
});

test('a card folded by hand opens when the switch comes to it; Reduce Motion lands in one jump', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  const curl = await addCard(page, 'Cable Curl'), push = await addCard(page, 'Cable Pushdown');
  await logSet(page, curl, '18:30:00', '40');
  await logSet(page, push, '18:31:00', '50');
  await push.getByRole('button', { name: 'Fold Cable Pushdown' }).click();
  await expect(push.getByRole('button', { name: /^Add set/ })).toHaveCount(0);
  const g = await logSet(page, curl, '18:33:30');
  await expect(push.getByRole('button', { name: /^Add set/ })).toBeVisible();
  const from = g.ys[0], to = g.ys.at(-1)!;
  expect(Math.abs(to - from)).toBeGreaterThan(40);
  expect(new Set(g.ys.filter((y) => Math.abs(y - from) > 1 && Math.abs(y - to) > 1)).size, 'no glide with Reduce Motion').toBeLessThanOrEqual(1);
  const top = (await push.boundingBox())!.y;
  expect(Math.abs(top - (TOP + GAP))).toBeLessThanOrEqual(2);
});
