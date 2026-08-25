const MS_PER_YEAR = 31_536_000_000;
const NEAR = 10n ** 24n;

/**
 * Estimated accrued rewards since `elapsedMs`, in yoctoNEAR.
 *
 * Pure arithmetic on the estimate: base × APY × time. Floats are fine here —
 * the result feeds a display that shows at most ~9 decimals, far above where
 * float precision runs out — but the base stays exact bigint.
 */
export function accruedYocto(baseYocto: bigint, apyPercent: number, elapsedMs: number): bigint {
  if (elapsedMs <= 0) return 0n;
  const near = Number(baseYocto) / Number(NEAR);
  const accrued = near * (apyPercent / 100) * (Math.min(elapsedMs, MS_PER_YEAR) / MS_PER_YEAR);
  return BigInt(Math.round(accrued * Number(NEAR)));
}
