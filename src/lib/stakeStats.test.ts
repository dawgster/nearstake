import { describe, expect, it } from 'vitest';
import { stakeSharePercent, totalStake, validatorsToReachStakeShare } from './stakeStats';

describe('validator stake stats', () => {
  it('counts the smallest top-validator coalition reaching the 33% product threshold', () => {
    expect(validatorsToReachStakeShare(['40', '25', '20', '10', '5'])).toBe(1);
    expect(validatorsToReachStakeShare(['25', '25', '25', '25'])).toBe(2);
    expect(validatorsToReachStakeShare(['40', '25', '20', '10', '5'], 5000)).toBe(2);
  });

  it('calculates an exact-total stake share without floating-point money math', () => {
    const total = totalStake(['300', '200', '500']);
    expect(total).toBe(1000n);
    expect(stakeSharePercent('25', total)).toBe(2.5);
  });

  it('handles an empty or zero-stake validator set', () => {
    expect(validatorsToReachStakeShare([])).toBe(0);
    expect(stakeSharePercent('0', 0n)).toBeUndefined();
  });
});
