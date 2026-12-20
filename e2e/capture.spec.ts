import { expect, test, type Page } from '@playwright/test';
import { goto } from './nav';
import { notched } from './layout';

// Guided capture (ui/PhotoCapture): record, step through the poses, pick a frame per pose, review, save stills only. There's no
// camera here, so getUserMedia gives a drawn one: each moment a figure on a different colour, the seconds written on it, so
// frames picked at different times differ. Chromium records that canvas stream with its own MediaRecorder and plays it back;
// WebKit on this machine has no MediaStream, MediaRecorder or video decoding at all, so there a stand-in recorder hands back a
// "video" whose frames the stand-in <video> draws from the same picture. Synthetic only; no photo or video file is used.
// The sounds (ui/captureSound) go to a stand-in AudioContext in both browsers, so nothing is played: it writes down each tone's
// pitch and each burst of noise it's asked to start.

async function fakeCamera(page: Page) {
  await page.addInitScript(() => {
    const W = 720, H = 1280;
    const w = window as unknown as { cam: { starts: number; stops: number; deny: boolean; dim?: boolean }; audio: { made: number; started: string[] } };
    w.cam = { starts: 0, stops: 0, deny: false };
    w.audio = { made: 0, started: [] };
    class Param { value = 0; setValueAtTime() { return this; } exponentialRampToValueAtTime() { return this; } }
    const node = <T extends object>(x: T) => Object.assign({ connect: (n: unknown) => n }, x);
    class Audio {
      state = 'suspended'; currentTime = 0; sampleRate = 8000; destination = node({});
      constructor() { w.audio.made++; }
      resume() { this.state = 'running'; return Promise.resolve(); }
      suspend() { this.state = 'suspended'; return Promise.resolve(); }
      createOscillator() { const o = node({ type: '', frequency: new Param(), start: () => w.audio.started.push(`tone ${o.frequency.value}`), stop() {} }); return o; }
      createGain() { return node({ gain: new Param() }); }
      createBiquadFilter() { return node({ type: '', frequency: new Param(), Q: new Param() }); }
      createBuffer(_c: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
      createBufferSource() { return node({ buffer: null, start: () => w.audio.started.push('noise') }); }
    }
    Object.assign(window, { AudioContext: Audio });
    const paint = (g: CanvasRenderingContext2D, t: number) => {
      g.fillStyle = `hsl(${Math.round(t * 60) % 360} 45% 35%)`; g.fillRect(0, 0, W, H);
      if (w.cam.dim) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); return; } // the light gone: a dark room
      g.fillStyle = '#d8d2c8'; // a figure about where the outline is: head near the top of the 3:4 middle, feet near its foot
      g.beginPath(); g.arc(W / 2, 330, 52, 0, 7); g.fill();
      g.fillRect(W / 2 - 95, 400, 190, 380); g.fillRect(W / 2 - 80, 780, 60, 330); g.fillRect(W / 2 + 20, 780, 60, 330);
      g.fillStyle = '#fff'; g.font = 'bold 72px sans-serif'; g.fillText(`${t.toFixed(1)} s`, 40, 260);
    };
    const frame = (t: number) => { const c = document.createElement('canvas'); c.width = W; c.height = H; paint(c.getContext('2d')!, t); return c; };
    const real = 'captureStream' in HTMLCanvasElement.prototype && typeof MediaRecorder !== 'undefined';
    const getUserMedia = async () => {
      w.cam.starts++;
      if (w.cam.deny) throw new DOMException('Permission denied', 'NotAllowedError');
      if (real) {
        const c = frame(0), g = c.getContext('2d')!, t0 = performance.now();
        const s = c.captureStream(30);
        const track = s.getVideoTracks()[0], stop = track.stop.bind(track);
        let on = true;
        const tick = () => { if (!on) return; paint(g, (performance.now() - t0) / 1000); requestAnimationFrame(tick); };
        tick();
        track.stop = () => { on = false; w.cam.stops++; stop(); };
        return s;
      }
      const track = Object.assign(new EventTarget(), { kind: 'video', readyState: 'live', stop() { this.readyState = 'ended'; w.cam.stops++; } });
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    if (real) return;

    // WebKit: a recorder whose "video" is as many bytes as it ran milliseconds (read back by size: notched's route turns away a
    // fetch of a blob: URL), and <video> elements that show and draw the frame at their time.
    const lengths = new Map<string, number>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: Blob | MediaSource) => { const u = createObjectURL(b); if (b instanceof Blob && b.type === 'video/mp4') lengths.set(u, b.size / 1000); return u; };
    class Recorder {
      static isTypeSupported = (t: string) => t === 'video/mp4';
      state = 'inactive'; mimeType = 'video/mp4'; t0 = 0;
      ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
      start() { this.state = 'recording'; this.t0 = performance.now(); }
      stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        const data = new Blob([new Uint8Array(Math.round(performance.now() - this.t0))], { type: 'video/mp4' });
        setTimeout(() => { this.ondataavailable?.({ data }); this.onstop?.(); });
      }
    }
    Object.assign(window, { MediaRecorder: Recorder });
    const at = new WeakMap<HTMLMediaElement, { t: number; length: number; seeking: boolean }>();
    const show = (el: HTMLMediaElement) => { (el as HTMLVideoElement).poster = frame(at.get(el)!.t).toDataURL('image/jpeg', 0.8); };
    const media = HTMLMediaElement.prototype, video = HTMLVideoElement.prototype;
    const swap = (proto: object, name: string, get: (s: { t: number; length: number; seeking: boolean }) => unknown, set?: (el: HTMLMediaElement, v: unknown) => void) => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      Object.defineProperty(proto, name, {
        configurable: true,
        get(this: HTMLMediaElement) { const s = at.get(this); return s ? get(s) : d?.get?.call(this); },
        set(this: HTMLMediaElement, v: unknown) { if (at.has(this) && set) set(this, v); else d?.set?.call(this, v); },
      });
    };
    Object.defineProperty(media, 'srcObject', { configurable: true, get: () => null, set(this: HTMLMediaElement, v: unknown) {
      if (!v) return;
      at.set(this, { t: 0, length: Infinity, seeking: false }); show(this);
    } });
    const src = Object.getOwnPropertyDescriptor(media, 'src')!;
    Object.defineProperty(media, 'src', { configurable: true, get(this: HTMLMediaElement) { return src.get!.call(this); }, set(this: HTMLMediaElement, v: string) {
      const length = lengths.get(v);
      if (length == null) return src.set!.call(this, v);
      at.set(this, { t: 0, length, seeking: false }); show(this);
      setTimeout(() => this.dispatchEvent(new Event('loadedmetadata')));
    } });
    swap(media, 'duration', (s) => s.length);
    swap(media, 'seeking', (s) => s.seeking);
    swap(media, 'readyState', () => 4);
    swap(video, 'videoWidth', () => W);
    swap(video, 'videoHeight', () => H);
    swap(media, 'currentTime', (s) => s.t, (el, v) => {
      const s = at.get(el)!;
      s.t = Math.min(Number(v), s.length); s.seeking = true;
      setTimeout(() => { s.seeking = false; show(el); el.dispatchEvent(new Event('seeked')); }, 20);
    });
    const play = media.play;
    media.play = function (this: HTMLMediaElement) { return at.has(this) ? Promise.resolve() : play.call(this); };
    const drawImage = CanvasRenderingContext2D.prototype.drawImage as (...a: unknown[]) => void;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, el: CanvasImageSource, ...a: number[]) {
      const s = el instanceof HTMLVideoElement && at.get(el);
      return drawImage.call(this, s ? frame(s.t) : el, ...a);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;
  });
}

