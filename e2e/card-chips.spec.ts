import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { goto, openProgram } from './nav';

// A Test, Warm-up or Pain chip picked before the set is logged stays picked when Today's cards are re-mounted (owner, 2026-12-07:
// a test set came in untagged). Swapping a planned lift, the Add exercise picker and another tab all take Today's cards down and
// put them back. Synthetic logs only.
test.use({ serviceWorkers: 'block' });

const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
const day = (i: number) => new Date(Date.UTC(2026, 7, 19 + i * 3)).toISOString().slice(0, 10); // Aug 19, every 3 days
/** As e2e/card-test: 7 sessions of one bench set, the weight rising; Sep 16 is due a test. */
async function seed(page: Page) {
  const rows = Array.from({ length: 7 }, (_, i) => `${day(i)},Bench Press,,1,${135 + 5 * i},8,,,,sample`);
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...rows].join('\n')) });
  await expect(page.getByText('✓ Imported 7 new sets')).toBeVisible();
}
const benchCard = (page: Page) => page.locator('[data-card="bench press"]');
async function addBench(page: Page) {
  await goto(page, 'Today');
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Bench Press');
  await page.getByRole('button', { name: /^Bench Press/ }).first().click();
  return benchCard(page);
}
const chip = (card: Locator, name: string) => card.getByRole('group', { name: 'Flags' }).getByRole('button', { name, exact: true });
/** Today's cards down and up again: the Add exercise picker, cancelled. */
async function pickerAndBack(page: Page) {
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
}

test('“Set up the test”, untouched, is still a test after the card is re-mounted', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-16T18:00:00') });
  await page.goto('/');
  await seed(page);
  let card = await addBench(page);
  const prompt = card.getByRole('group', { name: 'Time for a test' });
  await prompt.getByRole('button', { name: 'Set up the test' }).click();
  await expect(chip(card, 'Test')).toHaveAttribute('aria-pressed', 'true');
  const lb = await card.getByRole('textbox', { name: 'Weight' }).inputValue();

  for (const away of [() => pickerAndBack(page), async () => { await goto(page, 'Log'); await goto(page, 'Today'); }]) {
    await away();
    card = benchCard(page);
    await expect(card.getByRole('button', { name: /^Add set/ })).toBeVisible();
    await expect(card.getByRole('group', { name: 'Time for a test' }).getByRole('button', { name: 'Not a test' })).toBeVisible();
    await expect(chip(card, 'Test')).toHaveAttribute('aria-pressed', 'true');
    await expect(card.getByRole('textbox', { name: 'Weight' })).toHaveValue(lb);
  }
  // Logged, it is a test; the form is a plain one after it.
  await card.getByRole('button', { name: /^Add set/ }).click();
  await expect(card.getByRole('list', { name: 'Sets for Bench Press' }).getByRole('listitem')).toContainText('test');
  await pickerAndBack(page);
  card = benchCard(page);
  await card.getByRole('button', { name: /^Details/ }).click();
  await expect(chip(card, 'Test')).toHaveAttribute('aria-pressed', 'false');
});

test('“Not a test” stays not a test after the card is re-mounted', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-16T18:00:00') });
  await page.goto('/');
  await seed(page);
  let card = await addBench(page);
  const prompt = () => benchCard(page).getByRole('group', { name: 'Time for a test' });
  await prompt().getByRole('button', { name: 'Set up the test' }).click();
  await prompt().getByRole('button', { name: 'Not a test' }).click();
  await pickerAndBack(page);
  card = benchCard(page);
  await expect(prompt().getByRole('button', { name: 'Set up the test' })).toBeVisible();
  await card.getByRole('button', { name: /^Details/ }).click();
  await expect(chip(card, 'Test')).toHaveAttribute('aria-pressed', 'false');
});

const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'history.sample.csv');

test('chips picked by hand on a planned lift survive swapping another planned lift', async ({ page }) => {
  await page.goto('/');
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles(FIXTURE);
  await expect(page.getByText(/Imported 6 new/)).toBeVisible();
  await goto(page, 'Today');
  await openProgram(page);
  await page.getByRole('textbox', { name: 'Days per week' }).fill('2');
  await page.getByRole('textbox', { name: 'Sets per session' }).fill('14');
  await page.getByRole('button', { name: 'Build program' }).click();
  await expect(page.getByRole('heading', { name: /^Day A/ })).toBeVisible();
  await page.getByRole('button', { name: '‹ Back' }).click();

  const rows = page.getByRole('list', { name: 'Planned exercises' }).getByRole('listitem');
  const first = (await rows.nth(0).locator('.plan-name').getAttribute('data-exercise'))!;
  await rows.nth(0).locator('.plan-name').click();
  const card = page.locator(`[data-card="${first.toLowerCase()}"]`);
  await expect(card.getByRole('button', { name: /^Add set/ })).toBeVisible();
  await card.getByRole('button', { name: /^Details/ }).click();
  await chip(card, 'Warm-up').click();
  await chip(card, 'Pain').click();
  await expect(chip(card, 'Warm-up')).toHaveAttribute('aria-pressed', 'true');

  // Swap the second planned lift: Today's cards go down for the picker and come back.
  await rows.nth(1).getByRole('button', { name: /^Swap/ }).click();
  await expect(page.getByRole('heading', { name: /^Swap / })).toBeVisible();
  await page.locator('.swaps li button').first().click();
  await expect(card.getByRole('button', { name: /^Add set/ })).toBeVisible();
  await expect(chip(card, 'Warm-up')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip(card, 'Pain')).toHaveAttribute('aria-pressed', 'true');
});
