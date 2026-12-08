import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { goto } from './nav';

// A test set's result (owner, 2026-12-07, the mockup's option B): a banner at the top under the notch, about 6 s, then it slides
// away; a tap keeps it until its × puts it away. Never for a set that isn't a test.
const SHOTS = 'screenshots/test-banner';
mkdirSync(SHOTS, { recursive: true });
test.use({ serviceWorkers: 'block' });

const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
const day = (i: number) => new Date(Date.UTC(2026, 7, 19 + i * 3)).toISOString().slice(0, 10); // Aug 19, every 3 days
/** Synthetic history (as e2e/card-test): 7 sessions of one working set, 135 to 165 lb × 8; Sep 16 is due a test. */
async function seed(page: Page) {
  const rows = Array.from({ length: 7 }, (_, i) => `${day(i)},Bench Press,,1,${135 + 5 * i},8,,,,sample`);
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...rows].join('\n')) });
  await expect(page.getByText('✓ Imported 7 new sets')).toBeVisible();
}
async function benchCard(page: Page) {
  await goto(page, 'Today');
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Bench Press');
  await page.getByRole('button', { name: /^Bench Press/ }).first().click();
  return page.locator('[data-card="bench press"]');
}
/** Logs the card's test as set up; what the banner should then say: the test's e1RM (Epley) against the recent best, 165 × 8. */
let lastBig = '';
async function logTest(page: Page) {
  const card = page.locator('[data-card="bench press"]');
  const prompt = card.getByRole('group', { name: 'Time for a test' });
  await prompt.getByRole('button', { name: 'Set up the test' }).click();
  const lb = Number(await card.getByRole('textbox', { name: 'Weight' }).inputValue());
  const reps = Number(await card.getByRole('textbox', { name: 'Reps' }).inputValue());
  await card.getByRole('button', { name: /^Add set/ }).click();
  const now = Math.round(lb * (1 + reps / 30)), was = Math.round(165 * (1 + 8 / 30)), d = now - was;
  lastBig = d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '=';
  return `e1RM ${now} lb (was ${was}) · next time `;
}
const banner = (page: Page) => page.locator('.test-banner');

test('a test set brings up its result at the top; it goes by itself after about 6 s; a plain set brings none', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.install({ time: new Date('2026-09-16T18:00:00') });
  await page.goto('/');
  await seed(page);
  const card = await benchCard(page);
  // A plain set first: no banner.
  await card.getByRole('textbox', { name: 'Weight' }).fill('100');
  await card.getByRole('textbox', { name: 'Reps' }).fill('8');
  await card.getByRole('button', { name: /^Add set/ }).click();
  await expect(card.getByRole('list', { name: 'Sets for Bench Press' }).getByRole('listitem')).toHaveCount(1);
  await expect(banner(page)).toHaveCount(0);

  const detail = await logTest(page);
  const b = banner(page);
  await expect(b).toBeVisible();
  await expect(b.locator('.tb-big')).toHaveText(lastBig); // the e1RM change, as the mockup's +3
  await expect(b.locator('b')).toHaveText('Test done · Bench Press');
  await expect(b.locator('.tb-detail')).toHaveText(new RegExp(`^${detail.replace(/[()]/g, '\\$&')}\\d+ × \\d+\\+?$`)); // today's plain set counts toward next time too
  // At the top, under the notch, and no taller than itself: what's under the rest of the screen still takes taps.
  await page.waitForTimeout(400); // its slide in
  const box = (await b.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeLessThan(60);
  expect(box.height).toBeLessThan(110);
  const under = await page.evaluate((y) => !!document.elementFromPoint(187, y)?.closest('.test-banner'), box.y + box.height + 8);
  expect(under).toBe(false);
  await page.screenshot({ path: `${SHOTS}/1-shown.png` });
  // Still up at 5 s, gone after 6.
  await page.clock.runFor(5_000);
  await expect(b).toBeVisible();
  await page.clock.runFor(1_200);
  await expect(b).toHaveCount(0);
});

test('a tap keeps the banner past 6 s, until its × puts it away', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.install({ time: new Date('2026-09-16T18:00:00') });
  await page.goto('/');
  await seed(page);
  await benchCard(page);
  await logTest(page);
  const b = banner(page);
  await expect(b).toBeVisible();
  await b.getByRole('button', { name: /^Test done · Bench Press.*: keep it$/ }).click();
  await expect(b).toHaveClass(/pinned/);
  await expect(b.locator('.tb-bar')).toHaveCount(0);
  await page.clock.runFor(15_000);
  await expect(b).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/2-pinned.png` });
  await b.getByRole('button', { name: 'Dismiss test result' }).click();
  await expect(b).toHaveCount(0);
});

test('with reduced motion it comes and goes without sliding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-09-16T18:00:00') });
  await page.goto('/');
  await seed(page);
  await benchCard(page);
  await logTest(page);
  const b = banner(page);
  await expect(b).toBeVisible();
  expect(await b.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await page.clock.runFor(6_100);
  await expect(b).toHaveCount(0);
});