const dialog = (page: Page) => page.getByRole('dialog');
const shoot = (page: Page, name: string) => page.screenshot({ path: `screenshots/${name}.png` });
const useFrame = (page: Page) => dialog(page).getByRole('button', { name: 'Use this frame' });
/** What the stand-in AudioContext was asked to play: ticks (1760 Hz), shutters (two bursts of noise each), chimes (784 then 1175). */
const sounds = (page: Page) => page.evaluate(() => {
  const a = (window as unknown as { audio: { made: number; started: string[] } }).audio, n = (x: string) => a.started.filter((s) => s === x).length;
  return { made: a.made, ticks: n('tone 1760'), shutters: n('noise') / 2, chimes: n('tone 784'), rising: n('tone 1175') };
});

test.beforeEach(async ({ page }) => {
  await notched(page);
  await fakeCamera(page);
  await page.goto('/');
  await goto(page, 'Photos');
});

test('records the poses in one video, picks a frame for each, and saves only the stills', async ({ page }) => {
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  await expect(d.getByText('Front', { exact: true })).toBeVisible();
  // Manual: each pose comes up on a tap of Next pose (Auto, the default, is below).
  await expect(d.getByRole('group', { name: 'Next pose' }).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  await d.getByRole('button', { name: 'Manual' }).click();
  await expect(d.getByRole('group', { name: 'Seconds a pose' })).toHaveCount(0);
  await shoot(page, '30-capture-live');

  await d.getByRole('button', { name: 'Record' }).click();
  await expect(d.locator('.cap-flash')).toHaveCount(0); // no flash for the first pose: it's no change
  for (let k = 1; k < 6; k++) {
    await page.waitForTimeout(400); // the time each pose is held: the recording has to run for there to be frames apart
    await d.getByRole('button', { name: 'Next pose' }).click();
    if (k === 1) await expect(d.locator('.cap-flash')).toHaveCount(1);
  }
  await expect(d.getByText('6 of 6')).toBeVisible();
  await expect(d.getByText('Back to the camera, double biceps')).toBeVisible();
  await shoot(page, '31-capture-recording');
  await page.waitForTimeout(400);
  await d.getByRole('button', { name: 'Done' }).click();
  // Manual: a shutter on each Next pose, the chime on Done, no ticks; one AudioContext, made in the Record tap.
  expect(await sounds(page)).toEqual({ made: 1, ticks: 0, shutters: 5, chimes: 1, rising: 1 });

  // A scrubber per pose, each starting in the middle of that pose's time: later poses, later frames.
  const starts: number[] = [];
  for (let k = 1; k <= 6; k++) {
    await expect(d.getByRole('heading', { name: `Pick ${k} of 6` })).toBeVisible();
    await expect(useFrame(page)).toBeEnabled();
    starts.push(Number(await d.getByRole('slider', { name: 'Frame' }).inputValue()));
    if (k === 1) await shoot(page, '32-capture-pick');
    await useFrame(page).click();
  }
  for (let k = 1; k < 6; k++) expect(starts[k]).toBeGreaterThan(starts[k - 1] + 0.2);

  await expect(d.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(d.locator('.cap-tile img')).toHaveCount(6);
  await shoot(page, '33-capture-review');

  // Pick another frame for one: the scrubber starts where it was kept, and the start of the video is a different picture.
  await d.getByRole('button', { name: 'Front flexed', exact: true }).click();
  await d.getByRole('button', { name: 'Pick another frame' }).click();
  await expect(useFrame(page)).toBeEnabled();
  expect(Number(await d.getByRole('slider', { name: 'Frame' }).inputValue())).toBeCloseTo(starts[1], 1);
  await d.getByRole('slider', { name: 'Frame' }).fill('0');
  await expect(d.getByText('0:00.0')).toBeVisible();
  await expect(useFrame(page)).toBeEnabled();
  await useFrame(page).click();
  await expect(d.getByRole('heading', { name: 'Review' })).toBeVisible();

  await d.getByRole('button', { name: 'Save 6 photos' }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByText(/^Saved 6 photos for today\./)).toBeVisible();
  const today = await page.evaluate(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; });
  const tl = page.getByRole('region', { name: 'Timeline' });
  for (const name of ['Front', 'Front flexed', 'Side', 'Side flexed', 'Back', 'Back flexed']) await expect(tl.getByRole('img', { name: `${name}, ${today}` })).toBeVisible();

  // Stored: 6 photos, each a 3:4 JPEG and its thumb, their colours apart (different moments); no video anywhere. Camera off.
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('gym-tracker'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const all = <T,>(store: string) => new Promise<T[]>((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result as T[]); });
    const metas = await all<{ id: string; width: number; height: number }>('photos');
    const blobs = await all<{ type: string; data: ArrayBuffer }>('photoBlobs');
    const colour = async (id: string) => {
      const keys = await new Promise<IDBValidKey[]>((ok) => { const r = db.transaction('photoBlobs').objectStore('photoBlobs').getAllKeys(); r.onsuccess = () => ok(r.result); });
      const i = keys.indexOf(`${id}:thumb`);
      const img = await createImageBitmap(new Blob([blobs[i].data], { type: blobs[i].type }));
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      return Array.from(g.getImageData(4, img.height - 4, 1, 1).data.slice(0, 3)).join(',');
    };
    return { ids: metas.map((m) => m.id).sort(), aspect: metas.map((m) => m.width / m.height), types: [...new Set(blobs.map((b) => b.type))], count: blobs.length,
      colours: await Promise.all(metas.map((m) => colour(m.id))) };
  });
  expect(stored.ids).toEqual(['back:flexed', 'back:relaxed', 'front:flexed', 'front:relaxed', 'side:flexed', 'side:relaxed'].map((x) => `${today}:${x}`));
  for (const a of stored.aspect) expect(a).toBeCloseTo(3 / 4, 2);
  expect(stored.types).toEqual(['image/jpeg']);
  expect(stored.count).toBe(12);
  expect(new Set(stored.colours).size).toBe(6);
  const cam = await page.evaluate(() => (window as unknown as { cam: { starts: number; stops: number } }).cam);
  expect(cam.stops).toBeGreaterThanOrEqual(cam.starts);
});

