import { useEffect, useState } from 'react';
import { VALIDATOR_HISTORY_API_BASE_URL } from '@/config';
import { fetchJson } from '@/lib/http';
import { formatFeePercent } from '@/lib/netApy';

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
    void fetchJson<{ changes?: PoolFeeChange[] }>(`${VALIDATOR_HISTORY_API_BASE_URL}/v1/fee-changes?limit=200`, {
      timeoutMs: 6_000,
      signal: controller.signal,
      init: { headers: { Accept: 'application/json' } },
    })
      .then((payload) => {
        if (cancelled || !Array.isArray(payload.changes)) return;
        const byPoolId: Record<string, PoolFeeChange> = {};
        for (const change of payload.changes) {
          if (!change?.poolId || byPoolId[change.poolId]) continue;
          byPoolId[change.poolId] = change;
        }
        setFeed({ byPoolId, recent: payload.changes });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  return feed;
}

/** True while a change is recent enough to warn about (two weeks). */
export function isFeeChangeRecent(change: PoolFeeChange | undefined, now = Date.now()): change is PoolFeeChange {
  return Boolean(change) && now - new Date(change!.at).getTime() < 14 * 24 * 60 * 60 * 1000;
}

/**
 * Recent, and actually visible once rounded to the one decimal fees are shown
 * at. The index has fired "fee 7.000000000000001% → 7%" from binary noise in a
 * cached reward fraction; it keeps 200 of those events, so old ones outlive the
 * fix on the service side. Never warn about a change you cannot render.
 */
export function isFeeChangeWorthShowing(change: PoolFeeChange | undefined, now = Date.now()): change is PoolFeeChange {
  return isFeeChangeRecent(change, now) && formatFeePercent(change.from) !== formatFeePercent(change.to);
}
