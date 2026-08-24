import { PROTOCOL_BASE_APY_PERCENT } from '@/config';

/**
 * Estimated net APY after the pool's fee, scaled by how much of its assigned
 * duty the validator actually produced this epoch.
 *
 * This is a derivation from live on-chain figures (fee + performance) against
 * an approximate protocol yield — not a prediction and not a promise. The UI
 * always labels it as an estimate.
 */
export function netApyPercent({ feePercent, performancePercent }: {
  feePercent?: number;
  performancePercent: number;
}): number | undefined {
  if (feePercent === undefined) return undefined;
  const delegatorShare = (1 - Math.min(100, Math.max(0, feePercent)) / 100) * (Math.min(100, performancePercent) / 100);
  return PROTOCOL_BASE_APY_PERCENT * delegatorShare;
}

export function formatNetApy(apy: number | undefined) {
  return apy === undefined ? '—' : `${apy.toFixed(2)}%`;
}

export function formatFeeNote(feePercent: number | undefined) {
  return feePercent === undefined ? 'fee —' : `fee ${feePercent.toFixed(1)}%`;
}