test('the app leaving the screen mid-recording keeps what was recorded; the missing poses are retaken from the review', async ({ page }) => {
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await d.getByRole('button', { name: 'Record' }).click();
  for (let k = 1; k < 3; k++) { await page.waitForTimeout(300); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as { visibilityState?: unknown }).visibilityState;
  });
  await expect(d.getByRole('heading', { name: 'Pick 1 of 3' })).toBeVisible();
  await expect(d.getByRole('status')).toContainText('The camera stopped when the app left the screen');
  for (let k = 1; k <= 3; k++) { await expect(useFrame(page)).toBeEnabled(); await useFrame(page).click(); }
  await expect(d.locator('.cap-tile img')).toHaveCount(3);
  await d.getByRole('button', { name: 'Side flexed, missing' }).click();
  await d.getByRole('button', { name: 'Retake' }).click();
  // The routine goes on from there: the three missing, Side flexed first.
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  await expect(d.getByText('1 of 3')).toBeVisible();
  await expect(d.getByText('Side on, side chest')).toBeVisible();
  page.once('dialog', (x) => void x.accept());
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d).toHaveCount(0);
  const cam = await page.evaluate(() => (window as unknown as { cam: { starts: number; stops: number } }).cam);
  expect(cam).toEqual({ starts: 2, stops: 2, deny: false });
});

