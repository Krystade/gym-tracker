import { describe, expect, it } from 'vitest';
import { CATALOG } from './catalog';
import { availableSet, canDo, EQUIPMENT, EQUIPMENT_GROUPS, GEAR_ADDED, GEAR_VERSION, gearOf, NEEDS, NEW_GEAR, unasked, type Gym } from './equipment';

const gym = (equipment: Gym['equipment'], over: Partial<Gym> = {}): Gym => ({ id: 'g', name: 'G', equipment, exclude: [], include: [], ...over });

describe('equipment', () => {
  it('knows the gear for every catalog exercise', () => {
    expect(CATALOG.filter((n) => !(n in NEEDS))).toEqual([]);
  });
  it('allows a lift when any alternative is fully present', () => {
    expect(canDo(gym(['dumbbells']), 'DB Curl')).toBe(true);
    expect(canDo(gym(['dumbbells']), 'Cable Curl')).toBe(false);
    expect(canDo(gym(['cable stack']), 'cable curl')).toBe(true);
    expect(canDo(gym(['barbell'], { gearVersion: GEAR_VERSION }), 'Bench Press')).toBe(false);
    expect(canDo(gym(['barbell', 'bench press station']), 'Bench Press')).toBe(true);
    expect(canDo(gym([]), 'Plank')).toBe(true);
  });
  it('a deadlift needs a barbell', () => {
    expect(canDo(gym(['barbell']), 'Deadlift')).toBe(true);
    expect(canDo(gym(['dumbbells']), 'Deadlift')).toBe(false);
  });
  it('a landmine needs a bar in it', () => {
    expect(canDo(gym(['landmine']), 'Landmine Press')).toBe(false);
    expect(canDo(gym(['landmine', 'barbell']), 'Landmine Press')).toBe(true);
    expect(canDo(gym(['landmine', 'barbell']), 't-bar row')).toBe(true);
  });
  it('lets exclusions beat the gear, and inclusions cover unknown lifts', () => {
    expect(canDo(gym(['cable stack'], { exclude: ['Cable Curl'] }), 'Cable Curl')).toBe(false);
    expect(canDo(gym([]), 'Atlas Stone')).toBeNull();
    expect(canDo(gym([], { include: ['atlas stone'] }), 'Atlas Stone')).toBe(true);
  });
  it('treats no gym as everything available', () => {
    expect(canDo(null, 'Leg Press')).toBe(true);
    expect(availableSet(gym(['leg press']), ['Leg Press', 'Leg Extension', 'Zercher Squat'])).toEqual(new Set(['Leg Press']));
  });
});

describe('equipment review fixes', () => {
  it('counts a dual cable station as a cable stack', () => {
    for (const ex of ['Cable Curl', 'Face Pull', 'Cable Pushdown']) expect(canDo(gym(['dual cable']), ex), ex).toBe(true);
  });
});

describe('round 13 lifts', () => {
  it('a DB shoulder press needs dumbbells; a front squat a barbell in a rack; a pendulum squat its machine', () => {
    expect(canDo(gym(['dumbbells']), 'DB Shoulder Press')).toBe(true);
    expect(canDo(gym(['barbell', 'squat rack']), 'DB Shoulder Press')).toBe(false);
    expect(canDo(gym(['barbell', 'squat rack']), 'Front Squat')).toBe(true);
    expect(canDo(gym(['barbell']), 'Front Squat')).toBe(false);
    expect(canDo(gym(['pendulum squat']), 'Pendulum Squat')).toBe(true);
    expect(canDo(gym(['leg press', 'smith machine', 'barbell', 'squat rack']), 'Pendulum Squat')).toBe(false);
  });
  it('the pendulum squat is gear a gym can tick, with the machines', () => {
    expect(EQUIPMENT).toContain('pendulum squat');
    expect(EQUIPMENT_GROUPS.find(([g]) => g === 'Machines')![1]).toContain('pendulum squat');
    expect(gearOf('Pendulum Squat')).toBe('machine');
    expect(gearOf('Front Squat')).toBe('barbell');
    expect(gearOf('DB Shoulder Press')).toBe('dumbbells');
  });
});

