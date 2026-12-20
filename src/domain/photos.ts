// Progress photos live only in this device's IndexedDB: never synced, and copied out only in the backup file (domain/backup).

export const POSES = ['front', 'side', 'back'] as const;
export type Pose = (typeof POSES)[number];
/** Each pose relaxed and flexed (owner 2026-10-29: double biceps front and back, side chest). Photos from before are relaxed. */
export const VARIANTS = ['relaxed', 'flexed'] as const;
export type Variant = (typeof VARIANTS)[number];
/**
 * Upper body (owner 2026-11-06): the same poses framed head to waist, for a bathroom mirror he can't step back from.
 * Each photo keeps its framing; photos from before have none and are full. Only photos of one framing are set side by side.
 */
export const FRAMINGS = ['full', 'upper'] as const;
export type Framing = (typeof FRAMINGS)[number];
/**
 * A photo's alignment (owner 2026-12-05): drawn `s` times its size about the frame's centre, then moved `x` of the frame's width
 * and `y` of its height. Shown everywhere the photo is, never baked into the image; none is as taken.
 */
export interface Align { s: number; x: number; y: number }
export interface PhotoMeta { id: string; date: string; pose: Pose; variant: Variant; framing?: Framing; width: number; height: number; addedAt: string; align?: Align }
export const framingOf = (m: Pick<PhotoMeta, 'framing'>): Framing => m.framing ?? 'full';
export const FRAMING_NAME: Record<Framing, string> = { full: 'Full body', upper: 'Upper body' };
/**
 * Upper body's frame in the full frame's outline units (ui/poseOutlines, 75 × 100): x, y, width, height. Head to waist, and wide
 * enough for the double-biceps fists (owner 2026-11-06: zoomed in from head to hips).
 */
export const UPPER_BOX = [11, 4, 53, 45] as const;
/** Each framing's frame, width / height: the still is cut to it and every screen shows it so. Upper body's is about 53:45. */
export const ASPECT: Record<Framing, number> = { full: 3 / 4, upper: UPPER_BOX[2] / UPPER_BOX[3] };
/** One photo of the routine: a pose, relaxed or flexed. */
export interface Shot { pose: Pose; variant: Variant }

/** The routine in the order it's walked through: each pose relaxed then flexed, so he turns only between poses. */
export const SHOTS: readonly Shot[] = POSES.flatMap((pose) => VARIANTS.map((variant) => ({ pose, variant })));
export const shotIndex = (s: Shot): number => POSES.indexOf(s.pose) * VARIANTS.length + VARIANTS.indexOf(s.variant);
/** "Front", "Front flexed": relaxed is the plain pose, as every photo was before variants. */
export const shotName = (s: Shot): string => `${s.pose[0].toUpperCase()}${s.pose.slice(1)}${s.variant === 'flexed' ? ' flexed' : ''}`;
/** A photo's name where its framing matters (alt text): upper body said, full body named as it always was. */
export const framedName = (s: Shot, f: Framing): string => `${shotName(s)}${f === 'upper' ? ', upper body' : ''}`;

/**
 * One photo per pose, variant and framing per date: a retake replaces it. A full photo's id is as it was before framings, so
 * nothing moved; an upper body one has `:upper` on the end, so both can be kept of the same pose on one day.
 */
export const photoId = (date: string, pose: Pose, variant: Variant, framing: Framing = 'full'): string =>
  `${date}:${pose}:${variant}${framing === 'upper' ? ':upper' : ''}`;
/** A photo from before variants (id `date:pose`, no variant): relaxed, under its id now. Used by db v10 and an older backup file. */
export function relaxedIfOld<M extends Omit<PhotoMeta, 'variant'> & { variant?: Variant }>(m: M): M & { variant: Variant } {
  return m.variant ? (m as M & { variant: Variant }) : { ...m, id: photoId(m.date, m.pose, 'relaxed'), variant: 'relaxed' };
}

export function fitSize(w: number, h: number, max: number): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** The middle of a `w`×`h` frame at `aspect` (width / height), as CSS object-fit: cover shows it: the still is what was framed. */
export function coverCrop(w: number, h: number, aspect: number): { x: number; y: number; width: number; height: number } {
  if (w / h > aspect) { const width = Math.round(h * aspect); return { x: Math.round((w - width) / 2), y: 0, width, height: h }; }
  const height = Math.round(w / aspect);
  return { x: 0, y: Math.round((h - height) / 2), width: w, height };
}

