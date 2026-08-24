import { PROTOCOL_BASE_APY_PERCENT } from '@/config';

export interface NetApyInput {
  feePercent?: number;
  performancePercent: number;
  /** Gross annualized yield from rewards actually paid last epoch, when available. */
  rewardApyPercent?: number;
}

// The reward-to-stake ratio is computed as an exact bigint scaled by this
// factor before touching floating point, keeping full precision on values
// that would otherwise truncate badly.
export const RATIO_SCALE = 10n ** 12n;

/**
 * Annualize one validator's previous-epoch reward against its current stake.
 * Undefined when the RPC did not expose a reward for this validator or the
 * epoch duration could not be measured — never a guessed number.
 */
export function rewardApyPercent(
  rewardYocto: string | undefined,
  stakeYocto: string,
  epochsPerYear: number | undefined,
): number | undefined {
  if (epochsPerYear === undefined || !rewardYocto || !/^\d+$/.test(rewardYocto) || !/^\d+$/.test(stakeYocto)) {
    return undefined;
  }
  const stake = BigInt(stakeYocto);
  if (stake === 0n) return undefined;
  return Number(BigInt(rewardYocto) * RATIO_SCALE / stake) / 1e12 * epochsPerYear * 100;
}

/**
 * Estimated net APY after the pool's fee.
 *
 * Primary path: the gross yield implied by rewards the protocol actually paid
 * this validator last epoch (see `rewardApyPercent`) — real on-chain data, not
 * a network average. Fallback path when those rewards are unavailable (demo
 * snapshot, missing entry): an approximate protocol yield scaled by epoch
 * performance.
 *
 * Performance only scales the fallback path — rewards actually paid already
 * embody how much of its duty the validator produced, and scaling them again
 * would double-count.
 *
 * Either way this is a derivation from live figures — not a prediction and not
 * a promise. The UI always labels it as an estimate.
 */
export function netApyPercent({ feePercent, performancePercent, rewardApyPercent }: NetApyInput): number | undefined {
  if (feePercent === undefined) return undefined;
  const feeShare = 1 - Math.min(100, Math.max(0, feePercent)) / 100;

  if (rewardApyPercent !== undefined && rewardApyPercent >= 0) {
    return rewardApyPercent * feeShare;
  }

  return PROTOCOL_BASE_APY_PERCENT * feeShare * (Math.min(100, Math.max(0, performancePercent)) / 100);
}

export function formatNetApy(apy: number | undefined) {
  return apy === undefined ? '—' : `${apy.toFixed(2)}%`;
}

export function formatFeeNote(feePercent: number | undefined) {
  return feePercent === undefined ? 'fee —' : `fee ${feePercent.toFixed(1)}%`;
}
