import type { ValidatorFeed, ValidatorProfile } from '@/types';

const HISTORY_STORAGE_KEY = 'poolside:validator-epoch-history:v2';
const LEGACY_HISTORY_KEYS = ['poolside:validator-epoch-history:v1'];
const MAX_EPOCHS = 30;

export interface ValidatorEpochSample {
  epochStartHeight: number;
  capturedAt: string;
  stakeYocto: string;
  rank: number;
  performancePercent: number;
  feePercent?: number;
}

interface EpochSnapshot {
  epochStartHeight: number;
  capturedAt: string;
  validators: Record<string, Omit<ValidatorEpochSample, 'epochStartHeight' | 'capturedAt'>>;
}

export interface ValidatorTrend {
  samples: ValidatorEpochSample[];
  observedEpochs: number;
  stakeChangePercent?: number;
  performanceChange?: number;
  rankChange?: number;
}

function readHistory(): EpochSnapshot[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is EpochSnapshot => Boolean(
      item && typeof item === 'object' &&
      Number.isFinite((item as EpochSnapshot).epochStartHeight) &&
      (item as EpochSnapshot).validators && typeof (item as EpochSnapshot).validators === 'object',
    )) : [];
  } catch {
    return [];
  }
}

/**
 * Writes newest-first, dropping the oldest epochs until the payload fits.
 * A quota failure used to be swallowed, which silently froze the scorecard
 * while the UI kept claiming to be observing new epochs.
 */
function writeHistory(snapshots: EpochSnapshot[]) {
  if (typeof localStorage === 'undefined') return false;
  let candidate = snapshots.slice(0, MAX_EPOCHS);
  while (candidate.length > 0) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(candidate));
      return true;
    } catch {
      candidate = candidate.slice(0, Math.floor(candidate.length / 2));
    }
  }
  try {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Nothing left to try; the scorecard degrades to "no epochs observed".
  }
  return false;
}

function dropLegacyHistory() {
  if (typeof localStorage === 'undefined') return;
  LEGACY_HISTORY_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // A storage that refuses removal will also refuse writes; nothing to do.
    }
  });
}

/**
 * Opens an epoch, without recording anyone yet. Validators are added by
 * `updateCurrentEpochValidator` as the user actually meets them, so the
 * snapshot stays proportional to what was viewed rather than to the size of
 * the whole validator set.
 */
export function recordValidatorEpoch(feed: ValidatorFeed) {
  if (typeof localStorage === 'undefined' || !feed.live) return false;
  dropLegacyHistory();
  const history = readHistory();
  if (history.some((snapshot) => snapshot.epochStartHeight === feed.epochStartHeight)) return true;
  return writeHistory([{
    epochStartHeight: feed.epochStartHeight,
    capturedAt: new Date().toISOString(),
    validators: {},
  }, ...history]);
}

export function updateCurrentEpochValidator(validator: ValidatorProfile, epochStartHeight: number) {
  if (typeof localStorage === 'undefined') return false;
  const history = readHistory();
  const snapshot = history.find((item) => item.epochStartHeight === epochStartHeight);
  if (!snapshot) return false;
  snapshot.validators[validator.accountId] = {
    stakeYocto: validator.stakeYocto,
    rank: validator.rank,
    performancePercent: validator.uptime,
    feePercent: validator.feePercent,
  };
  return writeHistory(history);
}

export function getValidatorTrend(accountId: string): ValidatorTrend {
  const samples = readHistory().flatMap((snapshot): ValidatorEpochSample[] => {
    const validator = snapshot.validators[accountId];
    return validator ? [{ ...validator, epochStartHeight: snapshot.epochStartHeight, capturedAt: snapshot.capturedAt }] : [];
  }).sort((a, b) => a.epochStartHeight - b.epochStartHeight);
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) return { samples, observedEpochs: samples.length };
  const firstStake = BigInt(first.stakeYocto);
  const lastStake = BigInt(last.stakeYocto);
  const stakeChangePercent = firstStake === 0n ? undefined : Number(((lastStake - firstStake) * 10_000n) / firstStake) / 100;
  return {
    samples,
    observedEpochs: samples.length,
    stakeChangePercent,
    performanceChange: last.performancePercent - first.performancePercent,
    rankChange: first.rank - last.rank,
  };
}
