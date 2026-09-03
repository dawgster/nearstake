import { describe, expect, it } from 'vitest';
import { grossApyPercent, netApyPercent, rewardApyPercent } from '@/lib/netApy';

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
    expect(netApyPercent({ feePercent: 10, performancePercent: 50, grossApyPercent: gross })).toBeCloseTo(5.4);
  });

  it('does not rescale actual rewards by performance — that would double-count', () => {
    const gross = rewardApyPercent('6', '100000', 1000)!;
    const perfect = netApyPercent({ feePercent: 10, performancePercent: 100, grossApyPercent: gross });
    const shaky = netApyPercent({ feePercent: 10, performancePercent: 40, grossApyPercent: gross });
    expect(perfect).toBe(shaky);
  });

  it('falls back to the base rate scaled by performance when rewards are missing', () => {
    expect(netApyPercent({ feePercent: 10, performancePercent: 98 })).toBeCloseTo(5.25 * .9 * .98);
    expect(netApyPercent({ feePercent: 10, performancePercent: 98, grossApyPercent: undefined })).toBeCloseTo(5.25 * .9 * .98);
  });

  it('is undefined while the fee is still loading', () => {
    expect(netApyPercent({ performancePercent: 99 })).toBeUndefined();
    expect(netApyPercent({ performancePercent: 99, grossApyPercent: 5 })).toBeUndefined();
  });

  it('never lets a strange fee push the yield outside sane bounds', () => {
    expect(netApyPercent({ feePercent: -20, performancePercent: 100, grossApyPercent: 5 })).toBeLessThanOrEqual(5);
    expect(netApyPercent({ feePercent: 150, performancePercent: 100 })).toBe(0);
  });
});

describe('grossApyPercent', () => {
  const NEAR = 10n ** 24n;

  it('reproduces the figures measured on mainnet', () => {
    // Captured 2026-09-03 from the validators RPC and a final block header:
    //   zolanear.pool.near  reward 1.647402925029333761909305 NEAR
    //                       stake  40,660.95 NEAR
    //   network total reward       27,803.99 NEAR
    //   total supply               1,305,313,024 NEAR
    // Network yield is 2.5% x supply/staked = 5.25%; zolanear earned 90.6% of
    // the network's reward-per-staked-NEAR, so ~4.76% gross, 4.42% after a 7%
    // fee. The old method reported 3.97% for the same epoch.
    const gross = grossApyPercent({
      rewardYocto: '1647402925029333761909305',
      stakeYocto: (40_660_95n * NEAR / 100n).toString(),
      totalRewardYocto: 27_803_99n * NEAR / 100n,
      totalSupplyYocto: 1_305_313_024n * NEAR,
    });
    expect(gross).toBeCloseTo(4.76, 1);
    expect(netApyPercent({ feePercent: 7, performancePercent: 100, grossApyPercent: gross })).toBeCloseTo(4.42, 1);
  });

  it('does not move when the epoch runs long or short', () => {
    // The whole point of the change: no duration is an input, so two epochs of
    // different lengths with the same relative reward give the same answer.
    const shared = { stakeYocto: (100n * NEAR).toString(), totalSupplyYocto: 1_000_000n * NEAR };
    const shortEpoch = grossApyPercent({ ...shared, rewardYocto: (1n * NEAR).toString(), totalRewardYocto: 100n * NEAR });
    const longEpoch = grossApyPercent({ ...shared, rewardYocto: (2n * NEAR).toString(), totalRewardYocto: 200n * NEAR });
    expect(shortEpoch).toBeCloseTo(longEpoch!, 6);
  });

  it('scales with how this validator did against the network', () => {
    const shared = { stakeYocto: (100n * NEAR).toString(), totalRewardYocto: 100n * NEAR, totalSupplyYocto: 1_000_000n * NEAR };
    const atNetworkRate = grossApyPercent({ ...shared, rewardYocto: (1n * NEAR).toString() })!;
    const halfRate = grossApyPercent({ ...shared, rewardYocto: (NEAR / 2n).toString() })!;
    expect(halfRate).toBeCloseTo(atNetworkRate / 2, 6);
  });

  it('is undefined rather than guessed when an input is missing', () => {
    const shared = { stakeYocto: (100n * NEAR).toString(), totalRewardYocto: 100n * NEAR, totalSupplyYocto: 1_000_000n * NEAR };
    expect(grossApyPercent({ ...shared, rewardYocto: undefined })).toBeUndefined();
    expect(grossApyPercent({ ...shared, rewardYocto: 'not-a-number' })).toBeUndefined();
    expect(grossApyPercent({ ...shared, rewardYocto: (1n * NEAR).toString(), stakeYocto: '0' })).toBeUndefined();
    expect(grossApyPercent({ ...shared, rewardYocto: (1n * NEAR).toString(), totalRewardYocto: 0n })).toBeUndefined();
  });
});
