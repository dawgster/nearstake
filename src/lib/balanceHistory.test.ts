import { describe, expect, it } from 'vitest';
import { dropLegacyBalanceHistory, getBalanceHistory, recordBalanceSnapshot } from '@/lib/balanceHistory';

describe('balance history', () => {
  it('upserts today rather than appending a second point for the same day', () => {
    recordBalanceSnapshot('a.near', '100');
    const series = recordBalanceSnapshot('a.near', '250');
    expect(series).toHaveLength(1);
    expect(series[0].totalYocto).toBe('250');
  });

  it('rejects a total that is not a yoctoNEAR integer', () => {
    recordBalanceSnapshot('b.near', '100');
    expect(recordBalanceSnapshot('b.near', '12.5')).toEqual(getBalanceHistory('b.near'));
    expect(getBalanceHistory('b.near')[0].totalYocto).toBe('100');
  });

  it('drops v1 snapshots, which were summed without the withdrawable bucket', () => {
    localStorage.setItem('nearstake:balance-history:v1', JSON.stringify({ 'a.near': [{ date: '2026-08-01', totalYocto: '1' }] }));
    dropLegacyBalanceHistory();
    expect(localStorage.getItem('nearstake:balance-history:v1')).toBeNull();
  });
});
