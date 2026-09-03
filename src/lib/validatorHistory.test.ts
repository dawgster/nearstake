import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropLegacyLocalHistory, trendFromSamples, type ValidatorEpochSample } from '@/lib/validatorHistory';

const sample = (epochStartHeight: number, overrides: Partial<ValidatorEpochSample> = {}): ValidatorEpochSample => ({
  epochStartHeight,
  capturedAt: new Date(Date.UTC(2026, 0, epochStartHeight)).toISOString(),
  stakeYocto: '100',
  rank: 10,
  performancePercent: 99,
  ...overrides,
});

describe('trendFromSamples', () => {
  it('measures change between the oldest and newest indexed epoch', () => {
    const trend = trendFromSamples([
      sample(1),
      sample(2, { stakeYocto: '110', rank: 8, performancePercent: 99.5 }),
    ]);
    expect(trend).toMatchObject({
      observedEpochs: 2,
      stakeChangePercent: 10,
      rankChange: 2,
      performanceChange: 0.5,
    });
  });

  it('orders by epoch height regardless of the order the service returned', () => {
    const trend = trendFromSamples([
      sample(3, { stakeYocto: '120' }),
      sample(1, { stakeYocto: '100' }),
      sample(2, { stakeYocto: '110' }),
    ]);
    expect(trend.samples.map((item) => item.epochStartHeight)).toEqual([1, 2, 3]);
    expect(trend.stakeChangePercent).toBe(20);
  });

  it('reports no trend from a single epoch', () => {
    const trend = trendFromSamples([sample(1)]);
    expect(trend.observedEpochs).toBe(1);
    expect(trend.performanceChange).toBe(0);
  });

  it('reports nothing at all from an empty index', () => {
    expect(trendFromSamples([])).toEqual({ samples: [], observedEpochs: 0, netApyWindows: [] });
  });

  it('does not divide by a zero starting stake', () => {
    const trend = trendFromSamples([sample(1, { stakeYocto: '0' }), sample(2, { stakeYocto: '500' })]);
    expect(trend.stakeChangePercent).toBeUndefined();
  });

  it('keeps full precision on stake values far beyond Number range', () => {
    const trend = trendFromSamples([
      sample(1, { stakeYocto: '30000000000000000000000000000000' }),
      sample(2, { stakeYocto: '45000000000000000000000000000000' }),
    ]);
    expect(trend.stakeChangePercent).toBe(50);
  });

  it('tracks net APY change across the 7-day, 30-day and full windows', () => {
    const trend = trendFromSamples([
      sample(1, { feePercent: 10 }), // Jan 1
      sample(2, { feePercent: 8 }), // Jan 2 — baseline for the 7-day window
      sample(9, { feePercent: 5 }), // Jan 9 — newest sample
    ]);
    expect(trend.netApyWindows.map((entry) => entry.label)).toEqual(['7-day', '30-day', 'All indexed']);

    const base = 5.25;
    const apy = (feePercent: number) => base * (1 - feePercent / 100);
    // The 7-day window opens on Jan 2, so its baseline is Jan 2's sample.
    expect(trend.netApyWindows[0].change).toBeCloseTo(apy(5) * .99 - apy(8) * .99);
    // The 30-day window opens in December; nothing indexed reaches that far back.
    expect(trend.netApyWindows[1].change).toBeUndefined();
    // The full window always compares the oldest and newest indexed epochs.
    expect(trend.netApyWindows[2].change).toBeCloseTo(apy(5) * .99 - apy(10) * .99);
  });

  it('reports an undefined net APY change when fees were not indexed', () => {
    const trend = trendFromSamples([sample(1), sample(2, { feePercent: 5 })]);
    expect(trend.netApyWindows.every((entry) => entry.change === undefined)).toBe(true);
  });

  it('annualizes indexed rewards when a measured epochs-per-year is supplied', () => {
    const trend = trendFromSamples([
      sample(1, { stakeYocto: '100000', rewardYocto: '4', feePercent: 10 }),
      sample(9, { stakeYocto: '100000', rewardYocto: '6', feePercent: 10 }), // newest, Jan 9
    ], { epochsPerYear: 1000 });
    // Rewards dominate: (6e-5 - 4e-5) of stake per epoch over 1000 epochs = 2pp.
    expect(trend.netApyWindows[2].change).toBeCloseTo(2);
  });

  it('falls back to the base-rate estimate when rewards lack a measured year', () => {
    const trend = trendFromSamples([
      sample(1, { stakeYocto: '100000', rewardYocto: '4', feePercent: 0 }),
      sample(9, { stakeYocto: '100000', rewardYocto: '6', feePercent: 0 }),
    ]);
    // No epochsPerYear: rewards are unusable, so both endpoints fall back to
    // the same base rate and the full window reads as flat rather than wrong.
    expect(trend.netApyWindows[2].change).toBeCloseTo(0);
  });

  it('drops samples whose reward field is not an exact integer string', async () => {
    const fetchMock = mockJson({
      accountId: 'aurora.poolv1.near',
      samples: [
        { ...sample(1, { feePercent: 5 }), rewardYocto: '1.5' },
        sample(2, { feePercent: 5, rewardYocto: '40000' }),
      ],
    });
    vi.stubGlobal('fetch', fetchMock);
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);

    const trend = await fetchValidatorTrend('aurora.poolv1.near');
    // The malformed first sample is dropped entirely; one epoch remains.
    expect(trend?.observedEpochs).toBe(1);
  });
});

