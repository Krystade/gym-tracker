import { describe, expect, it } from 'vitest';
import { currentClock, startClock, stopClock } from './setClock';

// Owner, 2026-11-30: one set clock (a set's own timer or a hold's stopwatch) in the whole app; starting one stops any other.
describe('the set clock', () => {
  it('starting one stops any other; a stop only stops its own', () => {
    startClock('a', 1000);
    expect(currentClock()).toEqual({ key: 'a', from: 1000 });
    startClock('b', 2000);
    expect(currentClock()).toEqual({ key: 'b', from: 2000 });
    stopClock('a');
    expect(currentClock()).toEqual({ key: 'b', from: 2000 });
    stopClock('b');
    expect(currentClock()).toBeNull();
  });
});
