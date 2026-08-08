import { describe, expect, it } from 'vitest';
import { CREATOR_POOL_ID, SHORTLIST_MAX, SHORTLIST_TARGET } from '@/config';
import { addToShortlist, shortlistAtCapacity } from '@/lib/shortlist';

const pools = (count: number) => Array.from({ length: count }, (_, index) => `pool-${index}.near`);

describe('shortlist', () => {
  it('treats the ten-match target as a suggestion, not a limit', () => {
    const atTarget = pools(SHORTLIST_TARGET);
    const past = addToShortlist(atTarget, 'eleventh.near');
    expect(past).toHaveLength(SHORTLIST_TARGET + 1);
    expect(past.at(-1)).toBe('eleventh.near');
  });

  it('keeps accepting validators well beyond the target', () => {
    const grown = pools(40).reduce(addToShortlist, [] as string[]);
    expect(grown).toHaveLength(40);
    expect(shortlistAtCapacity(grown)).toBe(false);
  });

  it('needs no special case for the creator pool now that ten is not a cap', () => {
    const withCreator = addToShortlist(pools(SHORTLIST_TARGET), CREATOR_POOL_ID);
    expect(withCreator).toContain(CREATOR_POOL_ID);
    expect(addToShortlist(withCreator, 'another.near')).toHaveLength(SHORTLIST_TARGET + 2);
  });

  it('stops at the ceiling where whole-percentage weights break down', () => {
    const full = pools(SHORTLIST_MAX);
    expect(shortlistAtCapacity(full)).toBe(true);
    expect(addToShortlist(full, 'one-too-many.near')).toBe(full);
  });

  it('never adds the same validator twice', () => {
    const shortlist = [CREATOR_POOL_ID];
    expect(addToShortlist(shortlist, CREATOR_POOL_ID)).toBe(shortlist);
    expect(addToShortlist(shortlist, '')).toBe(shortlist);
  });
});
