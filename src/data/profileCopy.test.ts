import { describe, expect, it } from 'vitest';
import { profileCopyFor } from '@/data/profileCopy';

describe('validator personality', () => {
  it('is stable for an account across sessions, whatever the deck order', () => {
    // The regression this guards: personality used to be seeded partly by deck
    // position, so a reshuffle changed a validator's title, accent and crop.
    const first = profileCopyFor('aurora.poolv1.near');
    const second = profileCopyFor('aurora.poolv1.near');
    expect(second).toEqual(first);
  });

  it('distinguishes different accounts', () => {
    const accounts = ['aurora.poolv1.near', 'zavodil.poolv1.near', 'liver.pool.near', 'figment.poolv1.near'];
    const copies = accounts.map((account) => profileCopyFor(account));
    expect(new Set(copies.map((copy) => JSON.stringify(copy))).size).toBeGreaterThan(1);
  });

  it('always produces a usable accent and image crop', () => {
    const accents = new Set(['tomato', 'cobalt', 'moss', 'saffron']);
    ['a.pool.near', 'bb.pool.near', 'ccc.poolv1.near', 'x-y-z.pool.near'].forEach((account) => {
      const copy = profileCopyFor(account);
      expect(accents.has(copy.accent)).toBe(true);
      expect(copy.imagePosition).toBeGreaterThanOrEqual(0);
      expect(copy.imagePosition).toBeLessThan(4);
      expect(copy.title).toBeTruthy();
      expect(copy.tagline).toBeTruthy();
    });
  });
});
