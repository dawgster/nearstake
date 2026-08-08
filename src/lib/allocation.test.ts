import { describe, expect, it } from 'vitest';
import { addAllocationWeight, buildAllocations, evenWeights, parseNearToYocto, rebalanceWeights } from './allocation';

describe('stake allocation', () => {
  it('parses NEAR as exact integer yoctoNEAR', () => {
    expect(parseNearToYocto('1.25')).toBe(1250000000000000000000000n);
    expect(() => parseNearToYocto('0.0000000000000000000000001')).toThrow();
  });

  it('produces deterministic weights that sum to 100', () => {
    expect(evenWeights(['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 });
    const changed = rebalanceWeights({ a: 34, b: 33, c: 33 }, 'a', 60);
    expect(changed).toEqual({ a: 60, b: 20, c: 20 });
    expect(Object.values(changed).reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it('keeps proportional rebalancing reversible when an interaction uses one baseline', () => {
    const baseline = { a: 20, b: 20, c: 20, d: 20, e: 20 };
    expect(rebalanceWeights(baseline, 'a', 50)).toEqual({ a: 50, b: 13, c: 13, d: 12, e: 12 });
    expect(rebalanceWeights(baseline, 'a', 20)).toEqual(baseline);

    const customBaseline = { a: 20, b: 40, c: 30, d: 10 };
    expect(rebalanceWeights(customBaseline, 'a', 50)).toEqual({ a: 50, b: 25, c: 19, d: 6 });
  });

  it('preserves every yoctoNEAR when splitting', () => {
    const result = buildAllocations('1.000000000000000000000001', { a: 34, b: 33, c: 33 });
    expect(result.reduce((sum, allocation) => sum + BigInt(allocation.amountYocto), 0n))
      .toBe(parseNearToYocto('1.000000000000000000000001'));
  });

  it('adds a validator without losing weight or overwriting the existing proportions', () => {
    const next = addAllocationWeight({ a: 80, b: 20 }, 'creator');
    expect(next).toEqual({ a: 54, b: 13, creator: 33 });
    expect(Object.values(next).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(addAllocationWeight(next, 'creator')).toBe(next);
  });
});
