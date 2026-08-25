import { afterEach, describe, expect, it, vi } from 'vitest';

/** Reloads the module so the build-time base URL is picked up fresh. */
async function loadAnalytics(baseUrl: string | undefined) {
  vi.resetModules();
  if (baseUrl === undefined) {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', '');
  } else {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', baseUrl);
  }
  return import('@/lib/profileAnalytics');
}

describe('recordProfileEvent', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('posts a keepalive beacon and never reads the response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const { recordProfileEvent } = await loadAnalytics('https://profiles.nearstake.test');

    recordProfileEvent('aurora.poolv1.near', 'view');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, { method?: string; keepalive?: boolean; body?: string }];
    expect(url).toBe('https://profiles.nearstake.test/v1/profile-events');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body as string)).toMatchObject({
      poolId: 'aurora.poolv1.near',
      kind: 'view',
    });
  });

  it('is silent when no profile service is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { recordProfileEvent } = await loadAnalytics('');

    recordProfileEvent('aurora.poolv1.near', 'stake');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('swallows network failures instead of surfacing them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const { recordProfileEvent } = await loadAnalytics('https://profiles.nearstake.test');

    expect(() => recordProfileEvent('aurora.poolv1.near', 'stake')).not.toThrow();
    // The rejection handler keeps this from becoming an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('fetchProfileEventTotals', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads the aggregate for the requested pool', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ poolId: 'aurora.poolv1.near', viewCount: 12, stakeCount: 3 }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { fetchProfileEventTotals } = await loadAnalytics('https://profiles.nearstake.test');

    await expect(fetchProfileEventTotals('aurora.poolv1.near')).resolves.toEqual({
      poolId: 'aurora.poolv1.near',
      viewCount: 12,
      stakeCount: 3,
      daily: [],
    });
    expect(fetchMock.mock.calls[0][0]).toBe('https://profiles.nearstake.test/v1/profile-events?poolId=aurora.poolv1.near');
  });

  it('rejects a response for a different pool rather than showing foreign numbers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ poolId: 'someone-else.pool.near', viewCount: 99, stakeCount: 99 }),
    }));
    const { fetchProfileEventTotals } = await loadAnalytics('https://profiles.nearstake.test');

    await expect(fetchProfileEventTotals('aurora.poolv1.near')).rejects.toThrow(/another validator/i);
  });

  it('is undefined without a configured service — no data, never fake zeros', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { fetchProfileEventTotals } = await loadAnalytics('');

    await expect(fetchProfileEventTotals('aurora.poolv1.near')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
