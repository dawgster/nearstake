import { FALLBACK_NETWORK_GROSS_APY_PERCENT, MAX_INFLATION_RATE_PERCENT } from '@/config';

export interface NetApyInput {
  feePercent?: number;
  performancePercent: number;
  /** Gross annualized yield from rewards actually paid last epoch, when available. */
  grossApyPercent?: number;
}

// Ratios are computed as exact bigints scaled by this factor before touching
// floating point, keeping full precision on values that would otherwise
// truncate badly.
export const RATIO_SCALE = 10n ** 12n;

/**
 * Annualize one epoch's paid reward against stake, using a measured
 * epochs-per-year figure.
 *
 * Retained only for the indexed history, whose samples record this validator's
 * reward and stake but not the network totals or supply for the same epoch —
 * so `grossApyPercent` cannot be used there. It carries the epoch-length
 * sensitivity described below; for the current epoch, prefer `grossApyPercent`.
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

export interface GrossApyInput {
  /** Reward this validator was paid for the epoch, in yoctoNEAR. */
  rewardYocto: string | undefined;
  /** This validator's current stake, in yoctoNEAR. */
  stakeYocto: string;
  /** Reward paid to every validator for the same epoch, in yoctoNEAR. */
  totalRewardYocto: bigint;
  /** Total NEAR supply, in yoctoNEAR. */
  totalSupplyYocto: bigint;
}

/**
 * One validator's gross annual yield, derived from the protocol's issuance rate
 * rather than from a measured epoch length.
 *
 *   gross = MAX_INFLATION × supply × reward_i / (stake_i × totalReward)
 *
 * which is the network's yield, `MAX_INFLATION × supply / totalStaked`, scaled
 * by how this validator's reward-per-staked-NEAR compares with the network's.
 * The total staked cancels out of that product, so it is not needed at all.
 *
 * The previous version annualized a single epoch's reward with a measured
 * epochs-per-year figure. Two problems, both real:
 *
 * 1. Epoch length is not stable. Two consecutive epochs measured 8.32h and
 *    7.53h — a 10.5% swing — so the same reward produced APYs 10% apart
 *    depending on when the page was loaded.
 * 2. It measured the wrong epoch. `validator_reward_paid_prev_epoch` is paid
 *    for the epoch *before* the one ending at `epoch_start_height`, but the
 *    duration was measured from the one ending there. Supply growth proves the
 *    alignment: over the epoch ending at epoch_start, supply grew 29,275 NEAR
 *    while the reported reward was 27,804 — and since supply only grows by
 *    minting, a reward smaller than the growth cannot belong to that epoch.
 *    Against the preceding epoch the figures reconcile at 99.1% of the cap,
 *    with the 244 NEAR difference accounted for by burnt gas.
 *
 * Together those understated every APY in the product by about 9.5%.
 *
 * Every input here comes from one `validators` call plus one block header, and
 * none of them is a duration, so the result no longer moves with block time.
 */
export function grossApyPercent({
  rewardYocto,
  stakeYocto,
  totalRewardYocto,
  totalSupplyYocto,
}: GrossApyInput): number | undefined {
  if (!rewardYocto || !/^\d+$/.test(rewardYocto) || !/^\d+$/.test(stakeYocto)) return undefined;
  const stake = BigInt(stakeYocto);
  const reward = BigInt(rewardYocto);
  if (stake === 0n || totalRewardYocto === 0n || totalSupplyYocto === 0n) return undefined;

  // reward × supply / (stake × totalReward), scaled to keep precision.
  const ratio = Number((reward * totalSupplyYocto * RATIO_SCALE) / (stake * totalRewardYocto)) / 1e12;
  if (!Number.isFinite(ratio) || ratio < 0) return undefined;
  return MAX_INFLATION_RATE_PERCENT * ratio;
}

/**
 * Estimated net APY after the pool's fee.
 *
 * Primary path: the gross yield implied by rewards the protocol actually paid
 * this validator, measured against the network — real on-chain data, not a
 * network average. Fallback path when those rewards are unavailable (demo
 * snapshot, missing entry): the network-wide issuance rate scaled by epoch
 * performance.
 *
 * Performance only scales the fallback path — rewards actually paid already
 * embody how much of its duty the validator produced, and scaling them again
 * would double-count.
 *
 * Either way this is a derivation from live figures — not a prediction and not
 * a promise. The UI always labels it as an estimate.
 */
export function netApyPercent({ feePercent, performancePercent, grossApyPercent: gross }: NetApyInput): number | undefined {
  if (feePercent === undefined) return undefined;
  const feeShare = 1 - Math.min(100, Math.max(0, feePercent)) / 100;

  if (gross !== undefined && gross >= 0) {
    return gross * feeShare;
  }

  // Without this validator's own reward, the best available statement is the
  // network's yield. Note this is NOT the inflation rate: issuance is a share
  // of total supply but is paid only to stakers, so the yield on staked NEAR is
  // that rate divided by the staked share. Using 2.5% here would understate by
  // roughly half.
  return FALLBACK_NETWORK_GROSS_APY_PERCENT * feeShare * (Math.min(100, Math.max(0, performancePercent)) / 100);
}

export function formatNetApy(apy: number | undefined) {
  return apy === undefined ? '—' : `${apy.toFixed(2)}%`;
}

/**
 * One decimal, everywhere a fee is shown. A reward fee arrives as a fraction
 * and `numerator / denominator * 100` is not exact in binary — 7/100 is
 * 7.000000000000001 — so nothing may print a fee percentage raw.
 */
export function formatFeePercent(feePercent: number) {
  return `${feePercent.toFixed(1)}%`;
}

export function formatFeeNote(feePercent: number | undefined) {
  return feePercent === undefined ? 'fee —' : `fee ${formatFeePercent(feePercent)}`;
}
