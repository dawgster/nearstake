import { describe, expect, it } from 'vitest';
import { bandForStakeShare, candidatesAcrossStakeBands, excludeCaptureCoalition, orderCandidatesAcrossStakeBands } from './validators';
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
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'mid-sized')).toHaveLength(2);
    expect(ordered.slice(0, 10).filter((candidate) => candidate.band === 'emerging')).toHaveLength(7);
  });

  it('gives the long tail seven of every ten cards', () => {
    const input = [
      ...candidates('established', 20),
      ...candidates('mid-sized', 20),
      ...candidates('emerging', 30),
    ];
    // Three full waves of ten.
    const firstThirty = orderCandidatesAcrossStakeBands(input).slice(0, 30);
    expect(firstThirty.filter((candidate) => candidate.band === 'emerging')).toHaveLength(21);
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

  it('splits on thirds of stake rather than thirds of the validator count', () => {
    // One pool holds half the stake; the remaining nine share the rest.
    const set = pools('50', ...Array.from({ length: 9 }, () => '5'));
    const banded = candidatesAcrossStakeBands(set, totalStake(set.map((pool) => pool.stake)));

    // A rank split would have called the top 20% established. By stake, only
    // the single dominant pool is.
    expect(banded.filter((entry) => entry.band === 'established')).toHaveLength(1);
    expect(banded.filter((entry) => entry.band === 'emerging').length).toBeGreaterThan(4);
  });

  it('puts most operators in the emerging band when stake is skewed', () => {
    const set = pools('1000', '400', '200', ...Array.from({ length: 40 }, () => '10'));
    const banded = candidatesAcrossStakeBands(set, totalStake(set.map((pool) => pool.stake)));
    const emerging = banded.filter((entry) => entry.band === 'emerging').length;
    expect(emerging / banded.length).toBeGreaterThan(0.8);
  });

  it('classifies by the stake sitting above a pool', () => {
    expect(bandForStakeShare(0n, 300n)).toBe('established');
    expect(bandForStakeShare(99n, 300n)).toBe('established');
    expect(bandForStakeShare(100n, 300n)).toBe('mid-sized');
    expect(bandForStakeShare(199n, 300n)).toBe('mid-sized');
    expect(bandForStakeShare(200n, 300n)).toBe('emerging');
  });

  it('does not divide by an empty validator set', () => {
    expect(bandForStakeShare(0n, 0n)).toBe('emerging');
    expect(candidatesAcrossStakeBands([], 0n)).toEqual([]);
  });
});