test('camera turned down: says how to allow it, and Take photo is still there', async ({ page }) => {
  await page.evaluate(() => { (window as unknown as { cam: { deny: boolean } }).cam.deny = true; });
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await expect(d.getByRole('status')).toContainText('Camera access was turned down');
  await shoot(page, '34-capture-denied');
  await d.getByRole('button', { name: 'Use Take photo instead' }).click();
  await expect(d).toHaveCount(0);
  await expect(page.getByLabel('Take photo')).toBeAttached();
});

test('the second session: last time’s photo over the camera in place of the outline, and a warning when the light is darker', async ({ page }) => {
  // A first session: the six recorded, a frame each, saved.
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await expect(d.locator('.cap-outline')).toBeVisible();
  await expect(d.locator('.cap-ghost')).toHaveCount(0);
  await d.getByRole('button', { name: 'Record' }).click();
  for (let k = 1; k < 6; k++) { await page.waitForTimeout(200); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(200);
  await d.getByRole('button', { name: 'Done' }).click();
  for (let k = 1; k <= 6; k++) { await expect(useFrame(page)).toBeEnabled(); await useFrame(page).click(); }
  await d.getByRole('button', { name: 'Save 6 photos' }).click();
  await expect(d).toHaveCount(0);

  // The next: the ghost, mirrored with the front camera's preview, named by its day; no outline. Same light: nothing said.
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  await expect(d.locator('.cap-ghost')).toBeVisible();
  await expect(d.locator('.cap-ghost')).toHaveClass(/mirror/);
  await expect(d.locator('.cap-outline')).toHaveCount(0);
  await expect(d.getByText(/^Last time · /)).toBeVisible();
  expect(await d.locator('.cap-ghost').evaluate((e) => getComputedStyle(e).opacity)).toBe('0.3');
  await page.waitForTimeout(1200); // the check has had time to read the camera
  await expect(d.getByText(/than last time/)).toHaveCount(0);
  // The room goes dark: said over the frame, and gone again once the light is back.
  await page.evaluate(() => { (window as unknown as { cam: { dim: boolean } }).cam.dim = true; });
  await expect(d.getByRole('status').filter({ hasText: 'Darker than last time' })).toBeVisible();
  await shoot(page, '35-capture-ghost-darker');
  await page.evaluate(() => { (window as unknown as { cam: { dim: boolean } }).cam.dim = false; });
  await expect(d.getByText(/than last time/)).toHaveCount(0);
  await shoot(page, '36-capture-ghost');
});

test('the ghost’s strength on its corner button, the ghost over the picker unmirrored, the best match gone to, and the sounds turned off', async ({ page }) => {
  // A first session, Manual: Front held 1.2 s, so its frame is kept from about 0.6 s in; the rest briefly.
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await expect(d.getByRole('button', { name: /^Ghost/ })).toHaveCount(0); // no ghost yet: no button
  await d.getByRole('button', { name: 'Manual' }).click();
  await d.getByRole('button', { name: 'Record' }).click();
  for (let k = 1; k < 6; k++) { await page.waitForTimeout(k === 1 ? 1200 : 300); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(300);
  await d.getByRole('button', { name: 'Done' }).click();
  await expect(useFrame(page)).toBeEnabled();
  const then = Number(await d.getByRole('slider', { name: 'Frame' }).inputValue());
  for (let k = 1; k <= 6; k++) { await expect(useFrame(page)).toBeEnabled(); await useFrame(page).click(); }
  await d.getByRole('button', { name: 'Save 6 photos' }).click();
  await expect(d).toHaveCount(0);

  // The next: 30 % → 60 % → off (no ghost and no outline either) → 30 %, and left at 60 %.
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  const strength = d.getByRole('button', { name: /^Ghost/ });
  await expect(strength).toHaveText('Ghost 30 %');
  const opacity = () => d.locator('.cap-ghost').evaluate((e) => getComputedStyle(e).opacity);
  expect(await opacity()).toBe('0.3');
  await strength.click();
  await expect(strength).toHaveText('Ghost 60 %');
  expect(await opacity()).toBe('0.6');
  await strength.click();
  await expect(strength).toHaveText('Ghost off');
  await expect(d.locator('.cap-ghost')).toHaveCount(0);
  await expect(d.locator('.cap-outline')).toHaveCount(0);
  await expect(d.getByText(/^Last time · /)).toHaveCount(0);
  await strength.click();
  await expect(strength).toHaveText('Ghost 30 %');
  await strength.click();
  await expect(strength).toHaveText('Ghost 60 %');
  const box = (await strength.boundingBox())!, frame = (await d.locator('.cap-frame').boundingBox())!;
  expect(box.x - frame.x).toBeCloseTo(10, 0); // the frame's bottom-left corner
  expect(frame.y + frame.height - (box.y + box.height)).toBeCloseTo(10, 0);
  // Sounds off, in the header across from Cancel.
  const speaker = d.getByRole('button', { name: 'Sounds' });
  await expect(speaker).toHaveAttribute('aria-pressed', 'true');
  await speaker.click();
  await expect(speaker).toHaveAttribute('aria-pressed', 'false');
  await d.getByRole('button', { name: 'Manual' }).click();
  await shoot(page, '40-capture-ghost-live');
  await page.evaluate(() => { (window as unknown as { audio: { started: string[] } }).audio.started = []; }); // the first session's

  // Front held 3 s: its picker's start (the middle, about 1.5 s) is well after the frame most like last time's.
  await d.getByRole('button', { name: 'Record' }).click();
  await expect(strength).toHaveText('Ghost 60 %'); // there while recording too
  await page.waitForTimeout(3000);
  await d.getByRole('button', { name: 'Next pose' }).click();
  await expect(d.locator('.cap-flash')).toHaveCount(1); // the flash without the sound
  await shoot(page, '41-capture-ghost-recording');
  for (let k = 2; k < 6; k++) { await page.waitForTimeout(200); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(200);
  await d.getByRole('button', { name: 'Done' }).click();
  expect(await sounds(page)).toMatchObject({ ticks: 0, shutters: 0, chimes: 0 });

  // The picker: the same ghost at the same strength, not mirrored (the recording isn't), its button there too.
  await expect(d.getByRole('heading', { name: 'Pick 1 of 6' })).toBeVisible();
  await expect(d.locator('.cap-ghost')).toBeVisible();
  await expect(d.locator('.cap-ghost')).not.toHaveClass(/mirror/);
  expect(await opacity()).toBe('0.6');
  await expect(strength).toHaveText('Ghost 60 %');
  // Best match: said in green under the slider, marked over it, and the slider gone there, as he hadn't moved it.
  const said = d.getByText(/best match \d:\d\d\.\d/);
  await expect(said).toBeVisible({ timeout: 10_000 });
  await expect(d.locator('.cap-best-dot')).toBeVisible();
  await expect(useFrame(page)).toBeEnabled();
  const [, mins, secs] = (await said.textContent())!.match(/best match (\d):(\d\d\.\d)/)!;
  const best = Number(mins) * 60 + Number(secs);
  const at = Number(await d.getByRole('slider', { name: 'Frame' }).inputValue());
  expect(Math.abs(at - best)).toBeLessThan(0.06);
  // WebKit's stand-in video draws the frame of each moment exactly, so last time's frame is found where it was: neither the
  // recording's first frame nor the 1.5 s the picker would have started at. (Chromium's real camera runs from before Record, so
  // its moments don't line up.)
  if (test.info().project.name === 'webkit') {
    expect(then).toBeGreaterThan(0.45);
    expect(Math.abs(best - then)).toBeLessThan(0.25);
  }
  await shoot(page, '42-capture-ghost-pick');
  await strength.click();
  await expect(d.locator('.cap-ghost')).toHaveCount(0); // off here too

  // Both choices kept on the phone. (Nothing kept yet, so Cancel asks nothing.)
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  await expect(d.getByRole('button', { name: 'Ghost off' })).toBeVisible();
  await expect(d.getByRole('button', { name: 'Sounds' })).toHaveAttribute('aria-pressed', 'false');
});

test('Auto: each pose comes up by itself after the seconds picked, a ring counting down; each picker starts as the pose settled', async ({ page }) => {
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  const secs = d.getByRole('group', { name: 'Seconds a pose' });
  await expect(secs.getByRole('button', { name: '4 s' })).toHaveAttribute('aria-pressed', 'true');
  await secs.getByRole('button', { name: '2 s' }).click();
  await shoot(page, '37-capture-auto');
  await d.getByRole('button', { name: 'Record' }).click();
  await expect(d.getByRole('timer', { name: /^Next pose in [12] seconds$/ })).toBeVisible();
  await shoot(page, '38-capture-auto-count');
  await expect(d.getByText('2 of 6')).toBeVisible({ timeout: 4000 }); // no tap
  // Next still goes early.
  await d.getByRole('button', { name: 'Next pose' }).click();
  await expect(d.getByText('3 of 6')).toBeVisible();
  // The rest by itself; after the last, the recording stops and the picking starts.
  await expect(d.getByRole('heading', { name: 'Pick 1 of 6' })).toBeVisible({ timeout: 15000 });
  const starts: number[] = [];
  for (let k = 1; k <= 6; k++) {
    await expect(d.getByRole('heading', { name: `Pick ${k} of 6` })).toBeVisible();
    await expect(useFrame(page)).toBeEnabled();
    starts.push(Number(await d.getByRole('slider', { name: 'Frame' }).inputValue()));
    await useFrame(page).click();
  }
  // Near each pose's end (0.4 s before it), not its middle: pose 1 ran about 2 s.
  expect(starts[0]).toBeGreaterThan(1.3);
  expect(starts[0]).toBeLessThan(2.1);
  for (let k = 1; k < 6; k++) expect(starts[k]).toBeGreaterThan(starts[k - 1]);
  expect(starts[2] - starts[1]).toBeGreaterThan(1.3); // pose 3 ran its full 2 s
  // 2 s a pose: a tick at 1 s left only (none at 2: that's the pose coming up), for every pose but the one Next cut short;
  // a shutter at each of the 5 changes, the chime after the last.
  const heard = await sounds(page);
  expect(heard.ticks).toBeGreaterThanOrEqual(5);
  expect(heard.ticks).toBeLessThanOrEqual(6);
  expect(heard).toMatchObject({ made: 1, shutters: 5, chimes: 1, rising: 1 });
  // The choice is kept for next time.
  page.once('dialog', (x) => void x.accept());
  await d.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  await expect(d.getByRole('group', { name: 'Seconds a pose' }).getByRole('button', { name: '2 s' })).toHaveAttribute('aria-pressed', 'true');
});

test('Upper body: a 53:45 frame with the outline cut head to waist, stills of that shape saved under their own ids, and the choice kept', async ({ page }) => {
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  const framing = d.getByRole('group', { name: 'Framing' });
  await expect(framing.getByRole('button', { name: 'Full body' })).toHaveAttribute('aria-pressed', 'true');
  await expect(d.locator('.cap-outline')).toHaveAttribute('viewBox', '0 0 75 100');
  await framing.getByRole('button', { name: 'Upper body' }).click();
  await expect(d.locator('.cap-outline')).toHaveAttribute('viewBox', '11 4 53 45');
  const box = (await d.locator('.cap-frame').boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(53 / 45, 2);
  expect(box.width).toBeGreaterThan(360); // the whole width of the 13 mini
  await expect(d.getByRole('button', { name: 'Record' })).toBeEnabled();
  await d.getByRole('button', { name: 'Manual' }).click();
  await shoot(page, '39-capture-upper');

  // Fixed once recording: the title is back, and stays through picking and the review.
  await d.getByRole('button', { name: 'Record' }).click();
  await expect(framing).toHaveCount(0);
  for (let k = 1; k < 6; k++) { await page.waitForTimeout(200); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(200);
  await d.getByRole('button', { name: 'Done' }).click();
  for (let k = 1; k <= 6; k++) { await expect(useFrame(page)).toBeEnabled(); await useFrame(page).click(); }
  await expect(d.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(d.locator('.cap-tile img')).toHaveCount(6);
  const tile = (await d.locator('.cap-tile img').first().boundingBox())!;
  expect(tile.width / tile.height).toBeCloseTo(53 / 45, 1);
  await shoot(page, '39b-capture-upper-review');
  await d.getByRole('button', { name: 'Save 6 photos' }).click();
  await expect(d).toHaveCount(0);

  const today = await page.evaluate(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; });
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('gym-tracker'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const metas = await new Promise<{ id: string; framing?: string; width: number; height: number }[]>((ok) => { const r = db.transaction('photos').objectStore('photos').getAll(); r.onsuccess = () => ok(r.result); });
    return metas.map((m) => ({ id: m.id, framing: m.framing, aspect: m.width / m.height }));
  });
  expect(stored.map((m) => m.id).sort()).toEqual(['back:flexed', 'back:relaxed', 'front:flexed', 'front:relaxed', 'side:flexed', 'side:relaxed'].map((x) => `${today}:${x}:upper`));
  for (const m of stored) { expect(m.framing).toBe('upper'); expect(m.aspect).toBeCloseTo(53 / 45, 2); }
  await expect(page.getByRole('region', { name: 'Timeline' }).getByRole('img', { name: `Front flexed, upper body, ${today}` })).toBeVisible();

  // Next time: Upper body still, with its ghosts; Full body has no photos yet, so its outline.
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  await expect(framing.getByRole('button', { name: 'Upper body' })).toHaveAttribute('aria-pressed', 'true');
  await expect(d.locator('.cap-ghost')).toBeVisible();
  await framing.getByRole('button', { name: 'Full body' }).click();
  await expect(d.locator('.cap-ghost')).toHaveCount(0);
  await expect(d.locator('.cap-outline')).toHaveAttribute('viewBox', '0 0 75 100');
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d).toHaveCount(0);
});

test('saved from further back than last time: Photos says so, Align opens on Auto’s fit, Apply to set lines up the day', async ({ page }) => {
  // Last time's front photo, put straight in (a capture only saves today's): the camera's figure as a 3:4 still, 1.3 times as
  // large about the middle, as from a step nearer. Aligned itself (a nudge right), which today's is laid over.
  await page.evaluate(async () => {
    const jpeg = async (w: number) => {
      const cv = document.createElement('canvas'); cv.width = w; cv.height = (w * 4) / 3;
      const g = cv.getContext('2d')!, k = w / 720;
      g.fillStyle = 'hsl(200 45% 35%)'; g.fillRect(0, 0, cv.width, cv.height);
      g.scale(k, k); g.translate(360, 480); g.scale(1.3, 1.3); g.translate(-360, -480);
      g.fillStyle = '#d8d2c8'; g.beginPath(); g.arc(360, 170, 52, 0, 7); g.fill();
      g.fillRect(265, 240, 190, 380); g.fillRect(280, 620, 60, 330); g.fillRect(380, 620, 60, 330);
      const b = await new Promise<Blob>((ok) => cv.toBlob((x) => ok(x!), 'image/jpeg', 0.9));
      return { type: 'image/jpeg', data: await b.arrayBuffer() };
    };
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('gym-tracker'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const id = '2020-01-01:front:relaxed', [full, thumb] = [await jpeg(720), await jpeg(240)];
    const tx = db.transaction(['photos', 'photoBlobs'], 'readwrite');
    tx.objectStore('photos').put({ id, date: '2020-01-01', pose: 'front', variant: 'relaxed', framing: 'full', width: 720, height: 960, addedAt: '2020-01-01T08:00:00.000Z', align: { s: 1, x: 0.05, y: 0 } });
    tx.objectStore('photoBlobs').put(full, `${id}:full`); tx.objectStore('photoBlobs').put(thumb, `${id}:thumb`);
    await new Promise((ok) => { tx.oncomplete = ok; });
    db.close();
  });
  await page.reload();
  await goto(page, 'Photos');
  await page.getByRole('button', { name: 'Record the 6 poses' }).click();
  const d = dialog(page);
  await d.getByRole('button', { name: 'Manual' }).click();
  await d.getByRole('button', { name: 'Record' }).click();
  for (let k = 1; k < 6; k++) { await page.waitForTimeout(200); await d.getByRole('button', { name: 'Next pose' }).click(); }
  await page.waitForTimeout(200);
  await d.getByRole('button', { name: 'Done' }).click();
  for (let k = 1; k <= 6; k++) { await expect(useFrame(page)).toBeEnabled(); await useFrame(page).click(); }
  await d.getByRole('button', { name: 'Save 6 photos' }).click();
  await expect(d).toHaveCount(0);

  const line = page.getByRole('group', { name: 'Align today’s photos' });
  await expect(line).toContainText('Today’s photos look further away than last time.');
  await shoot(page, '84-align-after-capture');
  await line.getByRole('button', { name: 'Align them' }).click();
  const a = page.getByRole('dialog', { name: 'Align Front' });
  // Auto's fit laid on already: 1.3 times, and moved right with the reference's own nudge (5 % of the frame).
  const s = Number((await a.locator('.al-scale').textContent())!.slice(1));
  expect(Math.abs(s - 1.3)).toBeLessThan(0.06);
  const x = await a.getByRole('img', { name: /^Front, \d{4}-\d\d-\d\d$/ }).evaluate((e) => parseFloat(/translate\(([-\d.]+)%/.exec((e as HTMLElement).style.transform)![1]));
  expect(Math.abs(x - 5)).toBeLessThan(2);
  await expect(a.getByText('Over Jan 1')).toBeVisible();
  await a.getByRole('button', { name: 'Apply to set' }).click();
  await expect(a.getByRole('status')).toHaveText(/^Applied to 6 photos from /); // the sheet stays open for each one's tweak
  await a.getByRole('button', { name: 'Done' }).click();
  await expect(a).toHaveCount(0);
  await expect(page.getByText('Aligned 6 photos.')).toBeVisible();
  await expect(line).toHaveCount(0); // aligned: nothing left to say
  const aligns = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('gym-tracker'); r.onsuccess = () => ok(r.result); });
    const all = await new Promise<{ date: string; align?: { s: number } }[]>((ok) => { const q = db.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => ok(q.result); });
    db.close();
    return all.filter((m) => m.date !== '2020-01-01').map((m) => m.align?.s);
  });
  expect(aligns).toHaveLength(6);
  expect(new Set(aligns)).toEqual(new Set([s]));
});
