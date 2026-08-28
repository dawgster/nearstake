import { describe, expect, it, vi } from 'vitest';
import { bandForStakeShare, candidatesAcrossStakeBands, excludeCaptureCoalition, fetchValidatorFeed, healthyPoolsByStake, orderCandidatesAcrossStakeBands, performancePercent, readOnlyNear } from './validators';
import { totalStake } from '@/lib/stakeStats';
import type { StakeBand } from '@/types';

interface Candidate {
  id: string;
  band: StakeBand;
}

function candidates(band: StakeBand, count: number): Candidate[] {
  return Array.from({ length: count }, (_, index) => ({ id: `${band}-${index}`, band }));
}

describe('validator discovery ordering', () => {
  it('removes the complete top coalition that reaches the capture threshold', () => {
    const ranked = ['largest.near', 'second.near', 'threshold-breaker.near', 'eligible.near', 'smaller.near'];
    expect(excludeCaptureCoalition(ranked, 3)).toEqual(['eligible.near', 'smaller.near']);
    expect(excludeCaptureCoalition(ranked, undefined)).toEqual(ranked);
  });

  it('keeps every compatible validator while mixing the first ten across stake bands', () => {
    const input = [
      ...candidates('established', 4),
      ...candidates('mid-sized', 6),
      ...candidates('emerging', 9),
    ];

    const ordered = orderCandidatesAcrossStakeBands(input);
    expect(ordered).toHaveLength(19);
    expect(new Set(ordered.map((candidate) => candidate.id)).size).toBe(19);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'established')).toHaveLength(1);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'mid-sized')).toHaveLength(1);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'emerging')).toHaveLength(8);
  });

  it('gives the long tail eight of every ten cards', () => {
    const input = [
      ...candidates('established', 20),
      ...candidates('mid-sized', 20),
      ...candidates('emerging', 30),
    ];
    // Three full waves of ten.
    const firstThirty = orderCandidatesAcrossStakeBands(input).slice(0, 30);
    expect(firstThirty.filter((candidate) => candidate.band === 'emerging')).toHaveLength(24);
    expect(firstThirty.filter((candidate) => candidate.band === 'established')).toHaveLength(3);
  });

  it('keeps dealing the tail once the larger bands are exhausted', () => {
    const input = [...candidates('established', 1), ...candidates('emerging', 25)];
    const ordered = orderCandidatesAcrossStakeBands(input);
    expect(ordered).toHaveLength(26);
    // Only one established pool exists, so every later wave is pure long tail.
    expect(ordered.slice(10).every((candidate) => candidate.band === 'emerging')).toBe(true);
  });
});

describe('stake bands', () => {
  const pools = (...stakes: string[]) => stakes.map((stake, index) => ({ stake, id: `pool-${index}` }));

  it('splits on stake share rather than on validator count', () => {
    // One pool holds over half the stake; the remaining nine share the rest.
    const set = pools('50', ...Array.from({ length: 9 }, () => '5'));
    const banded = candidatesAcrossStakeBands(set, totalStake(set.map((pool) => pool.stake)));

    // A count-based rule would have called the largest two established. By
    // stake, only the pool that actually dominates is.
    expect(banded.filter((entry) => entry.band === 'established')).toHaveLength(1);
    expect(banded[0].validator.stake).toBe('50');
  });

  it('puts most operators in the emerging band when stake is skewed', () => {
    const set = pools('1000', '400', '200', ...Array.from({ length: 40 }, () => '10'));
    const banded = candidatesAcrossStakeBands(set, totalStake(set.map((pool) => pool.stake)));
    const emerging = banded.filter((entry) => entry.band === 'emerging').length;
    expect(emerging / banded.length).toBeGreaterThan(0.8);
  });

  it('cuts on 50% and 80% of cumulative stake', () => {
    expect(bandForStakeShare(0n, 100n)).toBe('established');
    expect(bandForStakeShare(49n, 100n)).toBe('established');
    expect(bandForStakeShare(50n, 100n)).toBe('mid-sized');
    expect(bandForStakeShare(79n, 100n)).toBe('mid-sized');
    expect(bandForStakeShare(80n, 100n)).toBe('emerging');
    expect(bandForStakeShare(100n, 100n)).toBe('emerging');
  });

  it('does not divide by an empty validator set', () => {
    expect(bandForStakeShare(0n, 0n)).toBe('emerging');
    expect(candidatesAcrossStakeBands([], 0n)).toEqual([]);
  });
});

