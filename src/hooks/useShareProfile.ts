import { useCallback, useEffect, useState } from 'react';

export type ShareLabel = 'Share' | 'Copied';

/**
 * Shares a validator's public profile link: native share sheet when one
 * exists, clipboard copy otherwise, opening the URL as a last resort when the
 * clipboard is blocked (insecure context, permission denied).
 */
export function useShareProfile(accountId: string | undefined) {
  const [label, setLabel] = useState<ShareLabel>('Share');

  useEffect(() => {
    setLabel('Share');
  }, [accountId]);

  const share = useCallback(async () => {
    if (!accountId) return;
    const url = `${window.location.origin}/validator/${encodeURIComponent(accountId)}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `${accountId} on NearStake`, url });
        return;
      } catch {
        // A dismissed native sheet falls through to the clipboard.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setLabel('Copied');
      window.setTimeout(() => setLabel('Share'), 2_000);
    } catch {
      window.open(url, '_blank');
    }
  }, [accountId]);

  return { label, share };
}
