import { expect, test, type Locator, type Page } from '@playwright/test';
import { goto } from './nav';
import { notched } from './layout';

// Align (owner 2026-12-05): a photo lined up over the one before it, by hand (pinch, drag) or Auto, kept on its meta and shown
// so on Compare, the timeline and the full view; and the chin line dragged on Compare, cutting Save as image where it sits.
// Generated pictures only: no photo file is ever committed to this public repo.

/** A figure on `colour`, drawn `k` times its size about the frame's centre: 0.8 is a step further from the camera. */
async function png(page: Page, colour: string, k = 1): Promise<Buffer> {
  const url = await page.evaluate(([c, k]) => {
    const cv = document.createElement('canvas'); cv.width = 600; cv.height = 800;
    const g = cv.getContext('2d')!; g.fillStyle = c; g.fillRect(0, 0, 600, 800);
    g.translate(300, 400); g.scale(k, k); g.translate(-300, -400);
    g.fillStyle = '#d8d2c8'; g.beginPath(); g.arc(300, 110, 44, 0, 7); g.fill();
    g.fillRect(220, 170, 160, 300); g.fillRect(230, 470, 55, 300); g.fillRect(315, 470, 55, 300);
    return cv.toDataURL('image/png');
  }, [colour, k] as const);
  return Buffer.from(url.split(',')[1], 'base64');
}
async function addPhoto(page: Page, date: string, colour: string, k = 1, pose = 'Front') {
  const chips = page.getByRole('region', { name: 'One photo' }).getByRole('group', { name: 'Pose', exact: true });
  await chips.getByRole('button', { name: pose }).click();
  await page.getByLabel('Photo date').fill(date);
  await page.getByLabel('From library').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: await png(page, colour, k) });
  await expect(page.getByRole('region', { name: 'Timeline' }).getByRole('img', { name: `${pose}, ${date}` })).toBeVisible();
}
/** The scale an image is drawn at (its inline alignment), 1 with none. */
const scaleOf = (img: Locator) => img.evaluate((e) => Number(/scale\(([\d.]+)\)/.exec((e as HTMLElement).style.transform)?.[1] ?? 1));
/** Its inline alignment as [x %, y %, scale] (WebKit writes `translate(0%)` for no move down). */
const moveOf = (img: Locator) => img.evaluate((e) => {
  const m = /^translate\(([-\d.]+)%(?:, ([-\d.]+)%)?\) scale\(([\d.]+)\)$/.exec((e as HTMLElement).style.transform);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3])] : null;
});
const pill = (d: Locator) => d.locator('.al-scale');
const metas = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('gym-tracker'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const all = await new Promise<{ id: string; align?: { s: number; x: number; y: number } }[]>((ok) => { const q = db.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => ok(q.result); });
  db.close();
  return Object.fromEntries(all.map((m) => [m.id, m.align ?? null]));
});

test.beforeEach(async ({ page }) => {
  await notched(page);
  await page.clock.setFixedTime(new Date('2026-10-30T09:00:00'));
  await page.goto('/');
  await goto(page, 'Photos');
});