const validator = (overrides: Record<string, unknown> = {}) => ({
  account_id: 'small.poolv1.near',
  stake: '43000000000000000000000000000',
  num_produced_blocks: 0,
  num_expected_blocks: 0,
  num_produced_chunks: 0,
  num_expected_chunks: 0,
  ...overrides,
});

describe('validator health', () => {
  it('scores an endorsement-only chunk validator on its endorsements', () => {
    // Most pools on current mainnet look exactly like this: no blocks, no
    // chunks, tens of thousands of endorsements.
    const endorser = validator({ num_expected_endorsements: 48960, num_produced_endorsements: 48800 });
    expect(performancePercent(endorser)).toBeCloseTo(99.67, 1);
  });

  it('keeps small endorsement-only pools in discovery', () => {
    // The regression this guards: requiring num_expected_blocks > 0 removed
    // every validator that does not produce blocks — on mainnet that was 313
    // of 412 pools and everything below ~590k NEAR.
    const pools = [
      validator({ account_id: 'blockproducer.poolv1.near', stake: '9000000000000000000000000000000', num_expected_blocks: 100, num_produced_blocks: 100, num_expected_chunks: 900, num_produced_chunks: 895 }),
      validator({ account_id: 'tiny.poolv1.near', num_expected_endorsements: 48960, num_produced_endorsements: 48700 }),
    ];
    expect(healthyPoolsByStake(pools).map((pool) => pool.account_id)).toEqual([
      'blockproducer.poolv1.near',
      'tiny.poolv1.near',
    ]);
  });

  it('still drops genuinely underperforming and slashed pools', () => {
    const poor = validator({ account_id: 'poor.poolv1.near', num_expected_endorsements: 1000, num_produced_endorsements: 800 });
    const slashed = validator({ account_id: 'slashed.poolv1.near', is_slashed: true, num_expected_endorsements: 1000, num_produced_endorsements: 1000 });
    const idle = validator({ account_id: 'idle.poolv1.near' });
    expect(healthyPoolsByStake([poor, slashed, idle])).toEqual([]);
  });

  it('ignores accounts that are not staking pools', () => {
    const notAPool = validator({ account_id: 'someone.near', num_expected_endorsements: 100, num_produced_endorsements: 100 });
    expect(healthyPoolsByStake([notAPool])).toEqual([]);
  });
});

// The product signs real staking transactions from whatever this deck deals,
// so an unreachable or thin chain must produce a visible failure rather than
// plausible-looking numbers. These two tests exist to keep the demo fallback
// that used to live here from coming back.
describe('fetchValidatorFeed never invents a validator set', () => {
  const NEAR = 10n ** 24n;
  const pool = (id: string, stakeNear: bigint) => ({
    account_id: id,
    stake: (stakeNear * NEAR).toString(),
    num_produced_blocks: 100,
    num_expected_blocks: 100,
    num_produced_chunks: 100,
    num_expected_chunks: 100,
  });

  it('rejects when the validators RPC is unreachable', async () => {
    vi.spyOn(readOnlyNear.rpc, 'call').mockRejectedValue(new Error('mainnet unreachable'));
    await expect(fetchValidatorFeed()).rejects.toThrow('mainnet unreachable');
  });

  it('deals exactly the eligible pools the chain returned, however few', async () => {
    // 50/20/20/10: the largest alone passes the 33% capture line, so it is
    // excluded and three eligible pools remain — well under the four that the
    // old code treated as too thin to show.
    vi.spyOn(readOnlyNear.rpc, 'call').mockResolvedValue({
      epoch_start_height: 999_111_222,
      current_validators: [
        pool('biggest.pool.near', 50n),
        pool('second.pool.near', 20n),
        pool('third.pool.near', 20n),
        pool('fourth.pool.near', 10n),
      ],
    });

    const feed = await fetchValidatorFeed();

    expect(feed.epochStartHeight).toBe(999_111_222);
    expect([...feed.validators.map((validator) => validator.accountId)].sort()).toEqual([
      'fourth.pool.near', 'second.pool.near', 'third.pool.near',
    ]);
  });
});
