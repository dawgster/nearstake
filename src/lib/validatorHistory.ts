import { VALIDATOR_HISTORY_API_BASE_URL } from '@/config';
import { netApyPercent, rewardApyPercent as annualizeRewardApy } from '@/lib/netApy';

/**
 * Epoch history is an indexing job, not a browser job.
 *
 * This used to accumulate in localStorage from whatever the current session
 * happened to look at. That could never be more than one browser's sample: a
 * first-time visitor saw a single epoch, a trend needed the same person to
 * return to the same browser across several 12-hour epochs and open the same
 * validator each time, and the numbers were never comparable between users.
 * A service that reads the `validators` RPC once per epoch has the whole set,
 * for everyone, from the first page view.
 *
 * The client is now purely a reader. When no service is configured the UI says
 * so plainly rather than showing a sample size that means nothing.
 */

const LEGACY_HISTORY_KEYS = [
  'poolside:validator-epoch-history:v1',
  'poolside:validator-epoch-history:v2',
];

const REQUEST_TIMEOUT_MS = 6_000;
// 90 epochs ≈ 45 days at ~12h epochs, which keeps the 30-day window fully
// populated once the index has been running for a month.
const DEFAULT_EPOCH_LIMIT = 90;

export const TREND_WINDOWS = [
  { label: '7-day', days: 7 },
  { label: '30-day', days: 30 },
] as const;

export interface TrendWindowChange {
  label: string;
  /** Percentage-point change in estimated net APY across the window. */
  change?: number;
}

/** The full indexed window, always the last row of the trend block. */
export const FULL_WINDOW_LABEL = 'All indexed';

export interface ValidatorEpochSample {
  epochStartHeight: number;
  capturedAt: string;
  stakeYocto: string;
  rank: number;
  performancePercent: number;
  feePercent?: number;
  /** Rewards the protocol paid for this epoch, when the index recorded them. */
  rewardYocto?: string;
}

export interface TrendOptions {
  /**
   * Measured epochs-per-year, used to annualize sample rewards into real
   * gross APY. Without it the windows fall back to the base-rate estimate.
   */
  epochsPerYear?: number;
}

export interface ValidatorTrend {
  samples: ValidatorEpochSample[];
  observedEpochs: number;
  stakeChangePercent?: number;
  performanceChange?: number;
  rankChange?: number;
  netApyWindows: TrendWindowChange[];
}

export function validatorHistoryConfigured() {
  return Boolean(VALIDATOR_HISTORY_API_BASE_URL);
}

/** One-time cleanup of the browser-local history this replaced. */
export function dropLegacyLocalHistory() {
  if (typeof localStorage === 'undefined') return;
  LEGACY_HISTORY_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // A storage that refuses removal is not worth failing a page load over.
    }
  });
}

function isSample(value: unknown): value is ValidatorEpochSample {
  if (!value || typeof value !== 'object') return false;
  const sample = value as ValidatorEpochSample;
  return Number.isFinite(sample.epochStartHeight) &&
    typeof sample.stakeYocto === 'string' && /^\d+$/.test(sample.stakeYocto) &&
    Number.isFinite(sample.rank) &&
    Number.isFinite(sample.performancePercent) &&
    (sample.rewardYocto === undefined || (typeof sample.rewardYocto === 'string' && /^\d+$/.test(sample.rewardYocto)));
}

/** Real rewards when the index and a measured year agree; estimate otherwise. */
function sampleNetApy(sample: ValidatorEpochSample, epochsPerYear?: number) {
  const fromRewards = annualizeRewardApy(sample.rewardYocto, sample.stakeYocto, epochsPerYear);
  if (fromRewards !== undefined) return fromRewards;
  return netApyPercent({ feePercent: sample.feePercent, performancePercent: sample.performancePercent });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Change in estimated net APY across a window ending at the newest sample. The
 * baseline is the last sample captured before the window opens, so both
 * endpoints are real indexed epochs. Undefined means the index does not reach
 * back far enough (or has no fee recorded at one endpoint) — not "no change".
 */
function netApyChangeOverDays(ordered: ValidatorEpochSample[], days: number, epochsPerYear?: number): number | undefined {
  const last = ordered.at(-1);
  if (!last) return undefined;
  const lastApy = sampleNetApy(last, epochsPerYear);
  if (lastApy === undefined) return undefined;
  const cutoff = new Date(last.capturedAt).getTime() - days * DAY_MS;
  let baseline: ValidatorEpochSample | undefined;
  for (const sample of ordered.slice(0, -1)) {
    if (new Date(sample.capturedAt).getTime() <= cutoff) baseline = sample;
    else break;
  }
  if (!baseline) return undefined;
  const baselineApy = sampleNetApy(baseline, epochsPerYear);
  if (baselineApy === undefined) return undefined;
  return lastApy - baselineApy;
}

/** Derived here rather than in the contract, so the service stays a plain index. */
export function trendFromSamples(samples: ValidatorEpochSample[], { epochsPerYear }: TrendOptions = {}): ValidatorTrend {
  const ordered = [...samples].sort((a, b) => a.epochStartHeight - b.epochStartHeight);
  const first = ordered[0];
  const last = ordered.at(-1);
  if (!first || !last) return { samples: ordered, observedEpochs: ordered.length, netApyWindows: [] };

  const firstStake = BigInt(first.stakeYocto);
  const lastStake = BigInt(last.stakeYocto);
  const fullWindowChange = (() => {
    const lastApy = sampleNetApy(last, epochsPerYear);
    const firstApy = sampleNetApy(first, epochsPerYear);
    if (lastApy === undefined || firstApy === undefined) return undefined;
    return lastApy - firstApy;
  })();
  return {
    samples: ordered,
    observedEpochs: ordered.length,
    stakeChangePercent: firstStake === 0n ? undefined : Number(((lastStake - firstStake) * 10_000n) / firstStake) / 100,
    performanceChange: last.performancePercent - first.performancePercent,
    rankChange: first.rank - last.rank,
    netApyWindows: [
      ...TREND_WINDOWS.map(({ label, days }) => ({ label, change: netApyChangeOverDays(ordered, days, epochsPerYear) })),
      { label: FULL_WINDOW_LABEL, change: fullWindowChange },
    ],
  };
}

/**
 * Resolves to undefined when no history service is configured, which the UI
 * reports as "not available" rather than as an empty history.
 */
export async function fetchValidatorTrend(
  accountId: string,
  { limit = DEFAULT_EPOCH_LIMIT, signal, epochsPerYear }: TrendOptions & { limit?: number; signal?: AbortSignal } = {},
): Promise<ValidatorTrend | undefined> {
  if (!VALIDATOR_HISTORY_API_BASE_URL) return undefined;

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timeoutId = setTimeout(abort, REQUEST_TIMEOUT_MS);

  try {
    const url = `${VALIDATOR_HISTORY_API_BASE_URL}/v1/validators/${encodeURIComponent(accountId)}/history?limit=${limit}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error(`Validator history service returned HTTP ${response.status}.`);

    const payload = await response.json() as { accountId?: string; samples?: unknown };
    if (payload.accountId !== accountId) throw new Error('Validator history service returned another validator.');
    if (!Array.isArray(payload.samples)) throw new Error('Validator history service returned an invalid sample list.');

    return trendFromSamples(payload.samples.filter(isSample).slice(0, limit), { epochsPerYear });
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abort);
  }
}
