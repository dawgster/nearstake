import { afterEach, describe, expect, it, vi } from 'vitest';
import { migratePoolsideStorage } from '@/lib/storageMigration';
import { listOperations } from '@/lib/operations';
import { readSession } from '@/lib/session';

const OLD = {
  operations: 'poolside:operations:v2',
  targets: 'poolside:portfolio-targets:v1',
  profiles: 'poolside:validator-profiles:v1',
  session: 'poolside:discovery-session:v1',
} as const;

const NEW = {
  operations: 'nearstake:operations:v2',
  targets: 'nearstake:portfolio-targets:v1',
  profiles: 'nearstake:validator-profiles:v1',
  session: 'nearstake:discovery-session:v1',
} as const;

const operationRecord = {
  version: 2,
  operationId: 'abc',
  kind: 'direct-stake',
  signerId: 'kuba.near',
  summary: 'Stake 100 NEAR across 3 validators',
  status: 'finalized',
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  receipts: [],
};

describe('poolside → nearstake storage migration', () => {
  afterEach(() => vi.restoreAllMocks());

  it('carries every renamed key across and removes the old one', () => {
    Object.values(OLD).forEach((key) => localStorage.setItem(key, `["${key}"]`));

    expect(migratePoolsideStorage()).toBe(4);

    Object.entries(NEW).forEach(([name, key]) => {
      expect(localStorage.getItem(key)).toBe(`["${OLD[name as keyof typeof OLD]}"]`);
    });
    Object.values(OLD).forEach((key) => expect(localStorage.getItem(key)).toBeNull());
  });

  it('keeps the activity ledger readable through the rename', () => {
    localStorage.setItem(OLD.operations, JSON.stringify([operationRecord]));

    migratePoolsideStorage();

    expect(listOperations('kuba.near')).toHaveLength(1);
    expect(listOperations('kuba.near')[0].summary).toBe(operationRecord.summary);
  });

  it('keeps an in-progress shortlist through the rename', () => {
    localStorage.setItem(OLD.session, JSON.stringify({
      version: 1,
      likedIds: ['a.pool.near', 'b.pool.near'],
      currentIndex: 4,
      passed: 2,
      view: 'discover',
      deckOrder: ['a.pool.near', 'b.pool.near'],
      epochStartHeight: 1,
      savedAt: new Date().toISOString(),
    }));

    migratePoolsideStorage();

    expect(readSession()?.likedIds).toEqual(['a.pool.near', 'b.pool.near']);
  });

  it('never clobbers data already written under the new name', () => {
    localStorage.setItem(OLD.operations, '["old"]');
    localStorage.setItem(NEW.operations, '["current"]');

    expect(migratePoolsideStorage()).toBe(0);

    expect(localStorage.getItem(NEW.operations)).toBe('["current"]');
    // The stale key is still cleared, so the migration does not run forever.
    expect(localStorage.getItem(OLD.operations)).toBeNull();
  });

  it('is idempotent across repeated boots', () => {
    localStorage.setItem(OLD.operations, '["once"]');

    expect(migratePoolsideStorage()).toBe(1);
    expect(migratePoolsideStorage()).toBe(0);
    expect(migratePoolsideStorage()).toBe(0);
    expect(localStorage.getItem(NEW.operations)).toBe('["once"]');
  });

  it('does nothing when there is nothing to migrate', () => {
    expect(migratePoolsideStorage()).toBe(0);
  });

  it('does not fail a page load when storage refuses writes', () => {
    localStorage.setItem(OLD.operations, '["blocked"]');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => migratePoolsideStorage()).not.toThrow();
  });
});
