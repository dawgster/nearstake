import { describe, expect, it } from 'vitest';
import { parseNearToYocto } from './allocation';
import { buildUnstakePlan, portfolioTotals, type StakingPosition } from './stakingPortfolio';

const position = (overrides: Partial<StakingPosition> = {}): StakingPosition => ({
  poolId: 'good.poolv1.near',
  stakedBalanceYocto: parseNearToYocto('100').toString(),
  unstakedBalanceYocto: '0',
  canWithdraw: false,
  ...overrides,
});

describe('staking portfolio management', () => {
  it('keeps staked, unbonding, and withdrawable balances separate', () => {
    const totals = portfolioTotals([
      position({ stakedBalanceYocto: parseNearToYocto('50').toString(), unstakedBalanceYocto: parseNearToYocto('5').toString() }),
      position({ poolId: 'ready.pool.near', stakedBalanceYocto: '0', unstakedBalanceYocto: parseNearToYocto('7').toString(), canWithdraw: true }),
    ]);
    expect(totals).toEqual({
      staked: parseNearToYocto('50'),
      unbonding: parseNearToYocto('5'),
      withdrawable: parseNearToYocto('7'),
    });
  });

  it('uses unstake_all for a full position and exact yoctoNEAR for a partial amount', () => {
    expect(buildUnstakePlan(position(), '100')).toMatchObject({ methodName: 'unstake_all', args: {} });
    expect(buildUnstakePlan(position(), '12.5')).toMatchObject({
      methodName: 'unstake',
      amountYocto: parseNearToYocto('12.5').toString(),
      args: { amount: parseNearToYocto('12.5').toString() },
    });
    expect(buildUnstakePlan(position(), '1', true)).toMatchObject({ methodName: 'unstake_all' });
  });

  it('rejects zero and overdrawn unstake plans', () => {
    expect(() => buildUnstakePlan(position(), '0')).toThrow('greater than zero');
    expect(() => buildUnstakePlan(position(), '100.000000000000000000000001')).toThrow('exceeds');
  });
});
