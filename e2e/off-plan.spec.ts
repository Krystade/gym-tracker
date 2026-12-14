import { expect, test } from '@playwright/test';
import { goto, openProgram } from './nav';
import { FLEX_NAME } from '../src/domain/program';

const HEADER = 'date,exercise,as_written,set,weight_lb,reps,rir,flags,note,source';
// Synthetic: a chest-and-back week.
const rows = ['2026-09-30', '2026-10-02', '2026-10-03'].flatMap((d) => [1, 2, 3].flatMap((n) => [
  `${d},Machine Chest Press,,${n},120,10,,,,sample`, `${d},Lat Pulldown,,${n},100,10,,,,sample`]));

// Owner, 2026-12-13: 2 sets of a lift the Flex day didn't have were left out of its "9/12".
test('a lift worked today that the plan lacks shows in it, done, and its sets count', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 762 });
  await page.clock.install({ time: new Date('2026-10-05T18:00:00') });
  await page.goto('/');
  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 'h.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...rows].join('\n')) });
  await goto(page, 'Today');
  await openProgram(page);
  await page.getByRole('button', { name: 'Build program' }).click();
  await page.getByRole('button', { name: '‹ Back' }).click();
  const plan = page.getByRole('region', { name: 'Today’s plan' });
  await plan.getByRole('group', { name: 'Program day' }).getByRole('button', { name: FLEX_NAME }).click();
  const toggle = plan.getByRole('button', { name: new RegExp(`Today’s plan · ${FLEX_NAME}`) });
  const total = Number((await toggle.innerText()).match(/(\d+) sets/)![1]);
  const names = plan.getByRole('list', { name: 'Planned exercises' }).locator('.plan-name b');
  expect(await names.allInnerTexts()).not.toContain('Zottman Curl');

  await goto(page, 'Backup');
  await page.getByLabel('Import CSV').setInputFiles({ name: 't.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER,
    '2026-10-05,Zottman Curl,,1,20,12,,,,sample', '2026-10-05,Zottman Curl,,2,20,11,,,,sample'].join('\n')) });
  await goto(page, 'Today');
  const row = plan.getByRole('listitem').filter({ hasText: 'Zottman Curl' });
  await expect(row).toContainText('2/2');
  await expect(row).toContainText('not in the plan');
  await expect(toggle).toContainText(`2/${total + 2} sets`);
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: 'test-results/off-plan.png' });
});