const HISTORY_API = 'https://history.nearstake.test';

/** Reloads the module so the build-time base URL is picked up fresh. */
async function loadClient(baseUrl: string) {
  vi.resetModules();
  vi.stubEnv('VITE_VALIDATOR_HISTORY_API_BASE_URL', baseUrl);
  return import('@/lib/validatorHistory');
}

function mockJson(body: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({ ok, status, json: async () => body });
}

describe('fetchValidatorTrend', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('resolves undefined when no history service is configured', async () => {
    const { fetchValidatorTrend, validatorHistoryConfigured } = await loadClient('');
    expect(validatorHistoryConfigured()).toBe(false);
    await expect(fetchValidatorTrend('aurora.poolv1.near')).resolves.toBeUndefined();
  });

  it('requests the validator’s history and derives a trend', async () => {
    const fetchMock = mockJson({
      accountId: 'aurora.poolv1.near',
      samples: [sample(1), sample(2, { stakeYocto: '110', rank: 8 })],
    });
    vi.stubGlobal('fetch', fetchMock);

    const { fetchValidatorTrend, validatorHistoryConfigured } = await loadClient(HISTORY_API);
    expect(validatorHistoryConfigured()).toBe(true);

    const trend = await fetchValidatorTrend('aurora.poolv1.near');
    expect(trend).toMatchObject({ observedEpochs: 2, stakeChangePercent: 10, rankChange: 2 });
    expect(fetchMock.mock.calls[0][0]).toBe(`${HISTORY_API}/v1/validators/aurora.poolv1.near/history?limit=90`);
  });

  it('rejects a response for a different validator', async () => {
    vi.stubGlobal('fetch', mockJson({ accountId: 'someone-else.near', samples: [sample(1)] }));
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);
    await expect(fetchValidatorTrend('aurora.poolv1.near')).rejects.toThrow(/another validator/i);
  });

  it('rejects a non-OK response rather than showing an empty trend', async () => {
    vi.stubGlobal('fetch', mockJson({}, false, 503));
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);
    await expect(fetchValidatorTrend('aurora.poolv1.near')).rejects.toThrow(/HTTP 503/);
  });

  it('rejects a payload with no sample list', async () => {
    vi.stubGlobal('fetch', mockJson({ accountId: 'aurora.poolv1.near', samples: 'nope' }));
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);
    await expect(fetchValidatorTrend('aurora.poolv1.near')).rejects.toThrow(/invalid sample list/i);
  });

  it('drops malformed samples instead of trusting the index', async () => {
    vi.stubGlobal('fetch', mockJson({
      accountId: 'aurora.poolv1.near',
      samples: [
        sample(1),
        { epochStartHeight: 2, stakeYocto: 'not-a-number', rank: 1, performancePercent: 99, capturedAt: '' },
        { epochStartHeight: 'nope', stakeYocto: '1', rank: 1, performancePercent: 99, capturedAt: '' },
        null,
        sample(4, { stakeYocto: '150' }),
      ],
    }));
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);

    const trend = await fetchValidatorTrend('aurora.poolv1.near');
    expect(trend?.observedEpochs).toBe(2);
    expect(trend?.stakeChangePercent).toBe(50);
  });

  it('escapes the account id in the request path', async () => {
    const fetchMock = mockJson({ accountId: 'a b/c', samples: [] });
    vi.stubGlobal('fetch', fetchMock);
    const { fetchValidatorTrend } = await loadClient(HISTORY_API);

    await fetchValidatorTrend('a b/c');
    expect(fetchMock.mock.calls[0][0]).toContain('a%20b%2Fc');
  });
});

describe('legacy browser history', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is cleared, since the browser is no longer the source of epoch history', () => {
    localStorage.setItem('poolside:validator-epoch-history:v1', '[{"epochStartHeight":1}]');
    localStorage.setItem('poolside:validator-epoch-history:v2', '[{"epochStartHeight":2}]');
    localStorage.setItem('nearstake:discovery-session:v1', '{"keep":true}');

    dropLegacyLocalHistory();

    expect(localStorage.getItem('poolside:validator-epoch-history:v1')).toBeNull();
    expect(localStorage.getItem('poolside:validator-epoch-history:v2')).toBeNull();
    // Unrelated keys are left alone.
    expect(localStorage.getItem('nearstake:discovery-session:v1')).toBe('{"keep":true}');
  });

  it('does not fail a page load when storage refuses removal', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() => dropLegacyLocalHistory()).not.toThrow();
  });
});
