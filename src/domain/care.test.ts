import { describe, expect, it } from 'vitest';
import type { SetEntry } from './types';
import { BACK_BLOCK, isHold, likelyRegion, painReport, similarity, swapSuggestions } from './care';
import { parseCsv, toCsv } from './csv';
import { e1rm } from './stats';
import { fmtSet } from './format';
import { nextTarget } from './progression';
import { weeklySummary } from './analytics';
import { PROGRAM_LIFTS } from './catalog';

let seq = 0;
const s = (date: string, exercise: string, over: Partial<SetEntry> = {}): SetEntry => ({
  id: `t${seq}`, date, seq: seq++, exercise, setNo: 1, weight: 50, reps: 10, flags: [], source: 't', ...over,
});

describe('pain fields in the standard CSV', () => {
  it('round-trips region and severity, and still reads files without them', () => {
    const e = [s('2026-09-01', 'Cable Curl', { flags: ['pain'], painRegion: 'elbow', painSeverity: 2 }), s('2026-09-01', 'Cable Curl', { setNo: 2 })];
    const back = parseCsv(toCsv(e)).entries;
    expect(back[0]).toMatchObject({ painRegion: 'elbow', painSeverity: 2 });
    expect(back[1].painRegion).toBeUndefined();
    const old = parseCsv('date,exercise,set,weight_lb,reps\n2026-01-05,Cable Curl,1,60,12\n');
    expect(old.errors).toEqual([]);
    expect(old.entries[0].painRegion).toBeUndefined();
  });
  it('rejects unknown regions and severities', () => {
    const bad = parseCsv('date,exercise,set,weight_lb,reps,pain_region,pain_severity\n2026-01-05,Curl,1,60,12,ankle,\n2026-01-05,Curl,2,60,12,elbow,7\n');
    expect(bad.errors.map((x) => x.row)).toEqual([2, 3]);
  });
});

describe('similarity and regions', () => {
  it('is the cosine of muscle vectors', () => {
    expect(similarity('Cable Curl', 'DB Curl')).toBeCloseTo(1, 5);
    expect(similarity('Cable Curl', 'Leg Press')).toBe(0);
    expect(similarity('Lat Pulldown', 'Seated Cable Row')).toBeGreaterThan(0.5);
    expect(similarity('Mystery', 'Cable Curl')).toBe(0);
  });
  it('guesses the region an exercise loads', () => {
    expect(likelyRegion('Skullcrusher')).toBe('elbow');
    expect(likelyRegion('Romanian Deadlift')).toBe('lower back');
    expect(likelyRegion('DB Lateral Raise')).toBe('shoulder');
    expect(likelyRegion('Leg Extension')).toBe('knee');
  });
});

describe('swapSuggestions pain names', () => {
  it('counts pain logged on "Bench  Press" (double space, any case) against Bench Press', () => {
    const e = [s('2026-09-20', 'Bench  Press', { flags: ['pain'] }), s('2026-09-21', 'BENCH PRESS ', { flags: ['pain'] })];
    const why = swapSuggestions('Flat DB Press', e, '2026-09-30', 30).find((x) => x.name.replace(/\s+/g, ' ').toLowerCase() === 'bench press')?.why;
    expect(why).toBeDefined();
    expect(why).toContain('pain logged recently');
  });
});

describe('swapSuggestions', () => {
  it('never suggests the exercise itself and prefers same-muscle lifts', () => {
    const r = swapSuggestions('Cable Pushdown', [], '2026-09-30');
    expect(r.map((x) => x.name)).not.toContain('Cable Pushdown');
    expect(r.length).toBe(5);
    for (const x of r) expect(similarity('Cable Pushdown', x.name)).toBeGreaterThan(0.5);
  });
  it('steers away from lifts that hurt recently and from elbow-heavy lifts while the elbow hurts', () => {
    const e = [s('2026-09-20', 'Skullcrusher', { flags: ['pain'], painRegion: 'elbow', painSeverity: 2 }), s('2026-09-20', 'Rope Pushdown')];
    const names = swapSuggestions('Cable Pushdown', e, '2026-09-30', 20).map((x) => x.name);
    expect(names.indexOf('Rope Pushdown')).toBeLessThan(names.indexOf('Skullcrusher') === -1 ? Infinity : names.indexOf('Skullcrusher'));
    const oh = names.indexOf('Overhead Cable Extension');
    expect(oh === -1 || oh > names.indexOf('Rope Pushdown')).toBe(true);
    const why = swapSuggestions('Cable Pushdown', e, '2026-09-30', 20).find((x) => x.name === 'Skullcrusher');
    if (why) expect(why.why).toMatch(/pain/);
  });
});