describe('gear added after a gym was set up (round 15)', () => {
  it('is new gear, at the end of the list, in a group', () => {
    expect(EQUIPMENT.slice(-NEW_GEAR.length)).toEqual(NEW_GEAR);
    for (const e of NEW_GEAR) expect(EQUIPMENT_GROUPS.some(([, items]) => items.includes(e)), e).toBe(true);
  });
  it('counts as maybe at a gym set up before it: a lift it would make possible is neither there nor missing', () => {
    const old = gym(['dumbbells', 'barbell', 'flat bench']);
    expect(unasked(old)).toEqual(NEW_GEAR);
    expect(canDo(old, 'EZ-Bar Curl')).toBeNull();
    expect(canDo(old, 'Trap Bar Deadlift')).toBeNull();
    expect(canDo(old, 'EZ-Bar Skullcrusher')).toBeNull();
    // Something the new gear doesn't help with is still missing.
    expect(canDo(old, 'Cable Curl')).toBe(false);
    expect(canDo(old, 'Incline DB Fly')).toBe(false);
    // And what the gym already had still counts.
    expect(canDo(old, 'Barbell Curl')).toBe(true);
    // Ticked: there.
    expect(canDo(gym(['ez bar']), 'EZ-Bar Curl')).toBe(true);
    expect(unasked(gym(['ez bar']))).not.toContain('ez bar');
  });
  it('once the gym is checked against the new list, gear it doesn’t tick is missing', () => {
    const checked = gym(['dumbbells'], { gearVersion: GEAR_VERSION });
    expect(unasked(checked)).toEqual([]);
    expect(canDo(checked, 'EZ-Bar Curl')).toBe(false);
    expect(canDo(checked, 'Hack Squat')).toBe(false);
  });
  it('a maybe never makes a lift available to the program builder', () => {
    expect([...availableSet(gym(['dumbbells']), ['EZ-Bar Curl', 'DB Curl'])]).toEqual(['DB Curl']);
  });
});

describe('round 69: a bench press station and a sled', () => {
  const v2 = (equipment: Gym['equipment']) => gym(equipment, { gearVersion: 2 });
  const BENCHES = ['Bench Press', 'Incline Bench Press', 'Decline Bench Press', 'Close-Grip Bench Press', 'Wide-Grip Bench Press', 'Paused Bench Press'];
  it('a gym checked against the round 15 list is asked only about the new gear', () => {
    expect(GEAR_VERSION).toBe(3);
    expect(unasked(v2(['barbell', 'flat bench']))).toEqual(GEAR_ADDED[3]);
    expect(unasked(v2(['sled']))).toEqual(['bench press station']);
    expect(unasked(gym([], { gearVersion: 3 }))).toEqual([]);
  });
  it('the barbell bench presses need the station: unknown until he answers, then there or not', () => {
    const all = ['barbell', 'flat bench', 'incline bench', 'decline bench', 'squat rack', 'dumbbells'] as Gym['equipment'];
    for (const b of BENCHES) {
      expect(canDo(v2(all), b), b).toBeNull();
      expect(canDo(gym(all, { gearVersion: 3 }), b), b).toBe(false);
      expect(canDo(gym([...all, 'bench press station'], { gearVersion: 3 }), b), b).toBe(true);
    }
    // An incline bench press needs the incline bench too; the dumbbell and Smith presses never needed the station.
    expect(canDo(gym(['barbell', 'bench press station'], { gearVersion: 3 }), 'Incline Bench Press')).toBe(false);
    expect(canDo(gym(['dumbbells', 'flat bench'], { gearVersion: 3 }), 'Flat DB Press')).toBe(true);
    expect(canDo(gym(['smith machine', 'flat bench'], { gearVersion: 3 }), 'Close-Grip Bench Press')).toBe(true);
    // Unknown is never available, so the Flex day and the builder leave them out until then.
    expect([...availableSet(v2(all), ['Bench Press', 'Flat DB Press'])]).toEqual(['Flat DB Press']);
  });
  it('a sled push needs a sled, and is a leg lift in the Free weights', () => {
    expect(canDo(v2(['barbell']), 'Sled Push')).toBeNull();
    expect(canDo(gym(['barbell'], { gearVersion: 3 }), 'Sled Push')).toBe(false);
    expect(canDo(gym(['sled'], { gearVersion: 3 }), 'Prowler Push')).toBe(true);
    expect(gearOf('Sled Push')).toBe('sled');
    expect(EQUIPMENT_GROUPS.find(([g]) => g === 'Free weights')![1]).toContain('sled');
    expect(EQUIPMENT_GROUPS.find(([g]) => g === 'Benches & stations')![1]).toContain('bench press station');
  });
});
