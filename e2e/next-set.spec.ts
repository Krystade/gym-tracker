import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { goto } from './nav';

// Owner, 2026-12-07: every lift card suggests the weight and reps for the next set. A lift with nothing of its own starts from one
// he does that it compares with, else says what to pick; the steppers follow the next set when it moves under an untouched form.
// Synthetic history only, at the 13 mini's 375×812.
test.use({ serviceWorkers: 'block' });
const SHOTS = 'screenshots/next-set';
mkdirSync(SHOTS, { recursive: true });
const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
const sessions = (exercise: string, w: number, days: [string, number[]][]) =>
  days.flatMap(([d, reps]) => reps.map((r, i) => `${d},${exercise},,${i + 1},${w},${r},,,,sample`));
const ROWS = [
  ...sessions('DB Curl', 30, [['2026-11-23', [10, 10, 9]], ['2026-11-27', [10, 10, 10]], ['2026-12-01', [11, 10, 10]]]),
  ...sessions('Bench Press', 135, [['2026-11-23', [10, 10, 9]], ['2026-11-27', [10, 10, 10]], ['2026-12-01', [11, 10, 10]]]),
];

async function start(page: Page) {
  await page.clock.install({ time: new Date('2026-12-07T18:00:00') });
  await page.goto('/');
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...ROWS].join('\n')) });
  await expect(page.getByText(`✓ Imported ${ROWS.length} new sets`)).toBeVisible();
  await goto(page, 'Today');
}
async function addCard(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill(name);
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
  return page.locator(`[data-card="${name.toLowerCase()}"]`);
}

test('a lift never done: an estimate from one like it, prefilled, with its why; else the start to pick', async ({ page }) => {
  await start(page);
  const incline = await addCard(page, 'Incline DB Curl');
  const target = incline.getByLabel('Target');
  await expect(target).toContainText('Estimate: 3 × 8+ @ 25 lb');
  await expect(target.locator('.target-why')).toHaveText('From your DB Curl, on the light side: adjust after the first set');
  await expect(incline.getByRole('textbox', { name: 'Weight' })).toHaveValue('25');
  await expect(incline.getByRole('textbox', { name: 'Reps' })).toHaveValue('8');
  await incline.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/estimate-card.png` });
  await incline.getByRole('button', { name: 'Why this weight' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('No history yet: an estimate from your DB Curl (a lift like it: the same movement and gear), on the light side.');
  const line = sheet.locator('[data-input="similar"]');
  await expect(line).toContainText('From your DB Curl');
  await expect(line).toContainText(/e1RM about \d+ lb → 25 lb × 8\+/);
  await expect(line).toContainText('b · Learned');
  await page.screenshot({ path: `${SHOTS}/estimate-sheet.png` });
  await goto(page, 'Today');

  // Nothing he does compares with a cable crunch: no weight made up, the range's bottom to pick for.
  const crunch = await addCard(page, 'Cable Crunch');
  await expect(crunch.getByLabel('Target')).toContainText('3 × 8–12');
  await expect(crunch.getByLabel('Target').locator('.target-why')).toHaveText('Pick a weight you could do about 8 reps with');
  await expect(crunch.getByRole('textbox', { name: 'Weight' })).toHaveValue('');
  await expect(crunch.getByRole('textbox', { name: 'Reps' })).toHaveValue('8');
  await crunch.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/pick-card.png` });

  // A bodyweight lift starts at bodyweight.
  const pull = await addCard(page, 'Pull-up');
  await expect(pull.getByLabel('Target')).toContainText('3 × 8–12 @ BW');
  await expect(pull.getByRole('textbox', { name: 'Weight' })).toHaveValue('0');
  await pull.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/bodyweight-card.png` });
});

test('Undo after a delete: the untouched steppers follow the next set back', async ({ page }) => {
  await start(page);
  const card = await addCard(page, 'Bench Press');
  const rows = card.getByRole('list', { name: 'Sets for Bench Press' }).getByRole('listitem');
  const reps = card.getByRole('textbox', { name: 'Reps' }), weight = card.getByRole('textbox', { name: 'Weight' });
  const log = async (w: string, r: string) => {
    const n = await rows.count();
    await weight.fill(w); await reps.fill(r);
    await card.getByRole('button', { name: /^Add set/ }).click();
    await expect(rows).toHaveCount(n + 1);
  };
  await log('135', '12');
  await log('145', '6');
  const next = card.getByLabel('Next set');
  await expect(next).toContainText(/Next set \d+ @ 145 lb/);
  // Set 2 deleted: the next set is from set 1 again (the form comes back fresh after the edit).
  await rows.nth(1).getByRole('button').click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(next).toContainText(/Next set \d+ @ 135 lb/);
  await expect(weight).toHaveValue('135');
  // Undo: set 2 is back, and so is the next set from it, in the line and the steppers alike.
  await card.getByRole('status').filter({ hasText: 'Set 2 deleted' }).getByRole('button', { name: 'Undo' }).click();
  await expect(rows).toHaveCount(2);
  await expect(next).toContainText(/Next set \d+ @ 145 lb/);
  const shown = (await next.innerText()).match(/Next set (\d+) @ 145 lb/)![1];
  await expect(weight).toHaveValue('145');
  await expect(reps).toHaveValue(shown);
  // Typed into, the form is his (kept as a draft through the edit): a change under it leaves it.
  await reps.fill('5');
  await rows.nth(1).getByRole('button').click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(reps).toHaveValue('5');
  await card.getByRole('status').filter({ hasText: 'Set 2 deleted' }).getByRole('button', { name: 'Undo' }).click();
  await expect(next).toContainText(/Next set \d+ @ 145 lb/);
  await expect(reps).toHaveValue('5');
  await expect(weight).toHaveValue('145');
});
