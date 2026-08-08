import { describe, expect, it } from 'vitest';
import { buildMetaPoolVotePlan, formatVotingPower, normalizeContractTimestampMs, parseVotingPower, voteExpiryStatus } from './metapool';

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
    const votedAt = Date.UTC(2026, 0, 1);
    expect(voteExpiryStatus(votedAt, votedAt + (52 * day))).toMatchObject({ daysRemaining: 8, state: 'healthy' });
    expect(voteExpiryStatus(votedAt, votedAt + (55 * day))).toMatchObject({ daysRemaining: 5, state: 'due-soon' });
    expect(voteExpiryStatus(votedAt, votedAt + (61 * day)).state).toBe('expired');
  });

  it('reads contract timestamps in whichever unit the contract reports', () => {
    const votedAtMs = Date.UTC(2026, 0, 1);
    expect(normalizeContractTimestampMs(votedAtMs)).toBe(votedAtMs);
    expect(normalizeContractTimestampMs(votedAtMs * 1e3)).toBe(votedAtMs);
    expect(normalizeContractTimestampMs(votedAtMs * 1e6)).toBe(votedAtMs);
  });

  it('refuses an implausible timestamp instead of silently mis-scaling it', () => {
    expect(() => normalizeContractTimestampMs(0)).toThrow();
    expect(() => normalizeContractTimestampMs(-1)).toThrow();
    expect(() => normalizeContractTimestampMs(Number.NaN)).toThrow();
    // Seconds, a unit we deliberately do not guess at.
    expect(() => normalizeContractTimestampMs(1_767_225_600)).toThrow();
  });

  it('expires a nanosecond timestamp on the same schedule as a millisecond one', () => {
    const day = 24 * 60 * 60 * 1000;
    const votedAt = Date.UTC(2026, 0, 1);
    expect(voteExpiryStatus(votedAt * 1e6, votedAt + (61 * day)).state).toBe('expired');
  });
});
