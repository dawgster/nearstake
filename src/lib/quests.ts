import type { StakeBand } from '@/types';

export interface MixQuest {
  id: string;
  label: string;
  earned: boolean;
}

export interface MixQuestInput {
  weights: Record<string, number>;
  feeByPool: Record<string, number | undefined>;
  bandByPool: Record<string, StakeBand | undefined>;
}

/**
 * Delegator quests — the dating-app badges, earned by how a mix is built.
 * All computable from the mix itself plus data NearStake already shows; no
 * account, no tracking.
 */
export function computeMixQuests({ weights, feeByPool, bandByPool }: MixQuestInput): MixQuest[] {
  const entries = Object.entries(weights);
  const totalWeight = entries.reduce((sum, [, percent]) => sum + percent, 0);

  const emergingWeight = entries.reduce((sum, [poolId, percent]) => (
    bandByPool[poolId] === 'emerging' ? sum + percent : sum
  ), 0);

  const knownFees = entries.map(([poolId]) => feeByPool[poolId]).filter((fee): fee is number => fee !== undefined);
  const feeSkeptic = knownFees.length === entries.length && entries.length > 0 && knownFees.every((fee) => fee <= 10);

  return [
    {
      id: 'starter',
      label: 'First mix',
      earned: entries.length >= 1 && totalWeight >= 95,
    },
    {
      id: 'spread',
      label: 'Five-pool spread',
      earned: entries.length >= 5,
    },
    {
      id: 'long-tail',
      label: 'Long-tail supporter',
      earned: totalWeight > 0 && emergingWeight / totalWeight >= 0.5,
    },
    {
      id: 'fee-skeptic',
      label: 'Fee skeptic',
      earned: feeSkeptic,
    },
  ];
}
