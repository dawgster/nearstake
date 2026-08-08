export function totalStake(stakes: string[]): bigint {
  return stakes.reduce((sum, stake) => sum + BigInt(stake), 0n);
}

export const CAPTURE_THRESHOLD_PERCENT = 33;

export function validatorsToReachStakeShare(stakes: string[], targetBasisPoints = CAPTURE_THRESHOLD_PERCENT * 100): number {
  if (stakes.length === 0) return 0;
  if (!Number.isInteger(targetBasisPoints) || targetBasisPoints <= 0 || targetBasisPoints > 10000) {
    throw new Error('Target stake share must be between 1 and 10,000 basis points.');
  }

  const ranked = stakes.map(BigInt).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const total = ranked.reduce((sum, stake) => sum + stake, 0n);
  if (total === 0n) return 0;

  let cumulative = 0n;
  for (let index = 0; index < ranked.length; index += 1) {
    cumulative += ranked[index];
    if ((cumulative * 10000n) >= (total * BigInt(targetBasisPoints))) return index + 1;
  }
  return ranked.length;
}

export function stakeSharePercent(stake: string, networkTotal: bigint): number | undefined {
  if (networkTotal <= 0n) return undefined;
  const hundredthBasisPoints = (BigInt(stake) * 1000000n) / networkTotal;
  return Number(hundredthBasisPoints) / 10000;
}