test('align: Auto finds the step back, pinch and drag move it, Save keeps it across a reload, Compare and the timeline show it', async ({ page }) => {
  test.setTimeout(60_000);
  await addPhoto(page, '2026-08-01', '#446');
  await addPhoto(page, '2026-10-24', '#664', 0.8); // a step further back: 1.25 lines it up
  await addPhoto(page, '2026-10-24', '#655', 0.8, 'Side');
  const tl = page.getByRole('region', { name: 'Timeline' });

  // The first photo has nothing to line up over: Adjust still opens on it (sized and moved by hand), Auto off.
  const d = page.getByRole('dialog', { name: 'Align Front' });
  await tl.getByRole('button', { name: 'Front, 2026-08-01' }).click();
  await expect(page.getByRole('button', { name: 'Delete photo' })).toBeVisible();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await expect(d.getByText('First photo')).toBeVisible();
  await expect(d.getByRole('button', { name: 'Auto' })).toBeDisabled();
  await d.getByRole('button', { name: 'Done' }).click();
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: '‹ Photos' }).click();

  await tl.getByRole('button', { name: 'Front, 2026-10-24' }).click();
  // Adjust is above the photo, on screen without scrolling.
  await expect(page.getByRole('button', { name: 'Adjust' })).toBeInViewport();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await expect(d.getByRole('heading', { name: /^Front · Oct 24$/ })).toBeVisible();
  await expect(d.getByText('1 of 3')).toBeVisible();
  await expect(d.getByText('Over Aug 1')).toBeVisible();
  await expect(pill(d)).toHaveText('×1.00');
  await expect(d.getByRole('img', { name: 'Front, 2026-08-01, laid over' })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'screenshots/80-align-sheet.png' });

  await d.getByRole('button', { name: 'Auto' }).click();
  await expect(pill(d)).not.toHaveText('×1.00');
  await expect(d.getByRole('button', { name: 'Auto' })).toBeEnabled();
  const found = Number((await pill(d).textContent())!.slice(1));
  expect(Math.abs(found - 1.25)).toBeLessThan(0.06);
  await page.screenshot({ path: 'screenshots/81-align-auto.png' });

  // Pinch from Reset: the fingers 80 px apart to 120 is half as large again, the spot between them staying put.
  await d.getByRole('button', { name: 'Reset' }).click();
  await expect(pill(d)).toHaveText('×1.00');
  const frame = d.locator('.al-frame'), b = (await frame.boundingBox())!, [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
  await frame.evaluate((el, [cx, cy]) => {
    const fire = (type: string, id: number, x: number) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: cy, bubbles: true, isPrimary: id === 1 }));
    fire('pointerdown', 1, cx - 40); fire('pointerdown', 2, cx + 40);
    fire('pointermove', 1, cx - 60); fire('pointermove', 2, cx + 60);
    fire('pointerup', 1, cx - 60); fire('pointerup', 2, cx + 60);
  }, [cx, cy]);
  await expect(pill(d)).toHaveText('×1.50');
  const photo = d.getByRole('img', { name: 'Front, 2026-10-24' });
  expect(await moveOf(photo)).toEqual([0, 0, 1.5]);
  // One finger moves it, a tenth of the frame right; the size stays.
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + b.width / 10, cy, { steps: 4 }); await page.mouse.up();
  // A move renders a moment after it (a continuous event's update): polled.
  await expect.poll(async () => (await moveOf(photo))!.map((v) => Math.round(v))).toEqual([10, 0, 2]);
  expect((await moveOf(photo))![2]).toBe(1.5);
  await expect(pill(d)).toHaveText('×1.50');

  // Auto again, and Save & next: this photo only, kept on its meta, and on to the next in the timeline (that day's side photo,
  // untouched), the sheet still open.
  await d.getByRole('button', { name: 'Auto' }).click();
  await expect.poll(async () => Math.abs(Number((await pill(d).textContent())!.slice(1)) - 1.25)).toBeLessThan(0.06);
  await d.getByRole('button', { name: 'Save & next' }).click();
  const side = page.getByRole('dialog', { name: 'Align Side' });
  await expect(side.getByRole('heading', { name: /^Side · Oct 24$/ })).toBeVisible();
  await expect(side.getByText('2 of 3')).toBeVisible();
  await expect(pill(side)).toHaveText('×1.00');
  expect(Math.abs((await metas(page))['2026-10-24:front:relaxed']!.s - 1.25)).toBeLessThan(0.06);
  // Back with ‹: the front photo opens as it was saved. Done with nothing changed writes nothing more.
  await side.getByRole('button', { name: 'Previous photo' }).click();
  await expect(d.getByText('1 of 3')).toBeVisible();
  expect(Math.abs(Number((await pill(d).textContent())!.slice(1)) - 1.25)).toBeLessThan(0.06);
  await expect(d.getByRole('button', { name: 'Previous photo' })).toBeDisabled();
  await d.getByRole('button', { name: 'Done' }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Aligned 1 photo.');
  const full = page.locator('.photo-frame').getByRole('img', { name: 'Front, 2026-10-24' });
  expect(Math.abs(await scaleOf(full) - 1.25)).toBeLessThan(0.06);
  await page.screenshot({ path: 'screenshots/85-align-full.png' });
  let saved = await metas(page);
  expect(saved['2026-10-24:side:relaxed']).toBeNull();
  expect(saved['2026-08-01:front:relaxed']).toBeNull();
  expect(Math.abs(saved['2026-10-24:front:relaxed']!.s - 1.25)).toBeLessThan(0.06);

  // After a reload: Compare and the timeline draw it aligned; the first photo as taken.
  await page.reload();
  await goto(page, 'Photos');
  const cmp = page.getByRole('region', { name: 'Compare' });
  expect(Math.abs(await scaleOf(cmp.getByRole('img', { name: 'Front, 2026-10-24' })) - 1.25)).toBeLessThan(0.06);
  expect(await moveOf(cmp.getByRole('img', { name: 'Front, 2026-08-01' }))).toEqual([0, 0, 1]);
  expect(Math.abs(await scaleOf(tl.getByRole('img', { name: 'Front, 2026-10-24' })) - 1.25)).toBeLessThan(0.06);
  await cmp.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'screenshots/82-align-compare.png' });

  // Apply to set: every photo of that day and framing, the side one with it; the sheet stays open.
  await tl.getByRole('button', { name: 'Front, 2026-10-24' }).click();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await expect(pill(d)).not.toHaveText('×1.00'); // opens on its own alignment
  await d.getByRole('button', { name: 'Apply to set' }).click();
  await expect(d.getByRole('status')).toHaveText('Applied to 2 photos from Oct 24.');
  saved = await metas(page);
  expect(saved['2026-10-24:side:relaxed']).toEqual(saved['2026-10-24:front:relaxed']);
  // Undo puts back what was saved after a Reset; Done then writes nothing.
  await d.getByRole('button', { name: 'Reset' }).click();
  await expect(pill(d)).toHaveText('×1.00');
  await d.getByRole('button', { name: 'Undo' }).click();
  await expect(pill(d)).not.toHaveText('×1.00');
  await expect(d.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await d.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('status')).toHaveText('Aligned 2 photos.');
  expect((await metas(page))['2026-10-24:front:relaxed']).toEqual(saved['2026-10-24:front:relaxed']);
});