describe('swapSuggestions reasons', () => {
  const why = (from: string, to: string) => swapSuggestions(from, [], '2026-09-30', 200).find((x) => x.name === to)!.why;
  it('name the muscles the two lifts share', () => {
    expect(why('Bench Press', 'Flat DB Press')).toContain('works chest and triceps');
    expect(why('Bench Press', 'Machine Chest Fly')).toContain('works chest');
    expect(why('Bench Press', 'Low-to-High Cable Fly')).toContain('works chest and front delts');
    expect(why('Bench Press', 'Flat DB Press')).not.toMatch(/similar muscles|same muscles/);
  });
  it('add the biggest muscle the swap trains that the original barely does', () => {
    // Pushdown is all triceps; the close-grip press brings chest and front delts too (chest first on a tie).
    expect(why('Cable Pushdown', 'Close-Grip Bench Press')).toContain('works triceps + more chest');
    expect(why('Cable Pushdown', 'Rope Pushdown')).not.toContain('+ more');
  });
  it('say what gear a swap uses when it differs, so the top five read differently', () => {
    expect(why('Machine Chest Press', 'Flat DB Press')).toContain('dumbbells');
    expect(why('Machine Chest Press', 'Smith Flat Press')).toContain('Smith machine');
    expect(why('Bench Press', 'Machine Chest Press')).toContain('machine');
    expect(why('Bench Press', 'Incline Bench Press')).not.toMatch(/barbell/); // same gear: nothing to say
    // No single gear to name: several kinds work, or the only need is a bench.
    expect(why('Overhead DB Triceps Extension', 'Skullcrusher')).not.toMatch(/barbell|dumbbells/);
    expect(why('Barbell Squat', 'Bulgarian Split Squat')).not.toContain('bench');
    const top = swapSuggestions('Machine Chest Press', [], '2026-09-30', 5);
    expect(new Set(top.map((x) => x.why)).size).toBeGreaterThan(1);
  });
});

describe('holds', () => {
  const h = s('2026-09-29', 'Side Plank', { weight: 0, reps: 30, flags: ['bodyweight', 'hold'] });
  it('are recognised, formatted in seconds, and never feed e1RM or tonnage', () => {
    expect(isHold('Side Plank')).toBe(true);
    expect(isHold('Cable Curl')).toBe(false);
    expect(fmtSet(h)).toBe('BW × 30s');
    expect(e1rm({ ...h, weight: 20 })).toBeNull();
    expect(weeklySummary([{ ...h, weight: 20 }], 1, '2026-09-30')[0].tonnage).toBe(0);
  });
  it('get a seconds target', () => {
    const t = nextTarget([h], 'Side Plank', { key: 'side plank', repMin: 20, repMax: 40, increment: 5 }, '2026-09-30');
    expect(t?.text).toBe('BW × 35 s');
  });
  it('make up the back block', () => {
    expect(BACK_BLOCK.map((x) => x.exercise)).toEqual(['Bird Dog', 'Side Plank', 'McGill Curl-Up']);
    for (const x of BACK_BLOCK) expect(isHold(x.exercise)).toBe(true);
  });
});

