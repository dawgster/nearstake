import { PROFILE_API_BASE_URL } from '@/config';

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
  try {
    void fetch(`${PROFILE_API_BASE_URL}/v1/profile-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Analytics must never break the page it measures.
  }
}
