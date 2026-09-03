import { PROFILE_API_BASE_URL } from '@/config';
import { fetchJson, sendBeacon } from '@/lib/http';

export type ProfileEventKind = 'view' | 'stake';

/**
 * Fire-and-forget analytics for shared profile links.
 *
 * Owners share their profile to attract delegators; these events tell them
 * whether that is working. The beacon is deliberately one-way: unauthenticated,
 * best-effort, never awaited by the UI, and silently skipped when no profile
 * service is configured. It counts a visit or a stake — it learns nothing
 * about the visitor that the URL does not already carry.
 */
export function recordProfileEvent(poolId: string, kind: ProfileEventKind) {
  if (!PROFILE_API_BASE_URL || typeof fetch !== 'function') return;
  const payload = JSON.stringify({
    poolId,
    kind,
    referrer: typeof document !== 'undefined' ? document.referrer || undefined : undefined,
  });
  // Analytics must never break the page it measures, timeouts included.
  sendBeacon(`${PROFILE_API_BASE_URL}/v1/profile-events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  });
}

export interface ProfileEventDay {
  date: string;
  view: number;
  stake: number;
}

export interface ProfileEventTotals {
  poolId: string;
  viewCount: number;
  stakeCount: number;
  /** Last 30 days of counts, ascending — the reach chart's data. */
  daily: ProfileEventDay[];
}

/**
 * The read side of the beacon: how a shared profile is doing. Undefined when
 * no service is configured or the answer is unusable — the studio treats that
 * as "no data", not as zero.
 */
export async function fetchProfileEventTotals(poolId: string): Promise<ProfileEventTotals | undefined> {
  if (!PROFILE_API_BASE_URL) return undefined;
  const payload = await fetchJson<{ poolId?: unknown; viewCount?: unknown; stakeCount?: unknown; daily?: unknown }>(
    `${PROFILE_API_BASE_URL}/v1/profile-events?poolId=${encodeURIComponent(poolId)}`,
    {
      timeoutMs: 5_000,
      init: { headers: { Accept: 'application/json' } },
      messageForStatus: (status) => `Profile service returned HTTP ${status}.`,
    },
  );
  if (payload.poolId !== poolId) throw new Error('Profile service returned another validator.');
  if (typeof payload.viewCount !== 'number' || typeof payload.stakeCount !== 'number') {
    throw new Error('Profile service returned an invalid event total.');
  }
  const daily = Array.isArray(payload.daily)
    ? payload.daily.filter((day): day is ProfileEventDay => {
        const record = day as ProfileEventDay;
        return typeof record?.date === 'string' && Number.isFinite(record?.view) && Number.isFinite(record?.stake);
      })
    : [];
  return { poolId, viewCount: payload.viewCount, stakeCount: payload.stakeCount, daily };
}