test('the chin line: dragged by its grip it moves the crop and not the divider, Save as image cuts there, and it’s kept', async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const files: File[] = [];
    Object.assign(window, { sharedFiles: files });
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: async (x: { files: File[] }) => { files.push(...x.files); } });
  });
  await page.reload();
  await goto(page, 'Photos');
  await addPhoto(page, '2026-08-01', '#446');
  await addPhoto(page, '2026-10-24', '#664');
  const cmp = page.getByRole('region', { name: 'Compare' });
  await expect(cmp.locator('.wipe-chin')).toHaveCount(0); // only while cropping
  await cmp.getByLabel('Crop below the chin').check();
  const grip = cmp.locator('.wipe-chin-grip'), crop = cmp.locator('.wipe-crop'), after = cmp.locator('.wipe-after');
  await expect(grip).toBeVisible();
  expect(await crop.evaluate((e) => (e as HTMLElement).style.height)).toBe('20%'); // the old fixed line, till dragged
  await cmp.scrollIntoViewIfNeeded();

  // Down a tenth of the frame: the crop follows, the divider stays at the middle.
  const w = (await cmp.locator('.wipe').boundingBox())!, g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 - 60, g.y + g.height / 2 + w.height / 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => crop.evaluate((e) => parseFloat((e as HTMLElement).style.height))).toBeGreaterThan(29);
  const chin = await crop.evaluate((e) => parseFloat((e as HTMLElement).style.height) / 100);
  expect(chin).toBeLessThan(0.31);
  await expect(after).toHaveAttribute('style', /inset\(0px 0px 0px 50%\)|inset\(0 0 0 50%\)/);
  await page.screenshot({ path: 'screenshots/83-chin-line.png' });

  // Save as image: each photo cut at the line, 720 wide, (960 × (1 − chin)) tall, the dates under (172).
  await page.waitForTimeout(500);
  await cmp.getByRole('button', { name: 'Save as image' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { sharedFiles: File[] }).sharedFiles.length)).toBe(1);
  const size = await page.evaluate(async () => { const b = await createImageBitmap((window as unknown as { sharedFiles: File[] }).sharedFiles[0]); return [b.width, b.height]; });
  expect(size).toEqual([1448, Math.round(960 * (1 - chin)) + 172]);

  // Kept for this shot and framing, on this phone.
  await page.reload();
  await goto(page, 'Photos');
  expect(await page.getByRole('region', { name: 'Compare' }).locator('.wipe-crop').evaluate((e) => parseFloat((e as HTMLElement).style.height) / 100)).toBeCloseTo(chin, 3);
});

