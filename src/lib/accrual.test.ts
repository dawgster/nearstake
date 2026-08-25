import { describe, expect, it } from 'vitest';
import { accruedYocto } from '@/lib/accrual';

const NEAR = 10n ** 24n;
const YEAR_MS = 31_536_000_000;

describe('accruedYocto', () => {
  it('accrues exactly base × APY over a year', () => {
    const base = 1000n * NEAR;
    expect(Number(accruedYocto(base, 5, YEAR_MS)) / Number(NEAR)).toBeCloseTo(50, 6);
  });

  it('scales linearly with time', () => {
    const base = 100n * NEAR;
    const year = accruedYocto(base, 4.6, YEAR_MS);
    const day = accruedYocto(base, 4.6, 24 * 60 * 60 * 1000);
    expect(Number(year) / Number(day)).toBeCloseTo(365, 1);
  });

  it('is zero for zero elapsed time and caps at a year of accrual', () => {
    const base = 100n * NEAR;
    expect(accruedYocto(base, 5, 0)).toBe(0n);
    expect(accruedYocto(base, 5, -5)).toBe(0n);
    expect(accruedYocto(base, 5, YEAR_MS * 10)).toBe(accruedYocto(base, 5, YEAR_MS));
  });

  it('keeps the base untouched — this only ever adds', () => {
    const base = 37n * NEAR + 42n;
    const accrued = accruedYocto(base, 12.34, 60 * 60 * 1000);
    expect(accrued).toBeGreaterThan(0n);
    expect(accrued).toBeLessThan(NEAR); // one hour of 12% on 37 NEAR is far below 1 NEAR
  });
});
