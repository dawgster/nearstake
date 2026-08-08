import { describe, expect, it } from 'vitest';
import { buildMetaPoolVotePlan, formatVotingPower, parseVotingPower, voteExpiryStatus } from './metapool';

describe('Meta Pool voting-power allocation', () => {
  it('parses and formats 24-decimal voting power exactly', () => {
    expect(parseVotingPower('1.25')).toBe(1250000000000000000000000n);
    expect(formatVotingPower(1250000000000000000000000n)).toBe('1.25');
    expect(() => parseVotingPower('0.0000000000000000000000001')).toThrow();
  });

  it('preserves all voting power and assigns deterministic residuals', () => {
    const plan = buildMetaPoolVotePlan('1.000000000000000000000001', { a: 34, b: 33, c: 33 }, {}, parseVotingPower('2').toString());
    expect(plan.targets.reduce((sum, target) => sum + BigInt(target.votingPower), 0n))
      .toBe(parseVotingPower('1.000000000000000000000001'));
  });

  it('releases voting power before increases and uses absolute rebalances', () => {
    const oneHundred = parseVotingPower('100');
    const plan = buildMetaPoolVotePlan('100', { a: 25, b: 75 }, {
      a: (oneHundred * 3n / 4n).toString(),
      b: (oneHundred / 4n).toString(),
    }, '0');

    expect(plan.actions.map((action) => [action.validatorId, action.methodName])).toEqual([
      ['a', 'rebalance'],
      ['b', 'rebalance'],
    ]);
    expect(plan.actions[0].targetVotingPower).toBe(parseVotingPower('25').toString());
    expect(plan.actions[1].targetVotingPower).toBe(parseVotingPower('75').toString());
  });

  it('will not allocate more than available plus selected existing votes', () => {
    expect(() => buildMetaPoolVotePlan('11', { a: 100 }, { a: parseVotingPower('4').toString() }, parseVotingPower('6').toString()))
      .toThrow('up to 10 VP');
  });

  it('turns a zero target into an unvote without inventing a new position', () => {
    const current = parseVotingPower('5').toString();
    const plan = buildMetaPoolVotePlan('0', { a: 100 }, { a: current }, '0');
    expect(plan.actions).toEqual([{ validatorId: 'a', methodName: 'unvote', currentVotingPower: current, targetVotingPower: '0' }]);
    expect(buildMetaPoolVotePlan('0', { a: 100 }, {}, '0').actions).toEqual([]);
  });

  it('marks Meta Pool votes due before their 60-day expiry', () => {
    const day = 24 * 60 * 60 * 1000;
    expect(voteExpiryStatus(0, 52 * day)).toMatchObject({ daysRemaining: 8, state: 'healthy' });
    expect(voteExpiryStatus(0, 55 * day)).toMatchObject({ daysRemaining: 5, state: 'due-soon' });
    expect(voteExpiryStatus(0, 61 * day).state).toBe('expired');
  });
});