test('adjust from the top of Photos steps through every photo without leaving; back from a photo keeps the list where it was', async ({ page }) => {
  test.setTimeout(60_000);
  await addPhoto(page, '2026-08-01', '#446');
  await addPhoto(page, '2026-09-12', '#545');
  await addPhoto(page, '2026-10-24', '#664', 0.8);
  const d = page.locator('[role=dialog].al');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Adjust photos' }).click();
  // The timeline's newest first.
  await expect(d.getByRole('heading', { name: /^Front · Oct 24$/ })).toBeVisible();
  await expect(d.getByText('1 of 3')).toBeVisible();
  // Move the newest a tenth right, Save & next to Sep 12, Save & next (unchanged) to Aug 1, the last: Save closes.
  const frame = d.locator('.al-frame'), b = (await frame.boundingBox())!, [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + b.width / 10, cy, { steps: 4 }); await page.mouse.up();
  await d.getByRole('button', { name: 'Save & next' }).click();
  await expect(d.getByRole('heading', { name: /^Front · Sep 12$/ })).toBeVisible();
  await d.getByRole('button', { name: 'Save & next' }).click();
  await expect(d.getByRole('heading', { name: /^Front · Aug 1$/ })).toBeVisible();
  await expect(d.getByText('First photo')).toBeVisible();
  await expect(d.getByRole('button', { name: 'Next photo' })).toBeDisabled();
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Aligned' })).toHaveText('Aligned 1 photo.');
  const saved = await metas(page);
  expect(Math.round(saved['2026-10-24:front:relaxed']!.x * 100)).toBe(10);
  expect(saved['2026-09-12:front:relaxed']).toBeNull();
  expect(saved['2026-08-01:front:relaxed']).toBeNull();

  // Down to the timeline, into a photo and back: the list is where it was, not at the top.
  const tl = page.getByRole('region', { name: 'Timeline' });
  await tl.getByRole('button', { name: 'Front, 2026-08-01' }).scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(200);
  await tl.getByRole('button', { name: 'Front, 2026-08-01' }).click();
  await expect(page.getByRole('button', { name: 'Adjust' })).toBeInViewport();
  await page.getByRole('button', { name: '‹ Photos' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
});

test('compare: the dates picked once stay picked across poses; a pose without one shows its nearest, and back again it is exact', async ({ page }) => {
  test.setTimeout(60_000);
  for (const d of ['2026-08-01', '2026-09-12', '2026-10-24']) await addPhoto(page, d, '#446');
  for (const d of ['2026-08-01', '2026-09-14', '2026-10-24']) await addPhoto(page, d, '#545', 1, 'Side');
  const cmp = page.getByRole('region', { name: 'Compare' });
  const [before, after] = [cmp.getByRole('combobox', { name: 'Before' }), cmp.getByRole('combobox', { name: 'After' })];
  await expect(before).toHaveValue('2026-08-01');
  await before.selectOption('2026-09-12');
  await cmp.getByRole('group', { name: 'Compare pose' }).getByRole('button', { name: 'Side' }).click();
  await expect(before).toHaveValue('2026-09-14'); // Side has no Sep 12: its nearest
  await expect(after).toHaveValue('2026-10-24');
  await cmp.getByRole('group', { name: 'Compare pose' }).getByRole('button', { name: 'Front' }).click();
  await expect(before).toHaveValue('2026-09-12');
  await expect(after).toHaveValue('2026-10-24');
});
