import { useEffect, useState } from 'react';
import { netApyPercent } from '@/lib/netApy';
import { fetchRewardApys, getPoolMetadata } from '@/lib/validators';

/**
 * Estimated net APY for arbitrary pools — the portfolio and control views deal
 * in positions the discovery feed may never have carded, so their fee and
 * reward data is fetched here instead of riding on a ValidatorProfile.
 *
 * Fees come through the shared pool-metadata cache; rewards ride one RPC read
 * cached per epoch. Pools that fail either lookup are simply absent from the
 * result rather than guessed.
 */
export function usePoolsNetApy(poolIds: string[]) {
  const key = [...new Set(poolIds)].sort().join(',');
  const [apyByPoolId, setApyByPoolId] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const ids = key.split(',');

    void (async () => {
      // Warm the metadata cache for every pool first; failures mean an
      // incompatible contract and simply leave that pool out.
      await Promise.all(ids.map(async (poolId) => {
        try {
          await getPoolMetadata(poolId);
        } catch {
          // Left out of the result below.
        }
      }));

      let rewardApys = new Map<string, number>();
      try {
        rewardApys = await fetchRewardApys();
      } catch {
        // Without rewards the base-rate fallback still applies per pool below.
      }

      if (cancelled) return;
      const next: Record<string, number> = {};
      await Promise.all(ids.map(async (poolId) => {
        let feePercent: number | undefined;
        try {
          feePercent = (await getPoolMetadata(poolId)).feePercent;
        } catch {
          return;
        }
        const apy = netApyPercent({ feePercent, performancePercent: 100, rewardApyPercent: rewardApys.get(poolId) });
        if (apy !== undefined) next[poolId] = apy;
      }));
      if (!cancelled) setApyByPoolId((current) => ({ ...current, ...next }));
    })();

    return () => { cancelled = true; };
  }, [key]);

  return apyByPoolId;
}