/** Auto capture (owner 2026-10-30): the next pose comes up by itself after one of these, in seconds; 4 unless he picks another. */
export const AUTO_DELAYS = [2, 4, 6] as const;
export type AutoDelay = (typeof AUTO_DELAYS)[number];
export const AUTO_DEFAULT: AutoDelay = 4;

/**
 * Where each shot's scrubber starts in a recording. `marks[i]`: the second the i-th shot came up (Next pose, or Auto's timer);
 * `end`: when recording stopped. Manual: the middle of its time on screen, as he walks to the phone to tap Next, so both ends
 * are walking. Auto (`settled`): near the end, when he has settled into the pose (a fifth of the span before it, 0.4 s at
 * most). Shots that never came up (the recording stopped first) get none.
 */
export const seeds = (marks: readonly number[], end: number, settled = false): number[] =>
  marks.map((at, i) => {
    const to = Math.max(at, Math.min(end, marks[i + 1] ?? end));
    return Math.min(end, settled ? to - Math.min(0.4, (to - at) * 0.2) : (at + to) / 2);
  });

/**
 * A shot's latest photo in `framing`: laid over the camera at 30 % (the ghost), so each session is framed like the last. None:
 * the outline.
 */
export function lastOf(metas: readonly PhotoMeta[], s: Shot, framing: Framing): PhotoMeta | null {
  let best: PhotoMeta | null = null;
  for (const m of metas) if (m.pose === s.pose && m.variant === s.variant && framingOf(m) === framing && (!best || m.date > best.date)) best = m;
  return best;
}

