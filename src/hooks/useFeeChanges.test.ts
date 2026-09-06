import { describe, expect, it } from 'vitest';
import { isFeeChangeRecent, isFeeChangeWorthShowing, type PoolFeeChange } from '@/hooks/useFeeChanges';

const NOW = Date.parse('2026-09-06T12:00:00.000Z');

function change(overrides: Partial<PoolFeeChange> = {}): PoolFeeChange {
  return {
    poolId: 'big.pool.near',
    epochStartHeight: 1001,
    from: 7,
    to: 10,
    at: '2026-09-05T12:00:00.000Z',
    ...overrides,
  };
}

describe('isFeeChangeRecent', () => {
  it('warns for two weeks, then stops', () => {
    expect(isFeeChangeRecent(change({ at: '2026-08-30T12:00:00.000Z' }), NOW)).toBe(true);
    expect(isFeeChangeRecent(change({ at: '2026-08-20T12:00:00.000Z' }), NOW)).toBe(false);
    expect(isFeeChangeRecent(undefined, NOW)).toBe(false);
  });
});

describe('isFeeChangeWorthShowing', () => {
  it('shows a change a delegator can actually read', () => {
    expect(isFeeChangeWorthShowing(change({ from: 7, to: 10 }), NOW)).toBe(true);
    expect(isFeeChangeWorthShowing(change({ from: 5, to: 5.5 }), NOW)).toBe(true);
  });

  // The index fired "fee 7.000000000000001% → 7%" in production: 7/100 is not
  // exact in binary, and a cached raw value met a rounded one. It keeps 200
  // events, so these outlive the fix on the service side.
  it('stays quiet when the change is only floating-point noise', () => {
    expect(isFeeChangeWorthShowing(change({ from: 7.000000000000001, to: 7 }), NOW)).toBe(false);
    expect(isFeeChangeWorthShowing(change({ from: 29, to: 28.999999999999996 }), NOW)).toBe(false);
  });

  // A move too small to render is a move not worth interrupting anyone about.
  it('stays quiet when the change rounds away at the precision fees are shown', () => {
    expect(isFeeChangeWorthShowing(change({ from: 7, to: 7.04 }), NOW)).toBe(false);
  });

  it('still respects the two-week window', () => {
    expect(isFeeChangeWorthShowing(change({ from: 7, to: 10, at: '2026-08-20T12:00:00.000Z' }), NOW)).toBe(false);
  });
});
