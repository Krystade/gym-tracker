import { expect, test } from '@playwright/test';
import { goto, openProgram } from './nav';
import { FLEX_NAME } from '../src/domain/program';

const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
// Synthetic: a chest-and-back week, legs last trained three weeks ago.
const rows = [
  ...['2026-09-30', '2026-10-02', '2026-10-03'].flatMap((d) => [1, 2, 3].flatMap((n) => [
    `${d},Machine Chest Press,,${n},120,10,,,,sample`, `${d},Lat Pulldown,,${n},100,10,,,,sample`])),
  '2026-09-14,Leg Press,,1,200,10,,,,sample', '2026-09-14,Seated Leg Curl,,1,80,10,,,,sample',
];

test('a Flex day fits the minutes given and goes to what the week has missed', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-05T18:00:00') });
  await page.goto('/');
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...rows].join('\n')) });
  await expect(page.getByText(`✓ Imported ${rows.length} new sets`)).toBeVisible();
  await goto(page, 'Today');
  await openProgram(page);
  await page.getByRole('button', { name: 'Build program' }).click();
  await page.getByRole('button', { name: '‹ Back' }).click();

  const plan = page.getByRole('region', { name: 'Today’s plan' });
  await plan.getByRole('group', { name: 'Program day' }).getByRole('button', { name: FLEX_NAME }).click();
  await plan.getByRole('textbox', { name: 'Minutes' }).fill('20');
  await expect(plan.getByRole('button', { name: new RegExp(`Today’s plan · ${FLEX_NAME}`) })).toBeVisible();
  const names = plan.getByRole('list', { name: 'Planned exercises' }).locator('.plan-name b');
  // The day is rebuilt for 20 once the typing lands: wait for it rather than read the 30-minute day.
  const length = async () => Number((await plan.getByLabel('Plan length').innerText()).match(/≈ (\d+) min/)![1]);
  await expect.poll(length).toBeLessThanOrEqual(20);
  const mins = await length();
  expect(mins).toBeGreaterThanOrEqual(12);
  const lifts = await names.allInnerTexts();
  expect(lifts).not.toContain('Machine Chest Press');
  expect(lifts).not.toContain('Lat Pulldown');

  // Kept for the day, and Day A is still a tap away.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Today’s plan' }).getByRole('group', { name: 'Program day' }).getByRole('button', { name: FLEX_NAME })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.plan-name b')).toHaveText(lifts);

  // By sets (round 69): the switch keeps the day as it stands, then the stepper sizes it in sets; the hint says the minutes.
  const p2 = page.getByRole('region', { name: 'Today’s plan' });
  await expect(p2.getByLabel('In the other unit')).toHaveText(/^about \d+ sets$/);
  await p2.getByRole('group', { name: 'Size by' }).getByRole('button', { name: 'Sets' }).click();
  const setsBox = p2.getByRole('textbox', { name: 'Sets' });
  const total = async () => (await p2.locator('.plan-count').allInnerTexts()).reduce((a, t) => a + Number(t.split('/')[1]), 0);
  expect(Number(await setsBox.inputValue())).toBe(await total());
  await setsBox.fill('4');
  await expect.poll(total).toBe(4);
  await expect(p2.getByLabel('In the other unit')).toHaveText(/^about \d+ min at /);
  await p2.getByRole('button', { name: 'Sets up' }).click();
  await expect(setsBox).toHaveValue('6');
  await expect.poll(total).toBe(6);
  // Kept for the day, by sets; and the choice is remembered.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Today’s plan' }).getByRole('textbox', { name: 'Sets' })).toHaveValue('6');
  await expect(page.getByRole('region', { name: 'Today’s plan' }).getByRole('group', { name: 'Size by' }).getByRole('button', { name: 'Sets' })).toHaveAttribute('aria-pressed', 'true');

  // The "?" says how it picks.
  await page.getByRole('button', { name: `How ${FLEX_NAME} picks` }).click();
  const sheet = page.getByRole('dialog', { name: `How ${FLEX_NAME} picks` });
  await expect(sheet).toContainText('priority 1');
  await expect(sheet).toContainText('rotates');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
});
