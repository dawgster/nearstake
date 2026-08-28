import { describe, expect, it } from 'vitest';
import { alertDetail, alertLabel, alertSeverityClass, isAlertRecent, mostSevereByPool, type PoolAlert } from './usePoolAlerts';

const NOW = Date.parse('2026-08-28T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

const alert = (overrides: Partial<PoolAlert> & Pick<PoolAlert, 'kind'>): PoolAlert => ({
  poolId: 'a.pool.near',
  epochStartHeight: 1000,
  at: daysAgo(1),
  ...overrides,
});

describe('isAlertRecent', () => {
  it('holds a badge for two weeks and then lets it go', () => {
    expect(isAlertRecent(alert({ kind: 'fee', at: daysAgo(13) }), NOW)).toBe(true);
    expect(isAlertRecent(alert({ kind: 'fee', at: daysAgo(15) }), NOW)).toBe(false);
    expect(isAlertRecent(undefined, NOW)).toBe(false);
  });

  it('rejects an unparseable timestamp rather than treating it as now', () => {
    expect(isAlertRecent(alert({ kind: 'fee', at: 'not a date' }), NOW)).toBe(false);
  });
});

describe('mostSevereByPool', () => {
  it('shows the worst thing that happened, not the latest', () => {
    const byPool = mostSevereByPool([
      alert({ kind: 'fee', at: daysAgo(1) }),
      alert({ kind: 'slashed', at: daysAgo(9) }),
      alert({ kind: 'performance', at: daysAgo(3) }),
    ], NOW);
    expect(byPool['a.pool.near'].kind).toBe('slashed');
  });

  it('breaks a tie within one kind by recency', () => {
    const byPool = mostSevereByPool([
      alert({ kind: 'fee', at: daysAgo(6), to: 5 }),
      alert({ kind: 'fee', at: daysAgo(2), to: 9 }),
    ], NOW);
    expect(byPool['a.pool.near'].to).toBe(9);
  });

  it('keeps pools apart and drops what has aged out', () => {
    const byPool = mostSevereByPool([
      alert({ kind: 'fee', poolId: 'a.pool.near' }),
      alert({ kind: 'slashed', poolId: 'b.pool.near' }),
      alert({ kind: 'slashed', poolId: 'c.pool.near', at: daysAgo(40) }),
    ], NOW);
    expect(byPool['a.pool.near'].kind).toBe('fee');
    expect(byPool['b.pool.near'].kind).toBe('slashed');
    expect(byPool['c.pool.near']).toBeUndefined();
  });
});

describe('alert copy', () => {
  it('labels and explains every kind, and never returns an empty string', () => {
    const kinds: PoolAlert['kind'][] = ['slashed', 'left-set', 'capture', 'performance', 'fee'];
    for (const kind of kinds) {
      const value = alert({ kind, from: 99, to: 91 });
      expect(alertLabel(value).length).toBeGreaterThan(0);
      expect(alertDetail(value)).toContain((1000).toLocaleString());
    }
  });

  it('grades a dead stake above a weakened thesis above a price change', () => {
    expect(alertSeverityClass(alert({ kind: 'slashed' }))).toBe('high');
    expect(alertSeverityClass(alert({ kind: 'left-set' }))).toBe('high');
    expect(alertSeverityClass(alert({ kind: 'capture' }))).toBe('medium');
    expect(alertSeverityClass(alert({ kind: 'performance' }))).toBe('medium');
    expect(alertSeverityClass(alert({ kind: 'fee' }))).toBe('low');
  });
});