describe('painReport', () => {
  const p = (date: string, ex: string, sev: 1 | 2 | 3 = 1, weight = 50) => s(date, ex, { flags: ['pain'], painRegion: 'elbow', painSeverity: sev, weight });
  it('counts weekly pain sets per region with exercises and loads', () => {
    const e = [p('2026-09-15', 'Skullcrusher', 2, 40), p('2026-09-22', 'Skullcrusher', 3, 50), s('2026-09-22', 'Cable Curl')];
    const r = painReport(e, '2026-09-30', 4);
    expect(r).toHaveLength(1);
    expect(r[0].region).toBe('elbow');
    expect(r[0].weekly).toEqual([0, 1, 1, 0]);
    expect(r[0].byExercise[0]).toMatchObject({ exercise: 'Skullcrusher', sets: 2, maxSeverity: 3, avgWeight: 45 });
  });
  it('its worst severity counts a tingle (owner, 2026-11-22), and is null when no set logged one', () => {
    const t = (date: string, sev?: 0 | 1) => s(date, 'Skullcrusher', { flags: ['pain'], painRegion: 'elbow', ...(sev != null && { painSeverity: sev }) });
    expect(painReport([t('2026-09-22', 0)], '2026-09-30', 4)[0].byExercise[0].maxSeverity).toBe(0);
    expect(painReport([t('2026-09-22', 0), t('2026-09-23', 1)], '2026-09-30', 4)[0].byExercise[0].maxSeverity).toBe(1);
    expect(painReport([t('2026-09-22')], '2026-09-30', 4)[0].byExercise[0].maxSeverity).toBeNull();
  });
  it('calls a region rising only after two consecutive weekly increases', () => {
    const once = [p('2026-09-29', 'Skullcrusher'), p('2026-09-29', 'Skullcrusher')]; // [0,0,0,2]: one jump
    expect(painReport(once, '2026-09-30', 4)[0].rising).toBe(false);
    const twice = [p('2026-09-15', 'Skullcrusher'), p('2026-09-22', 'Skullcrusher'), p('2026-09-22', 'Skullcrusher'), p('2026-09-29', 'Skullcrusher'), p('2026-09-29', 'Skullcrusher'), p('2026-09-29', 'Skullcrusher')];
    expect(painReport(twice, '2026-09-30', 4)[0].rising).toBe(true);
  });
  it('treats a pain flag without a region as "other"', () => {
    expect(painReport([s('2026-09-29', 'Cable Curl', { flags: ['pain'] })], '2026-09-30', 2)[0].region).toBe('other');
  });
});

describe('pain fields on new sets', () => {
  it('are kept only while the set is flagged pain', async () => {
    const { buildAppSet } = await import('./buildSet');
    const now = new Date('2026-09-30T12:00:00Z');
    const a = buildAppSet([], { date: '2026-09-30', exercise: 'Cable Curl', weight: 50, reps: 10, flags: ['pain'], painRegion: 'elbow', painSeverity: 2 }, now);
    expect(a).toMatchObject({ painRegion: 'elbow', painSeverity: 2 });
    const b = buildAppSet([], { date: '2026-09-30', exercise: 'Cable Curl', weight: 50, reps: 10, flags: [], painRegion: 'elbow', painSeverity: 2 }, now);
    expect('painRegion' in b || 'painSeverity' in b).toBe(false);
  });
});

describe('Phase 5 review fixes', () => {
  it('never calls a longer hold a rep PR: it is a hold PR', async () => {
    const { prKinds } = await import('./records');
    const a = s('2026-09-28', 'Side Plank', { weight: 0, reps: 30, flags: ['bodyweight', 'hold'] });
    const b = s('2026-09-29', 'Side Plank', { weight: 0, reps: 45, flags: ['bodyweight', 'hold'] });
    expect(prKinds([a, b]).get(b.id)).toEqual(['hold']);
  });
  it('gives holds a seconds range and seconds in every target', async () => {
    const { defaultSettings } = await import('./progression');
    expect(defaultSettings('Plate Pinch Hold')).toMatchObject({ repMin: 30, repMax: 60 });
    const st = defaultSettings('Plate Pinch Hold');
    const done = ['2026-09-26', '2026-09-28'].map((d) => s(d, 'Plate Pinch Hold', { weight: 25, reps: 60, flags: ['hold'] })); // topped two sessions running
    expect(nextTarget(done, 'Plate Pinch Hold', st, '2026-09-30')?.text).toBe('Go up: 30 lb × 30s+');
  });
  it('keeps unknown pain details unknown when editing an old pain set', async () => {
    const { painDefaults } = await import('./care');
    expect(painDefaults({ flags: ['pain'] }, 'Skullcrusher')).toEqual({ region: undefined, severity: undefined });
    expect(painDefaults({ flags: ['pain'], painRegion: 'wrist', painSeverity: 3 }, 'Skullcrusher')).toEqual({ region: 'wrist', severity: 3 });
    expect(painDefaults({ flags: [] }, 'Skullcrusher')).toEqual({ region: 'elbow', severity: 1 });
  });
  it('keeps a region rising through the start of a new week', () => {
    const p = (date: string) => s(date, 'Skullcrusher', { flags: ['pain'], painRegion: 'elbow' });
    // Complete weeks of 7, 14, 21 Sep: 1, 2, 3 pain sets. Viewed Monday 28 Sep, the new week has none yet.
    const e = [p('2026-09-08'), p('2026-09-15'), p('2026-09-16'), p('2026-09-22'), p('2026-09-23'), p('2026-09-24')];
    expect(painReport(e, '2026-09-27', 8)[0].rising).toBe(true);
    expect(painReport(e, '2026-09-28', 8)[0].rising).toBe(true);
  });
});