/** Mean brightness of RGBA pixels, 0–255 (Rec. 601 luma). */
export function meanLuma(px: ArrayLike<number>): number {
  let sum = 0;
  const n = Math.floor(px.length / 4);
  for (let i = 0; i < n * 4; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  return n ? sum / n : 0;
}
/** The same-light check's margin: the camera this much darker or brighter than the ghost's photo is said. */
export const LIGHT_DIFF = 0.25;
/** The camera's brightness against last time's photo of the same shot: 'darker', 'brighter', or null within LIGHT_DIFF. */
export function lightVs(now: number, then: number): 'darker' | 'brighter' | null {
  if (!(then > 4)) return null; // a black photo is no measure
  return now < then * (1 - LIGHT_DIFF) ? 'darker' : now > then * (1 + LIGHT_DIFF) ? 'brighter' : null;
}

/** The ghost's strength (owner 2026-12-05): its corner button goes 30 % → 60 % → off → 30 %; 30 % unless he picks another. */
export const GHOST_STRENGTHS = [0.3, 0.6, 0] as const;
export type GhostStrength = (typeof GHOST_STRENGTHS)[number];
export const GHOST_DEFAULT: GhostStrength = 0.3;
export const nextGhost = (s: GhostStrength): GhostStrength => GHOST_STRENGTHS[(GHOST_STRENGTHS.indexOf(s) + 1) % GHOST_STRENGTHS.length];

/**
 * Auto's ticks (owner 2026-12-05): one at 3, 2 and 1 s before the next pose, only those under the delay (2 s: just the 1).
 * `left`: seconds the pose on screen has left; `last`: the tick already given for it (Infinity: none). The tick due now, or
 * null; a check that skipped past two gives only the later one.
 */
export function dueTick(left: number, delay: number, last: number): number | null {
  let due: number | null = null;
  for (const n of [3, 2, 1]) if (n < delay && n < last && left <= n) due = n;
  return due;
}

/**
 * Best match (owner 2026-12-05): where in the recording a shot's frame most looks like its ghost. The times tried: every `step`
 * s from 1.5 s before the scrubber's start to 3 s after (settling in comes after it more than before), inside the recording and
 * short of its very end, where a seek can land past the last frame.
 */
export function matchTimes(seed: number, end: number, step = 0.2): number[] {
  const lo = Math.max(0, seed - 1.5), hi = Math.min(seed + 3, end - 0.1);
  const out: number[] = [];
  for (let k = 0; lo + k * step <= hi + 1e-9; k++) out.push(Math.round((lo + k * step) * 1000) / 1000);
  return out;
}
/** The grid a frame and the ghost are compared at, width × height, each cut to the framing first (coverCrop) and squeezed in. */
export const MATCH_GRID = [24, 32] as const;
/** RGBA pixels as their luma (Rec. 601), one per pixel. */
export function grey(px: ArrayLike<number>): Float32Array {
  const out = new Float32Array(Math.floor(px.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  return out;
}
/**
 * How unlike two grey grids are, 0 the same: the mean absolute difference once each is scaled to the same mean brightness, so a
 * darker room (exposure is a gain) doesn't count against the right pose.
 */
export function matchScore(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (!n) return Infinity;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ka = n / Math.max(sa, 1), kb = n / Math.max(sb, 1); // a black frame is no measure, not a division by 0
  let d = 0;
  for (let i = 0; i < n; i++) d += Math.abs(a[i] * ka - b[i] * kb);
  return d / n;
}
/** The time of the frame most like the ghost (matchScore), the earlier on a tie; null with none. */
export function bestMatch(frames: readonly { at: number; px: ArrayLike<number> }[], ghost: ArrayLike<number>): number | null {
  let best: { at: number; d: number } | null = null;
  for (const f of frames) { const d = matchScore(f.px, ghost); if (!best || d < best.d) best = { at: f.at, d }; }
  return best?.at ?? null;
}

// Align (owner 2026-12-05): each photo lined up over the one before it of its shot and framing, as that one is shown, so every
// date chains back to the first set and a step nearer the mirror doesn't pass for growth.
export const NO_ALIGN: Align = { s: 1, x: 0, y: 0 };
export const alignOf = (m: Pick<PhotoMeta, 'align'>): Align => m.align ?? NO_ALIGN;
/** How far a photo can be sized by hand, smallest to largest. */
export const ALIGN_SCALE = [0.5, 2.5] as const;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** In range: the scale within ALIGN_SCALE, the move within a frame each way (past that the photo is off it). */
export const clampAlign = (a: Align): Align => ({ s: clamp(a.s, ...ALIGN_SCALE), x: clamp(a.x, -1, 1), y: clamp(a.y, -1, 1) });
/** As stored: none for as taken, so an untouched photo's meta stays as it always was. */
export const storedAlign = (a: Align): Align | undefined => (Math.abs(a.s - 1) < 1e-3 && Math.abs(a.x) < 1e-4 && Math.abs(a.y) < 1e-4 ? undefined : a);
/** The same alignment, near enough: stepping past a photo left as it was writes nothing. */
export const sameAlign = (a: Align, b: Align): boolean => Math.abs(a.s - b.s) < 1e-3 && Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4;
/** What `m` is lined up over: the latest photo of its shot and framing from an earlier date. None: it's the first. */
export function refOf(metas: readonly PhotoMeta[], m: PhotoMeta): PhotoMeta | null {
  let best: PhotoMeta | null = null;
  for (const x of metas) if (x.pose === m.pose && x.variant === m.variant && framingOf(x) === framingOf(m) && x.date < m.date && (!best || x.date > best.date)) best = x;
  return best;
}
/** The alignment on an image filling its frame, about its centre (CSS's default origin): the % are of the image, so the frame. */
export const alignCss = (a: Align): string => `translate(${+(a.x * 100).toFixed(3)}%, ${+(a.y * 100).toFixed(3)}%) scale(${+a.s.toFixed(4)})`;
/** Where an image filling a `w`×`h` frame lands once aligned, from the frame's top left: a canvas's drawImage target, as alignCss. */
export function alignBox(a: Align, w: number, h: number): { x: number; y: number; width: number; height: number } {
  const width = w * a.s, height = h * a.s;
  return { x: (w - width) / 2 + a.x * w, y: (h - height) / 2 + a.y * h, width, height };
}
/**
 * A `w`×`h` grey grid as the frame shows it aligned by `a`: each cell read back through the alignment (bilinear), the photo's
 * edge carried on past its sides (a wall goes on being a wall, where black would read as a shape). Into `out` when given.
 */
export function warp(src: ArrayLike<number>, w: number, h: number, a: Align, out = new Float32Array(w * h)): Float32Array {
  for (let j = 0; j < h; j++) {
    const fy = clamp((((j + 0.5) / h - 0.5 - a.y) / a.s + 0.5) * h - 0.5, 0, h - 1), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let i = 0; i < w; i++) {
      const fx = clamp((((i + 0.5) / w - 0.5 - a.x) / a.s + 0.5) * w - 0.5, 0, w - 1), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const top = src[y0 * w + x0] * (1 - tx) + src[y0 * w + x1] * tx, bot = src[y1 * w + x0] * (1 - tx) + src[y1 * w + x1] * tx;
      out[j * w + i] = top * (1 - ty) + bot * ty;
    }
  }
  return out;
}
/** A grey grid at half the size each way, each cell the mean of four. */
function half(src: ArrayLike<number>, w: number, h: number): Float32Array {
  const [hw, hh] = [w >> 1, h >> 1], out = new Float32Array(hw * hh);
  for (let j = 0; j < hh; j++) for (let i = 0; i < hw; i++) {
    const k = 2 * j * w + 2 * i;
    out[j * hw + i] = (src[k] + src[k + 1] + src[k + w] + src[k + w + 1]) / 4;
  }
  return out;
}
/** The grid Auto compares at, width × height, each framing in its own shape (3:4, about 53:45). */
export const ALIGN_GRID: Record<Framing, readonly [number, number]> = { full: [48, 64], upper: [64, 54] };
/** Auto's sizes, smallest to largest: a photo from twice as near or far is past saving by sizing. */
export const AUTO_SCALE = [0.6, 1.8] as const;
/**
 * Auto: the alignment that lays `photo` (as taken) most like `ref` (as shown, aligned), both `w`×`h` grey grids, by matchScore
 * (brightness evened out, so a darker day still lines up). Every 0.03 of size and 0.04 of the frame's move up to 0.3 each way on
 * a grid half the size; then the best few looked at closely, by 0.01, at full size.
 */
export function autoAlign(photo: ArrayLike<number>, ref: ArrayLike<number>, w: number, h: number): Align {
  const [hw, hh] = [w >> 1, h >> 1], p2 = half(photo, w, h), r2 = half(ref, w, h), buf2 = new Float32Array(hw * hh);
  const top: { a: Align; d: number }[] = [];
  for (let si = 0; si <= Math.round((AUTO_SCALE[1] - AUTO_SCALE[0]) / 0.03); si++) {
    const s = AUTO_SCALE[0] + si * 0.03;
    for (let xi = -7; xi <= 7; xi++) for (let yi = -7; yi <= 7; yi++) {
      const a = { s, x: xi * 0.04, y: yi * 0.04 }, d = matchScore(warp(p2, hw, hh, a, buf2), r2);
      if (top.length < 5 || d < top[4].d) { top.push({ a, d }); top.sort((p, q) => p.d - q.d); top.length = Math.min(top.length, 5); }
    }
  }
  const buf = new Float32Array(w * h);
  let best = { a: NO_ALIGN, d: Infinity };
  for (const { a: c } of top) for (let ds = -3; ds <= 3; ds++) for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const a = { s: c.s + ds * 0.01, x: c.x + dx * 0.01, y: c.y + dy * 0.01 }, d = matchScore(warp(photo, w, h, a, buf), ref);
    if (d < best.d) best = { a, d };
  }
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { s: r(best.a.s), x: r(best.a.x), y: r(best.a.y) };
}
/** Today's photos are off from last time by more than this much in size (Auto's): Photos says so and offers Align. */
export const ALIGN_OFF = 0.05;

export function timeline(metas: PhotoMeta[]): { date: string; photos: PhotoMeta[] }[] {
  const by = new Map<string, PhotoMeta[]>();
  for (const x of metas) by.set(x.date, [...(by.get(x.date) ?? []), x]);
  return [...by.entries()].sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, photos]) => ({ date, photos: photos.sort((a, b) => shotIndex(a) - shotIndex(b)) }));
}

