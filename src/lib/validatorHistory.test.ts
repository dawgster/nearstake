import { describe, expect, it } from 'vitest';
import { getValidatorTrend, recordValidatorEpoch } from '@/lib/validatorHistory';
import type { ValidatorFeed, ValidatorProfile } from '@/types';

const validator: ValidatorProfile = {
  accountId: 'steady.pool.near', stakeYocto: '100', stakeBand: 'emerging', rank: 10, uptime: 99,
  blocksProduced: 1, blocksExpected: 1, chunksProduced: 1, chunksExpected: 1,
  title: 'Steady', tagline: 'steady', bio: '', funFact: '', idealDelegator: '', accent: 'tomato', imagePosition: 0,
};

describe('validator epoch history', () => {
  it('keeps one browser-observed sample per epoch and computes trends', () => {
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) } });
    const feed = (epoch: number, profile: ValidatorProfile): ValidatorFeed => ({ validators: [profile], epochStartHeight: epoch, live: true });
    expect(recordValidatorEpoch(feed(1, validator))).toBe(true);
    expect(recordValidatorEpoch(feed(1, validator))).toBe(true);
    recordValidatorEpoch(feed(2, { ...validator, stakeYocto: '110', rank: 8, uptime: 99.5 }));
    expect(getValidatorTrend(validator.accountId)).toMatchObject({ observedEpochs: 2, stakeChangePercent: 10, rankChange: 2, performanceChange: 0.5 });
  });
});
