import { PROFILE_API_BASE_URL } from '@/config';
import { fetchJson } from '@/lib/http';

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
  const payload = await fetchJson<{ mixId?: string; url?: string; error?: string }>(`${PROFILE_API_BASE_URL}/v1/mixes`, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weights }),
    },
    messageForStatus: (status, body) => (body as { error?: string } | undefined)?.error
      || `The mix could not be shared (HTTP ${status}).`,
  });
  if (!payload.mixId || !payload.url) throw new Error(payload.error || 'The mix could not be shared.');
  return { mixId: payload.mixId, url: payload.url };
}

export async function fetchMix(mixId: string): Promise<SharedMix> {
  const payload = await fetchJson<Partial<SharedMix> & { error?: string }>(
    `${PROFILE_API_BASE_URL}/v1/mixes/${encodeURIComponent(mixId)}`,
    {
      init: { headers: { Accept: 'application/json' } },
      messageForStatus: (_status, body) => (body as { error?: string } | undefined)?.error
        || 'This mix link is broken or has been removed.',
    },
  );
  if (payload.mixId !== mixId || !payload.weights) {
    throw new Error(payload.error || 'This mix link is broken or has been removed.');
  }
  return { mixId, weights: payload.weights, createdAt: payload.createdAt ?? '', views: payload.views ?? 0 };
}