export function comparePair(metas: PhotoMeta[], pose: Pose, variant: Variant, framing: Framing): [string, string] | null {
  const dates = shotDates(metas, { pose, variant }, framing);
  return dates.length >= 2 ? [dates[0], dates.at(-1)!] : null;
}
/**
 * The dates Compare shows for a shot, from the two he picked (owner 2026-12-20: picked once, kept across poses and framings):
 * each picked date if this shot has it, else this shot's nearest date (the earlier on a tie). Snapping both to one date, or no
 * pick: the first and last, as comparePair. Null with fewer than two dates.
 */
export function pickedPair(dates: readonly string[], pick: readonly [string, string] | null): [string, string] | null {
  if (dates.length < 2) return null;
  if (!pick) return [dates[0], dates.at(-1)!];
  const gap = (d: string, p: string) => Math.abs(Date.parse(d) - Date.parse(p));
  const near = (p: string) => dates.reduce((b, d) => (gap(d, p) < gap(b, p) ? d : b));
  const [a, b] = [near(pick[0]), near(pick[1])];
  return a === b ? [dates[0], dates.at(-1)!] : [a, b];
}
/** The framings there are photos in, full first: Photos offers Full body or Upper body only where there are both. */
export const framingsIn = (metas: readonly PhotoMeta[]): Framing[] => FRAMINGS.filter((f) => metas.some((m) => framingOf(m) === f));

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** Trend weight at the nearest weigh-in within ±`window` days; the earlier one on a tie. */
export function weightNear(date: string, points: { date: string; trend: number }[], window = 3): number | null {
  let best: { d: number; t: number } | null = null;
  for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) {
    const d = days(date, p.date);
    if (d <= window && (!best || d < best.d)) best = { d, t: p.trend };
  }
  return best ? best.t : null;
}

