import { PROFILE_API_BASE_URL } from '@/config';

export interface SharedMix {
  mixId: string;
  weights: Record<string, number>;
  createdAt: string;
  views: number;
}

export function mixSharingConfigured() {
  return Boolean(PROFILE_API_BASE_URL);
}

/** Publishes a weighted shortlist behind a short, unguessable-enough id. */
export async function createMix(weights: Record<string, number>): Promise<{ mixId: string; url: string }> {
  if (!PROFILE_API_BASE_URL) throw new Error('No profile service is configured, so mixes cannot be shared from this deployment.');
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${PROFILE_API_BASE_URL}/v1/mixes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weights }),
      signal: controller.signal,
    });
    const payload = await response.json() as { mixId?: string; url?: string; error?: string };
    if (!response.ok || !payload.mixId || !payload.url) {
      throw new Error(payload.error || `The mix could not be shared (HTTP ${response.status}).`);
    }
    return { mixId: payload.mixId, url: payload.url };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function fetchMix(mixId: string): Promise<SharedMix> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${PROFILE_API_BASE_URL}/v1/mixes/${encodeURIComponent(mixId)}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const payload = await response.json() as Partial<SharedMix> & { error?: string };
    if (!response.ok || payload.mixId !== mixId || !payload.weights) {
      throw new Error(payload.error || 'This mix link is broken or has been removed.');
    }
    return { mixId, weights: payload.weights, createdAt: payload.createdAt ?? '', views: payload.views ?? 0 };
  } finally {
    window.clearTimeout(timeoutId);
  }
}
