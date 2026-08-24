import { describe, expect, it } from 'vitest';
import { netApyPercent, rewardApyPercent } from '@/lib/netApy';

describe('rewardApyPercent', () => {
  it('annualizes the paid reward against current stake', () => {
    // 6/100000 of stake paid for one epoch over 1000 epochs/year = 6% gross.
    expect(rewardApyPercent('6', '100000', 1000)).toBeCloseTo(6);
  });

  it('keeps full precision on realistic yocto-scale figures', () => {
    // Ratio 3.9e-5 per epoch over a measured 1189 epochs/year ≈ 4.63% gross,
    // right where live mainnet pools land.
    const apy = rewardApyPercent('39000000000000000000000000000', '1000000000000000000000000000000000', 1189);
    expect(apy).toBeGreaterThan(4);
    expect(apy).toBeLessThan(5);
  });

  it('is undefined without a measured epoch duration or a usable reward', () => {
    expect(rewardApyPercent(undefined, '1000', 1000)).toBeUndefined();
    expect(rewardApyPercent('6', '1000', undefined)).toBeUndefined();
    expect(rewardApyPercent('6.5', '1000', 1000)).toBeUndefined();
    expect(rewardApyPercent('6', '0', 1000)).toBeUndefined();
  });
});

describe('netApyPercent', () => {
  it('derives the delegator yield after the pool fee from actual rewards', () => {
    const gross = rewardApyPercent('6', '100000', 1000)!;
    expect(netApyPercent({ feePercent: 10, performancePercent: 50, rewardApyPercent: gross })).toBeCloseTo(5.4);
  });

  it('does not rescale actual rewards by performance — that would double-count', () => {
    const gross = rewardApyPercent('6', '100000', 1000)!;
    const perfect = netApyPercent({ feePercent: 10, performancePercent: 100, rewardApyPercent: gross });
    const shaky = netApyPercent({ feePercent: 10, performancePercent: 40, rewardApyPercent: gross });
    expect(perfect).toBe(shaky);
  });

  it('falls back to the base rate scaled by performance when rewards are missing', () => {
    expect(netApyPercent({ feePercent: 10, performancePercent: 98 })).toBeCloseTo(4.6 * .9 * .98);
    expect(netApyPercent({ feePercent: 10, performancePercent: 98, rewardApyPercent: undefined })).toBeCloseTo(4.6 * .9 * .98);
  });

  it('is undefined while the fee is still loading', () => {
    expect(netApyPercent({ performancePercent: 99 })).toBeUndefined();
    expect(netApyPercent({ performancePercent: 99, rewardApyPercent: 5 })).toBeUndefined();
  });

  it('never lets a strange fee push the yield outside sane bounds', () => {
    expect(netApyPercent({ feePercent: -20, performancePercent: 100, rewardApyPercent: 5 })).toBeLessThanOrEqual(5);
    expect(netApyPercent({ feePercent: 150, performancePercent: 100 })).toBe(0);
  });
});
