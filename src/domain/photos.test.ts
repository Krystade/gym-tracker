import { describe, expect, it } from 'vitest';
import { alignBox, alignCss, alignOf, autoAlign, chinAt, clampAlign, NO_ALIGN, refOf, sameAlign, storedAlign, warp, type Align, apartLine, ASPECT, bestMatch, CHIN, comparePair, pickedPair, coverCrop, dueTick, fitSize, GHOST_DEFAULT, grey, matchScore, matchTimes, nextGhost, framedName, framingOf, framingsIn, lastOf, lightVs, meanLuma, photoDayDue, photoId, relaxedIfOld, seeds, shotDates, shotName, SHOTS, timeline, UPPER_BOX, videoType, weightNear, type Framing, type PhotoMeta, type Pose, type Variant } from './photos';

const m = (date: string, pose: Pose, variant: Variant = 'relaxed', framing?: Framing): PhotoMeta =>
  ({ id: photoId(date, pose, variant, framing), date, pose, variant, ...(framing && { framing }), width: 900, height: 1600, addedAt: `${date}T08:00:00Z` });
const up = (date: string, pose: Pose, variant: Variant = 'relaxed') => m(date, pose, variant, 'upper');

describe('fitSize', () => {
  it('fits the long edge, keeps aspect, never upscales', () => {
    expect(fitSize(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitSize(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(1001, 3, 320)).toEqual({ width: 320, height: 1 });
  });
});

describe('the routine', () => {
  it('walks each pose relaxed then flexed, front to back; relaxed is named as the plain pose', () => {
    expect(SHOTS.map(shotName)).toEqual(['Front', 'Front flexed', 'Side', 'Side flexed', 'Back', 'Back flexed']);
  });
  it('a photo from before variants is relaxed under its new id; one with a variant is left as it is', () => {
    const old = { id: '2026-09-01:side', date: '2026-09-01', pose: 'side' as const, width: 1, height: 1, addedAt: 'x' };
    expect(relaxedIfOld(old)).toEqual({ ...old, id: '2026-09-01:side:relaxed', variant: 'relaxed' });
    const flexed = m('2026-09-01', 'side', 'flexed');
    expect(relaxedIfOld(flexed)).toBe(flexed);
  });
});

describe('upper body', () => {
  it('a full photo keeps the id it had before framings; an upper body one of the same shot and day sits beside it', () => {
    expect(photoId('2026-11-06', 'front', 'flexed')).toBe('2026-11-06:front:flexed');
    expect(photoId('2026-11-06', 'front', 'flexed', 'full')).toBe('2026-11-06:front:flexed');
    expect(photoId('2026-11-06', 'front', 'flexed', 'upper')).toBe('2026-11-06:front:flexed:upper');
    expect(framingOf(m('2026-09-01', 'side'))).toBe('full'); // from before framings: none stored
    expect(framingOf(up('2026-09-01', 'side'))).toBe('upper');
    expect(framedName({ pose: 'side', variant: 'flexed' }, 'upper')).toBe('Side flexed, upper body');
    expect(framedName({ pose: 'side', variant: 'flexed' }, 'full')).toBe('Side flexed');
  });
  it('is head to waist at about 53:45; the chin line is the full frame’s, in that window', () => {
    expect(UPPER_BOX).toEqual([11, 4, 53, 45]);
    expect(ASPECT).toEqual({ full: 3 / 4, upper: 53 / 45 });
    expect(UPPER_BOX[1] + CHIN.upper * UPPER_BOX[3]).toBeCloseTo(CHIN.full * 100, 5);
  });
  it('the ghost, compare and the video take only photos of the framing asked for', () => {
    const ms = [m('2026-10-01', 'front'), up('2026-10-05', 'front'), m('2026-10-15', 'front'), up('2026-10-20', 'front'), up('2026-10-20', 'side')];
    expect(lastOf(ms, { pose: 'front', variant: 'relaxed' }, 'full')?.date).toBe('2026-10-15');
    expect(lastOf(ms, { pose: 'front', variant: 'relaxed' }, 'upper')?.date).toBe('2026-10-20');
    expect(lastOf(ms, { pose: 'side', variant: 'relaxed' }, 'full')).toBeNull();
    expect(comparePair(ms, 'front', 'relaxed', 'full')).toEqual(['2026-10-01', '2026-10-15']);
    expect(comparePair(ms, 'front', 'relaxed', 'upper')).toEqual(['2026-10-05', '2026-10-20']);
  });

  it('the picked dates kept across shots: exact where the shot has them, else its nearest; one date or none picked: first and last', () => {
    const d = ['2026-08-01', '2026-09-12', '2026-10-24', '2026-12-14'];
    expect(pickedPair(d, null)).toEqual(['2026-08-01', '2026-12-14']);
    expect(pickedPair(d, ['2026-09-12', '2026-10-24'])).toEqual(['2026-09-12', '2026-10-24']);
    expect(pickedPair(d, ['2026-09-10', '2026-12-20'])).toEqual(['2026-09-12', '2026-12-14']);
    expect(pickedPair(['2026-08-01', '2026-08-03', '2026-12-14'], ['2026-08-02', '2026-12-14'])).toEqual(['2026-08-01', '2026-12-14']); // a tie: the earlier
    expect(pickedPair(['2026-08-01', '2026-12-14'], ['2026-11-30', '2026-12-10'])).toEqual(['2026-08-01', '2026-12-14']); // both snap to one
    expect(pickedPair(['2026-08-01'], ['2026-08-01', '2026-12-14'])).toBeNull();
  });
  it('offers Full body or Upper body only where there are photos of both', () => {
    expect(framingsIn([])).toEqual([]);
    expect(framingsIn([m('2026-10-01', 'front')])).toEqual(['full']);
    expect(framingsIn([up('2026-10-01', 'front')])).toEqual(['upper']);
    expect(framingsIn([up('2026-10-01', 'front'), m('2026-10-01', 'front')])).toEqual(['full', 'upper']);
  });
});

describe('timeline', () => {
  it('groups by date, newest first, in the routine’s order', () => {
    const t = timeline([m('2026-09-01', 'back'), m('2026-09-20', 'front'), m('2026-09-01', 'front', 'flexed'), m('2026-09-01', 'side'), m('2026-09-01', 'front')]);
    expect(t.map((d) => d.date)).toEqual(['2026-09-20', '2026-09-01']);
    expect(t[1].photos.map(shotName)).toEqual(['Front', 'Front flexed', 'Side', 'Back']);
  });
});

describe('comparePair', () => {
  it('picks the earliest and latest dates with that pose and variant', () => {
    const xs = [m('2026-08-01', 'front'), m('2026-09-01', 'front'), m('2026-09-20', 'front'), m('2026-09-25', 'side'), m('2026-09-25', 'front', 'flexed')];
    expect(comparePair(xs, 'front', 'relaxed', 'full')).toEqual(['2026-08-01', '2026-09-20']);
    expect(comparePair(xs, 'front', 'flexed', 'full')).toBeNull();
    expect(comparePair([...xs, m('2026-10-02', 'front', 'flexed')], 'front', 'flexed', 'full')).toEqual(['2026-09-25', '2026-10-02']);
    expect(comparePair(xs, 'side', 'relaxed', 'full')).toBeNull();
    expect(comparePair(xs, 'back', 'relaxed', 'full')).toBeNull();
  });
});

describe('coverCrop', () => {
  it('takes the middle at the aspect, as object-fit: cover shows it', () => {
    expect(coverCrop(1080, 1920, 3 / 4)).toEqual({ x: 0, y: 240, width: 1080, height: 1440 }); // a portrait phone frame: top and bottom go
    expect(coverCrop(1920, 1080, 3 / 4)).toEqual({ x: 555, y: 0, width: 810, height: 1080 }); // landscape: the sides go
    expect(coverCrop(600, 800, 3 / 4)).toEqual({ x: 0, y: 0, width: 600, height: 800 });
  });
});

describe('seeds', () => {
  it('starts each shot’s scrubber in the middle of its time on screen; shots never reached get none', () => {
    expect(seeds([0, 10, 16], 30)).toEqual([5, 13, 23]);
    expect(seeds([0], 8)).toEqual([4]);
    expect(seeds([], 8)).toEqual([]);
    expect(seeds([0, 4], 3)).toEqual([1.5, 3]); // a mark past the end (the clocks a hair apart) stays in the recording
  });
  it('Auto: near the end of each pose, when he has settled into it', () => {
    expect(seeds([0, 4, 8], 12, true)).toEqual([3.6, 7.6, 11.6]);
    expect(seeds([0, 1], 2, true)).toEqual([0.8, 1.8]); // tapped Next early: a fifth before the end
    expect(seeds([0], 0, true)).toEqual([0]);
  });
});

describe('weightNear', () => {
  const pts = [{ date: '2026-09-01', trend: 180 }, { date: '2026-09-05', trend: 181 }, { date: '2026-09-09', trend: 182 }];
  it('uses the nearest trend point within the window, earlier on a tie', () => {
    expect(weightNear('2026-09-05', pts)).toBe(181);
    expect(weightNear('2026-09-07', pts)).toBe(181);
    expect(weightNear('2026-09-12', pts)).toBe(182);
    expect(weightNear('2026-09-20', pts)).toBeNull();
  });
});

describe('photoDate', () => {
  it('files a camera shot under today whatever the date field says, and a library photo under the field', async () => {
    const { photoDate } = await import('./photos');
    expect(photoDate('camera', '2026-08-01', '2026-09-30')).toBe('2026-09-30');
    expect(photoDate('library', '2026-08-01', '2026-09-30')).toBe('2026-08-01');
    expect(photoDate('library', '2026-10-05', '2026-09-30')).toBeNull();
    expect(photoDate('library', '', '2026-09-30')).toBe('2026-09-30');
  });
});

describe('the ghost and the same-light check', () => {
  it('the ghost is the shot’s latest photo, that pose and variant only', () => {
    const ms = [m('2026-10-01', 'front'), m('2026-10-15', 'front'), m('2026-10-20', 'front', 'flexed'), m('2026-10-22', 'side')];
    expect(lastOf(ms, { pose: 'front', variant: 'relaxed' }, 'full')?.date).toBe('2026-10-15');
    expect(lastOf(ms, { pose: 'front', variant: 'flexed' }, 'full')?.date).toBe('2026-10-20');
    expect(lastOf(ms, { pose: 'back', variant: 'relaxed' }, 'full')).toBeNull();
  });
  it('brightness is the mean luma; more than 25 % off last time is said', () => {
    expect(meanLuma([255, 255, 255, 255, 0, 0, 0, 255])).toBeCloseTo(127.5, 5);
    expect(meanLuma([])).toBe(0);
    expect(lightVs(100, 100)).toBeNull();
    expect(lightVs(76, 100)).toBeNull();
    expect(lightVs(74, 100)).toBe('darker');
    expect(lightVs(126, 100)).toBe('brighter');
    expect(lightVs(50, 2)).toBeNull();
  });
});

describe('the progress video and the before and after', () => {
  it('takes one shot’s dates, oldest first, within the range', () => {
    const ms = [m('2026-09-20', 'front'), m('2026-08-01', 'front'), m('2026-08-01', 'front', 'flexed'), m('2026-09-01', 'side'), m('2026-10-05', 'front')];
    expect(shotDates(ms, { pose: 'front', variant: 'relaxed' }, 'full')).toEqual(['2026-08-01', '2026-09-20', '2026-10-05']);
    expect(shotDates(ms, { pose: 'front', variant: 'relaxed' }, 'full', '2026-08-02', '2026-09-30')).toEqual(['2026-09-20']);
  });
  it('records MP4 where it can, WebM else, and nothing (the flipbook) with no recorder', () => {
    expect(videoType((t) => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1');
    expect(videoType((t) => t === 'video/mp4')).toBe('video/mp4');
    expect(videoType((t) => t === 'video/webm')).toBe('video/webm');
    expect(videoType(() => false)).toBeNull();
    expect(videoType(() => { throw new Error('no'); })).toBeNull();
  });
  it('says how far apart and the PRs between', () => {
    expect(apartLine('2026-08-01', '2026-10-24', 3)).toBe('12 weeks apart · 3 PRs between');
    expect(apartLine('2026-08-01', '2026-08-02', 1)).toBe('1 day apart · 1 PR between');
    expect(apartLine('2026-08-01', '2026-08-11', 0)).toBe('10 days apart · no PRs between');
  });
});

describe('the photo-day line', () => {
  const ms = [m('2026-10-01', 'front'), m('2026-09-01', 'back')];
  it('is due every N days since the last photo, with the days', () => {
    expect(photoDayDue(ms, '2026-10-14', 14)).toBeNull();
    expect(photoDayDue(ms, '2026-10-15', 14)).toBe(14);
    expect(photoDayDue(ms, '2026-10-08', 7)).toBe(7);
  });
  it('never with no photos, when off, or while put off', () => {
    expect(photoDayDue([], '2026-12-01', 14)).toBeNull();
    expect(photoDayDue(ms, '2026-12-01', 0)).toBeNull();
    expect(photoDayDue(ms, '2026-10-20', 14, '2026-10-21')).toBeNull();
    expect(photoDayDue(ms, '2026-10-21', 14, '2026-10-21')).toBe(20);
  });
  it('goes once today’s photos are in', () => {
    expect(photoDayDue([...ms, m('2026-10-20', 'side')], '2026-10-20', 14)).toBeNull();
  });
});

describe('ghost strength, Auto’s ticks and the best match', () => {
  it('the ghost button goes 30 % → 60 % → off → 30 %', () => {
    expect(GHOST_DEFAULT).toBe(0.3);
    expect(nextGhost(0.3)).toBe(0.6);
    expect(nextGhost(0.6)).toBe(0);
    expect(nextGhost(0)).toBe(0.3);
  });
  it('ticks at 3, 2 and 1 s left, only those under the delay, each once', () => {
    expect(dueTick(3.95, 4, Infinity)).toBeNull();
    expect(dueTick(2.95, 4, Infinity)).toBe(3);
    expect(dueTick(2.9, 4, 3)).toBeNull();
    expect(dueTick(1.95, 4, 3)).toBe(2);
    expect(dueTick(0.95, 4, 2)).toBe(1);
    expect(dueTick(0.5, 4, 1)).toBeNull();
    expect(dueTick(1.95, 2, Infinity)).toBeNull(); // 2 s: no tick at 2 (that's when the pose comes up), only at 1
    expect(dueTick(0.95, 2, Infinity)).toBe(1);
    expect(dueTick(5.5, 6, Infinity)).toBeNull();
    expect(dueTick(1.5, 6, Infinity)).toBe(2); // a check late past 3 and 2: only 2, not both
  });
  it('tries every 0.2 s from 1.5 s before the start to 3 s after, inside the recording', () => {
    expect(matchTimes(5, 20)).toEqual(Array.from({ length: 23 }, (_, k) => Math.round((3.5 + k * 0.2) * 1000) / 1000));
    expect(matchTimes(0.4, 20)[0]).toBe(0);
    expect(matchTimes(0.4, 20).at(-1)).toBe(3.4);
    expect(matchTimes(9, 10).at(-1)).toBeLessThanOrEqual(9.9);
    expect(matchTimes(9, 10).at(-1)).toBeGreaterThan(9.6);
    expect(matchTimes(0, 0)).toEqual([]);
  });
  // A 24 × 32 grey grid: a gradient (a wall lit from one side) and a bright block (him) from column x.
  const W = 24, H = 32;
  const scene = (x: number, gain = 1) => Float32Array.from({ length: W * H }, (_, i) => {
    const c = i % W, r = Math.floor(i / W);
    return gain * (c >= x && c < x + 6 && r >= 6 && r < 28 ? 220 : 40 + c * 3);
  });
  it('picks the frame he stands in the same place in', () => {
    const frames = [0, 2, 4, 6, 8, 10].map((x, k) => ({ at: k * 0.2, px: scene(x) }));
    expect(bestMatch(frames, scene(6))).toBeCloseTo(0.6, 5);
    expect(bestMatch(frames, scene(10))).toBeCloseTo(1, 5);
    expect(bestMatch(frames, scene(0))).toBe(0);
    expect(bestMatch([...frames, { at: 2, px: scene(6) }], scene(6))).toBeCloseTo(0.6, 5); // a tie: the earlier
    expect(bestMatch([], scene(6))).toBeNull();
  });
  it('the light being darker or brighter doesn’t count against the right frame', () => {
    expect(matchScore(scene(6, 0.6), scene(6))).toBeCloseTo(0, 5);
    // A frame a column off at the ghost's light against the right one in a room 40 % darker: the darker one wins.
    expect(bestMatch([{ at: 1, px: scene(7) }, { at: 2, px: scene(6, 0.6) }], scene(6))).toBe(2);
    expect(bestMatch([{ at: 1, px: scene(7) }, { at: 2, px: scene(6, 1.1) }], scene(6))).toBe(2);
    expect(matchScore(new Float32Array(4), new Float32Array(4))).toBe(0); // black on black: no NaN
  });
  it('grey is the luma of each RGBA pixel', () => {
    const g = Array.from(grey([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]));
    expect(g).toHaveLength(3);
    expect(g[0]).toBeCloseTo(255, 3);
    expect(g[1]).toBe(0);
    expect(g[2]).toBeCloseTo(76.245, 3);
  });
});

describe('align', () => {
  /** A figure drawn into a `w`×`h` grey grid (4×4 samples a cell) as the frame shows it aligned by `a`: head, torso and legs. */
  const figure = (a: Align, w = 48, h = 64, gain = 1) => {
    const inside = (u: number, v: number) => {
      const [x, y] = [(u - 0.5 - a.x) / a.s + 0.5, (v - 0.5 - a.y) / a.s + 0.5]; // back to the figure's own frame
      return (x - 0.5) ** 2 + ((y - 0.15) * 4 / 3) ** 2 < 0.075 ** 2 || (Math.abs(x - 0.5) < 0.14 && y > 0.24 && y < 0.58)
        || (y >= 0.58 && y < 0.92 && Math.abs(Math.abs(x - 0.5) - 0.07) < 0.045);
    };
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let n = 0;
      for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) n += +inside((i + (p + 0.5) / 4) / w, (j + (q + 0.5) / 4) / h);
      out[j * w + i] = gain * (60 + (n / 16) * 150);
    }
    return out;
  };

  it('Auto finds a photo from further away, sized and moved, and the same in a darker room', () => {
    const ref = figure(NO_ALIGN), truth = { s: 1.3, x: 0.06, y: -0.05 };
    // From further away: the figure 1/1.3 the size and off-centre, so aligning it by `truth` lays it back over ref.
    const far = figure({ s: 1 / truth.s, x: -truth.x / truth.s, y: -truth.y / truth.s });
    for (const photo of [far, far.map((v) => v * 0.55)]) {
      const a = autoAlign(photo, ref, 48, 64);
      expect(Math.abs(a.s - truth.s)).toBeLessThan(0.04);
      expect(Math.abs(a.x - truth.x)).toBeLessThan(0.02);
      expect(Math.abs(a.y - truth.y)).toBeLessThan(0.02);
    }
    const same = autoAlign(ref, ref, 48, 64);
    expect([Math.abs(same.s - 1), Math.abs(same.x), Math.abs(same.y)].every((d) => d < 0.015)).toBe(true);
    // Upper body's grid is wider than tall: the same search over it.
    const up = autoAlign(figure({ s: 0.8, x: 0, y: 0 }, 64, 54), figure(NO_ALIGN, 64, 54), 64, 54);
    expect(Math.abs(up.s - 1.25)).toBeLessThan(0.04);
  });

  it('warp lays a grid out as the alignment says, and as alignBox and alignCss draw it', () => {
    const w = 10, h = 10, src = new Float32Array(w * h);
    src[2 * w + 2] = 100; // one bright cell, its centre at (0.25, 0.25) of the frame
    expect(warp(src, w, h, NO_ALIGN).every((v, i) => Math.abs(v - src[i]) < 1e-6)).toBe(true);
    // Doubled about the centre: (0.25, 0.25) goes to (0, 0); moved 0.3 right and 0.4 down: (0.3, 0.4), cell (2.5, 3.5).
    const out = warp(src, w, h, { s: 2, x: 0.3, y: 0.4 });
    const peak = out.indexOf(Math.max(...out));
    expect([peak % w, Math.floor(peak / w)]).toEqual([2, 3]);
    // The canvas's target puts the photo's top left at the same place: the frame's (0, 0) scaled about its centre, then moved.
    expect(alignBox({ s: 2, x: 0.3, y: 0.4 }, 100, 200)).toEqual({ x: -50 + 30, y: -100 + 80, width: 200, height: 400 });
    expect(alignBox(NO_ALIGN, 75, 100)).toEqual({ x: 0, y: 0, width: 75, height: 100 });
    expect(alignCss({ s: 2, x: 0.3, y: -0.125 })).toBe('translate(30%, -12.5%) scale(2)');
    expect(alignCss(NO_ALIGN)).toBe('translate(0%, 0%) scale(1)');
  });

  it('a photo is lined up over the latest earlier one of its shot and framing; nothing for the first', () => {
    const metas = [m('2026-08-01', 'front'), m('2026-09-01', 'front'), m('2026-09-01', 'side'), up('2026-09-10', 'front'), m('2026-10-01', 'front', 'flexed'), m('2026-10-01', 'front')];
    expect(refOf(metas, metas[5])?.id).toBe('2026-09-01:front:relaxed');
    expect(refOf(metas, metas[0])).toBeNull();
    expect(refOf(metas, metas[3])).toBeNull(); // upper body isn't lined up over full
    expect(refOf(metas, metas[4])).toBeNull(); // nor flexed over relaxed
  });

  it('kept in range, stored only when it moves the photo, and none reads as taken', () => {
    expect(clampAlign({ s: 9, x: -3, y: 0.2 })).toEqual({ s: 2.5, x: -1, y: 0.2 });
    expect(clampAlign({ s: 0.1, x: 0, y: 0 }).s).toBe(0.5);
    expect(storedAlign({ s: 1, x: 0, y: 0 })).toBeUndefined();
    expect(storedAlign({ s: 1, x: 0.01, y: 0 })).toEqual({ s: 1, x: 0.01, y: 0 });
    expect(alignOf(m('2026-08-01', 'front'))).toEqual(NO_ALIGN);
  });

  it('the same alignment: a photo stepped past unchanged is not written, any real change is', () => {
    expect(sameAlign(NO_ALIGN, { s: 1.0004, x: 0.00005, y: 0 })).toBe(true);
    expect(sameAlign(NO_ALIGN, { s: 1.01, x: 0, y: 0 })).toBe(false);
    expect(sameAlign(NO_ALIGN, { s: 1, x: 0.001, y: 0 })).toBe(false);
    expect(sameAlign({ s: 1.2, x: 0.1, y: -0.05 }, { s: 1.2, x: 0.1, y: -0.049 })).toBe(false);
  });

  it('the chin line: a dragged one within range, else the old fixed one', () => {
    expect(chinAt(undefined, 'full')).toBe(CHIN.full);
    expect(chinAt('0.3', 'upper')).toBe(CHIN.upper);
    expect(chinAt(0.31, 'full')).toBe(0.31);
    expect(chinAt(0, 'full')).toBe(0.05);
    expect(chinAt(1, 'full')).toBe(0.9);
    expect(chinAt(NaN, 'full')).toBe(CHIN.full);
  });
});
