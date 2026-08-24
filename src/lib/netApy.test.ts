import { describe, expect, it } from 'vitest';

describe('netApyPercent', () => {
  it('derives the delegator yield after the pool fee', async () => {
    const { netApyPercent } = await import('@/lib/netApy');
    // Base 4.6%, fee 10% → 4.14 before performance.
    expect(netApyPercent({ feePercent: 10, performancePercent: 100 })).toBeCloseTo(4.6 * 0.9);
  });

  it('scales down with epoch performance', async () => {
    const { netApyPercent } = await import('@/lib/netApy');
    const full = netApyPercent({ feePercent: 0, performancePercent: 100 });
    const partial = netApyPercent({ feePercent: 0, performancePercent: 98 });
    expect(full).toBeCloseTo(4.6);
    expect(partial).toBeCloseTo(4.6 * 0.98);
  });

  it('is undefined while the fee is still loading', async () => {
    const { netApyPercent } = await import('@/lib/netApy');
    expect(netApyPercent({ performancePercent: 99 })).toBeUndefined();
  });

  it('never lets a strange fee push the yield above the base rate', async () => {
    const { netApyPercent } = await import('@/lib/netApy');
    expect(netApyPercent({ feePercent: -20, performancePercent: 100 })).toBeLessThanOrEqual(4.6);
    expect(netApyPercent({ feePercent: 150, performancePercent: 100 })).toBe(0);
  });
});
