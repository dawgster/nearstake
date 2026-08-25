import { useEffect, useState } from 'react';
import { VALIDATOR_HISTORY_API_BASE_URL } from '@/config';
import type { ValidatorEpochSample } from '@/lib/validatorHistory';

/**
 * Indexed epoch samples for a set of pools, straight from the history service.
 * Pools the index does not know (or no service) are simply absent, and the
 * caller decides what "no history" renders as.
 */
export function usePoolsHistory(poolIds: string[], limit = 30) {
  const key = [...new Set(poolIds)].sort().join(',');
  const [historyByPoolId, setHistoryByPoolId] = useState<Record<string, ValidatorEpochSample[]>>({});

  useEffect(() => {
    if (!key || !VALIDATOR_HISTORY_API_BASE_URL) return undefined;
    let cancelled = false;
    void Promise.all(key.split(',').map(async (poolId) => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6_000);
        const response = await fetch(
          `${VALIDATOR_HISTORY_API_BASE_URL}/v1/validators/${encodeURIComponent(poolId)}/history?limit=${limit}`,
          { headers: { Accept: 'application/json' }, signal: controller.signal },
        );
        clearTimeout(timeoutId);
        if (!response.ok) return;
        const payload = await response.json() as { accountId?: string; samples?: ValidatorEpochSample[] };
        if (payload.accountId !== poolId || !Array.isArray(payload.samples) || payload.samples.length === 0) return;
        return [poolId, payload.samples] as const;
      } catch {
        return undefined;
      }
    })).then((entries) => {
      if (cancelled) return;
      const next: Record<string, ValidatorEpochSample[]> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      setHistoryByPoolId(next);
    });
    return () => { cancelled = true; };
  }, [key, limit]);

  return historyByPoolId;
}