/** A camera shot is always today's; a library photo takes the date field (blank → today), never a future date. */
export function photoDate(source: 'camera' | 'library', field: string, today: string): string | null {
  if (source === 'camera' || !field) return today;
  return field > today ? null : field;
}

/** The dates with a photo of shot `s` in `framing` from `from` to `to`, oldest first: the progress video's frames, one each. */
export function shotDates(metas: readonly PhotoMeta[], s: Shot, framing: Framing, from = '', to = '9999-12-31'): string[] {
  return [...new Set(metas.filter((m) => m.pose === s.pose && m.variant === s.variant && framingOf(m) === framing && m.date >= from && m.date <= to)
    .map((m) => m.date))].sort();
}

/** The progress video (plan S5): a timelapse of one shot's stills, each date held this long, built on the phone and never stored. */
export const FRAME_SECONDS = 0.6;
/** What the phone records the video as: MP4 first (all iOS Safari makes), else WebM; null: no recorder, so the flipbook instead. */
export function videoType(supported: (type: string) => boolean): string | null {
  return ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => { try { return supported(t); } catch { return false; } }) ?? null;
}

/**
 * Save as image's crop line, as a share of the photo's height: just under the chin of the capture outline (head 8–19 %, so y 20
 * of its 100), and the same line in upper body's frame.
 */
export const CHIN: Record<Framing, number> = { full: 0.2, upper: (20 - UPPER_BOX[1]) / UPPER_BOX[3] };
/** The chin line dragged on Compare (owner 2026-12-05), kept per shot and framing: within this share of the height, else CHIN. */
export const CHIN_RANGE = [0.05, 0.9] as const;
export const chinAt = (v: unknown, f: Framing): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, ...CHIN_RANGE) : CHIN[f]);

/** Under a before and after: how far apart they are and the PRs set between, as "12 weeks apart · 3 PRs between". */
export function apartLine(from: string, to: string, prs: number): string {
  const d = Math.round(days(from, to));
  const span = d < 14 ? `${d} ${d === 1 ? 'day' : 'days'}` : `${Math.round(d / 7)} weeks`;
  return `${span} apart · ${prs === 0 ? 'no' : prs} PR${prs === 1 ? '' : 's'} between`;
}

/** The photo-day line on Today (plan S6): every this many days since the last photo, two weeks unless he picks another; 0 is off. */
export const PHOTO_EVERY = [7, 14, 28, 0] as const;
export type PhotoEvery = (typeof PHOTO_EVERY)[number];
export const PHOTO_EVERY_DEFAULT: PhotoEvery = 14;
/** Not now puts the line away this long. */
export const PHOTO_SNOOZE = 7;
/**
 * Days since the last photo when the photo-day line is due: `every` days or more, not put off past today, and only once there's
 * a photo at all (no photos is no habit to keep). Null: no line.
 */
export function photoDayDue(metas: readonly PhotoMeta[], today: string, every: number, snoozedTo?: string): number | null {
  if (!every || !metas.length || (snoozedTo ?? '') > today) return null;
  const last = metas.reduce((d, m) => (m.date > d ? m.date : d), '');
  const n = Math.round(days(last, today));
  return last < today && n >= every ? n : null;
}