describe('swapSuggestions at a gym', () => {
  it('only suggests what the gym can do', () => {
    const all = swapSuggestions('Cable Pushdown', [], '2026-09-30', 10).map((x) => x.name);
    const available = new Set(all.filter((n) => !/cable|rope/i.test(n)));
    const here = swapSuggestions('Cable Pushdown', [], '2026-09-30', 10, available).map((x) => x.name);
    expect(here.length).toBeGreaterThan(0);
    for (const n of here) expect(available.has(n), n).toBe(true);
  });
});

describe('the new squats and a sore lower back', () => {
  it('a front squat loads it, like a back squat; a pendulum squat, back against the pad, does not', () => {
    const e = [s('2026-09-20', 'Deadlift', { flags: ['pain'], painRegion: 'lower back', painSeverity: 2 })];
    const r = swapSuggestions('Leg Press', e, '2026-09-30', 200);
    expect(r.find((x) => x.name === 'Front Squat')?.why).toContain('loads your lower back');
    expect(r.find((x) => x.name === 'Pendulum Squat')?.why).not.toContain('loads your lower back');
  });
});

describe('swaps from the larger catalog (round 15)', () => {
  it('suggest only program lifts unless logged', () => {
    for (const ex of ['Barbell Squat', 'Cable Curl', 'Bench Press', 'Lat Pulldown'])
      for (const x of swapSuggestions(ex, [], '2026-09-30', 20)) expect(PROGRAM_LIFTS, `${ex}: ${x.name}`).toContain(x.name);
    expect(swapSuggestions('Barbell Squat', [s('2026-09-20', 'Hack Squat')], '2026-09-30', 20).map((x) => x.name)).toContain('Hack Squat');
  });
});

// Owner, 2026-12-07: a swap never suggests another variation of a lift already in today's plan (domain/variation).
describe('swapSuggestions and variations', () => {
  const log = [s('2026-08-01', 'Cable Crunch'), s('2026-08-08', 'Cable Crunch'), s('2026-09-20', 'Seated Cable Crunch'), s('2026-09-10', 'Decline Crunch')];
  const names = (session?: string[]) => swapSuggestions('Ab Crunch Machine', log, '2026-09-30', 8, undefined, session).map((x) => x.name);
  it('of one exercise’s variations, only the one done last is suggested; a similar-sounding other lift is', () => {
    const n = names();
    expect(n).toContain('Seated Cable Crunch');
    expect(n).not.toContain('Cable Crunch');
    expect(n).toContain('Decline Crunch');
  });
  it('none of today’s other lifts, nor another variation of one', () => {
    const n = names(['Cable Crunch', 'Bench Press']);
    expect(n).not.toContain('Cable Crunch');
    expect(n).not.toContain('Seated Cable Crunch');
    expect(n).toContain('Decline Crunch');
    expect(n.length).toBe(8);
  });
  it('the lift being swapped isn’t one of the others: its own variations are still a swap', () => {
    expect(swapSuggestions('Cable Crunch', log, '2026-09-30', 8, undefined, ['Cable Crunch']).map((x) => x.name)).toContain('Seated Cable Crunch');
  });
});
