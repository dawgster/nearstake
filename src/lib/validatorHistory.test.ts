import { describe, expect, it, vi } from 'vitest';
import { getValidatorTrend, recordValidatorEpoch, updateCurrentEpochValidator } from '@/lib/validatorHistory';
import type { ValidatorFeed, ValidatorProfile } from '@/types';

const HISTORY_KEY = 'poolside:validator-epoch-history:v2';

const validator: ValidatorProfile = {
  accountId: 'steady.pool.near', stakeYocto: '100', stakeBand: 'emerging', rank: 10, uptime: 99,
  blocksProduced: 1, blocksExpected: 1, chunksProduced: 1, chunksExpected: 1,
  title: 'Steady', tagline: 'steady', bio: '', funFact: '', idealDelegator: '', accent: 'tomato', imagePosition: 0,
};

const feed = (epoch: number): ValidatorFeed => ({ validators: [validator], epochStartHeight: epoch, live: true });

describe('validator epoch history', () => {
  it('keeps one browser-observed sample per epoch and computes trends', () => {
    expect(recordValidatorEpoch(feed(1))).toBe(true);
    expect(recordValidatorEpoch(feed(1))).toBe(true);
    expect(updateCurrentEpochValidator(validator, 1)).toBe(true);
    recordValidatorEpoch(feed(2));
    updateCurrentEpochValidator({ ...validator, stakeYocto: '110', rank: 8, uptime: 99.5 }, 2);
    expect(getValidatorTrend(validator.accountId)).toMatchObject({ observedEpochs: 2, stakeChangePercent: 10, rankChange: 2, performanceChange: 0.5 });
  });

  it('opens an epoch empty and only records validators the user actually meets', () => {
    recordValidatorEpoch(feed(1));
    expect(getValidatorTrend(validator.accountId).observedEpochs).toBe(0);
    updateCurrentEpochValidator(validator, 1);
    expect(getValidatorTrend(validator.accountId).observedEpochs).toBe(1);
  });

  it('does not record a validator against an epoch that was never opened', () => {
    expect(updateCurrentEpochValidator(validator, 99)).toBe(false);
    expect(getValidatorTrend(validator.accountId).observedEpochs).toBe(0);
  });

  it('sheds the oldest epochs rather than failing silently when storage is full', () => {
    [1, 2, 3].forEach((epoch) => {
      recordValidatorEpoch(feed(epoch));
      updateCurrentEpochValidator(validator, epoch);
    });
    const full = localStorage.getItem(HISTORY_KEY) ?? '';
    expect(JSON.parse(full)).toHaveLength(3);

    // Cap writes below the current payload, the way a quota behaves once there
    // is no room left to grow.
    const ceiling = Math.floor(full.length * 0.75);
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.length > ceiling) throw new Error('QuotaExceededError');
      realSetItem.call(this, key, value);
    });

    // Succeeds by shedding older epochs instead of silently dropping the write.
    expect(recordValidatorEpoch(feed(4))).toBe(true);
    const kept = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as Array<{ epochStartHeight: number }>;
    expect(kept.length).toBeLessThan(4);
    expect(kept[0].epochStartHeight).toBe(4);
  });
});
