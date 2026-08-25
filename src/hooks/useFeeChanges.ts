import { useEffect, useState } from 'react';
import { VALIDATOR_HISTORY_API_BASE_URL } from '@/config';

export interface PoolFeeChange {
  poolId: string;
  epochStartHeight: number;
  from: number;
  to: number;
  at: string;
}

export interface FeeChangeFeed {
  byPoolId: Record<string, PoolFeeChange>;
  recent: PoolFeeChange[];
}

const EMPTY: FeeChangeFeed = { byPoolId: {}, recent: [] };

/**
 * The fee-change radar: most recent detected fee change per pool, straight
 * from the history index's per-epoch fee reads. Empty when no service is
 * configured — the radar is silent, not alarmist.
 */
export function useFeeChanges(): FeeChangeFeed {
  const [feed, setFeed] = useState<FeeChangeFeed>(EMPTY);

  useEffect(() => {
    if (!VALIDATOR_HISTORY_API_BASE_URL) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6_000);
    void fetch(`${VALIDATOR_HISTORY_API_BASE_URL}/v1/fee-changes?limit=200`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((payload: { changes?: PoolFeeChange[] }) => {
        if (cancelled || !Array.isArray(payload.changes)) return;
        const byPoolId: Record<string, PoolFeeChange> = {};
        for (const change of payload.changes) {
          if (!change?.poolId || byPoolId[change.poolId]) continue;
          byPoolId[change.poolId] = change;
        }
        setFeed({ byPoolId, recent: payload.changes });
      })
      .catch(() => undefined)
      .finally(() => clearTimeout(timeoutId));
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, []);

  return feed;
}

/** True while a change is recent enough to warn about (two weeks). */
export function isFeeChangeRecent(change: PoolFeeChange | undefined, now = Date.now()): change is PoolFeeChange {
  return Boolean(change) && now - new Date(change!.at).getTime() < 14 * 24 * 60 * 60 * 1000;
}
