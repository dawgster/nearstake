import { describe, expect, it } from 'vitest';
import { CREATOR_POOL_ID } from '@/config';
import { addToShortlist, shortlistLimit } from '@/lib/shortlist';

describe('shortlist limits', () => {
  const tenPools = Array.from({ length: 10 }, (_, index) => `pool-${index}.near`);

  it('keeps the ordinary shortlist capped at ten', () => {
    expect(shortlistLimit(tenPools)).toBe(10);
    expect(addToShortlist(tenPools, 'one-too-many.near')).toBe(tenPools);
  });

  it('allows the creator pool to turn a full shortlist up to eleven', () => {
    const eleven = addToShortlist(tenPools, CREATOR_POOL_ID);
    expect(eleven).toHaveLength(11);
    expect(eleven.at(-1)).toBe(CREATOR_POOL_ID);
    expect(shortlistLimit(eleven)).toBe(11);
  });

  it('reserves slot eleven for a shortlist that includes the creator pool', () => {
    const ninePlusCreator = [...tenPools.slice(0, 9), CREATOR_POOL_ID];
    expect(addToShortlist(ninePlusCreator, 'eleventh.near')).toHaveLength(11);
    expect(addToShortlist([...ninePlusCreator, 'eleventh.near'], 'twelfth.near')).toHaveLength(11);
  });

  it('does not add the same creator pool twice', () => {
    const shortlist = [CREATOR_POOL_ID];
    expect(addToShortlist(shortlist, CREATOR_POOL_ID)).toBe(shortlist);
  });
});
