import { useEffect, useState } from 'react';
import { isLocalMediaUrl, resolveLocalMediaUrl } from '@/lib/localMedia';

/**
 * Resolves the local media store's `idb://` pseudo-URLs into renderable blob
 * object URLs. HTTPS URLs pass through unchanged, and so does an unresolved
 * key — a missing blob shows as a broken image, not a crash.
 */
export function useDisplayableMediaUrl(url: string | undefined) {
  const [displayable, setDisplayable] = useState(url);

  useEffect(() => {
    if (!url || !isLocalMediaUrl(url)) {
      setDisplayable(url);
      return undefined;
    }
    let cancelled = false;
    resolveLocalMediaUrl(url)
      .then((resolved) => {
        if (!cancelled) setDisplayable(resolved);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [url]);

  return displayable;
}
