import { describe, expect, it } from 'vitest';
import { rankPoolMatches } from '@/lib/poolSearch';

// Largest stake first, the order fetchPoolAccountIds returns.
const POOLS = [
  'staked.poolv1.near',
  'figment.poolv1.near',
  'zolanear.pool.near',
  'nearstake.poolv1.near',
  'aurora.pool.near',
];

describe('rankPoolMatches', () => {
  it('offers the largest pools before anything is typed', () => {
    expect(rankPoolMatches(POOLS, '', 3)).toEqual(['staked.poolv1.near', 'figment.poolv1.near', 'zolanear.pool.near']);
  });

  // Every id contains ".pool", so a plain substring filter would rank the pool
  // being typed behind a dozen it matched only incidentally.
  it('puts a prefix match ahead of one in the middle of the id', () => {
    expect(rankPoolMatches(POOLS, 'near')[0]).toBe('nearstake.poolv1.near');
  });

  it('still offers mid-id matches, after the prefix ones', () => {
    expect(rankPoolMatches(POOLS, 'aurora')).toEqual(['aurora.pool.near']);
    expect(rankPoolMatches(POOLS, 'zola')).toEqual(['zolanear.pool.near']);
  });

  it('ignores case and surrounding space', () => {
    expect(rankPoolMatches(POOLS, '  ZOLA ')).toEqual(['zolanear.pool.near']);
  });

  it('caps the list', () => {
    expect(rankPoolMatches(POOLS, 'near', 2)).toHaveLength(2);
  });

  it('returns nothing for an account the set does not hold', () => {
    expect(rankPoolMatches(POOLS, 'not-a-validator.near')).toEqual([]);
  });

  it('survives an empty option list', () => {
    expect(rankPoolMatches([], 'anything')).toEqual([]);
  });
});
