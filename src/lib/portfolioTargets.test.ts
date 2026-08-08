import { describe, expect, it } from 'vitest';
import { calculatePortfolioDrift, compareDistributionConcentration, diversificationImpact, type PortfolioTarget } from '@/lib/portfolioTargets';
import type { StakingPosition } from '@/lib/stakingPortfolio';
import { rebalanceWeights } from '@/lib/allocation';

const target: PortfolioTarget = {
  version: 1,
  signerId: 'alice.near',
  mode: 'direct',
  weights: { 'a.pool.near': 50, 'b.pool.near': 50 },
  savedAt: '2026-01-01T00:00:00.000Z',
};

function position(poolId: string, amount: string): StakingPosition {
  return { poolId, stakedBalanceYocto: amount, unstakedBalanceYocto: '0', canWithdraw: false };
}

describe('portfolio targets', () => {
  it('measures concentration and effective validator count', () => {
    expect(diversificationImpact({ a: 50, b: 50 })).toMatchObject({ validatorCount: 2, effectiveValidatorCount: 2, largestExposurePercent: 50 });
    expect(diversificationImpact({ a: 100 }).effectiveValidatorCount).toBe(1);
  });

  it('compares a proposal with network-weighting across the same validators', () => {
    const comparison = compareDistributionConcentration(
      { a: 50, b: 50 },
      { a: 80, b: 20 },
    );

    expect(comparison).toBeDefined();
    expect(comparison?.proposed.concentrationScore).toBeCloseTo(0.5);
    expect(comparison?.networkWeighted.concentrationScore).toBeCloseTo(0.68);
    expect(comparison?.concentrationReductionPercent).toBeCloseTo(26.47, 2);
    expect(comparison?.proposed.effectiveValidatorCount).toBeCloseTo(2);
    expect(comparison?.networkWeighted.effectiveValidatorCount).toBeCloseTo(1.47, 2);
  });

  it('reports a negative reduction for a more concentrated proposal', () => {
    const comparison = compareDistributionConcentration(
      { a: 90, b: 10 },
      { a: 50, b: 50 },
    );

    expect(comparison?.concentrationReductionPercent).toBeCloseTo(-64);
  });

  it('does not invent a comparison without complete live stake shares', () => {
    expect(compareDistributionConcentration({ a: 50, b: 50 }, { a: 1 })).toBeUndefined();
    expect(compareDistributionConcentration({ a: 100 }, { a: 1 })).toBeUndefined();
  });

  it('models concentration as a U-shaped curve around the balance point', () => {
    const uneven = { a: 10, b: 40, c: 30, d: 20 };
    const closerToBalance = rebalanceWeights(uneven, 'a', 25);
    const concentrated = rebalanceWeights(uneven, 'a', 60);
    expect(diversificationImpact(closerToBalance).concentrationScore)
      .toBeLessThan(diversificationImpact(uneven).concentrationScore);
    expect(diversificationImpact(concentrated).concentrationScore)
      .toBeGreaterThan(diversificationImpact(closerToBalance).concentrationScore);
  });

  it('increases monotonically when moving away from an even split', () => {
    const even = { a: 20, b: 20, c: 20, d: 20, e: 20 };
    let previous = diversificationImpact(even).concentrationScore;
    for (let target = 21; target <= 100; target += 1) {
      const current = diversificationImpact(rebalanceWeights(even, 'a', target)).concentrationScore;
      expect(current).toBeGreaterThanOrEqual(previous);
      previous = current;
    }
  });

  it('calculates exact rebalance directions without moving funds', () => {
    const rows = calculatePortfolioDrift([position('a.pool.near', '750'), position('b.pool.near', '250')], target);
    expect(rows.find((row) => row.poolId === 'a.pool.near')).toMatchObject({ actualPercent: 75, driftPercent: 25, differenceYocto: '-250', direction: 'over' });
    expect(rows.find((row) => row.poolId === 'b.pool.near')).toMatchObject({ actualPercent: 25, driftPercent: -25, differenceYocto: '250', direction: 'under' });
  });
});
