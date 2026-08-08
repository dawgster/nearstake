import type { ValidatorFeed, ValidatorProfile } from '@/types';

const HISTORY_STORAGE_KEY = 'poolside:validator-epoch-history:v1';
const MAX_EPOCHS = 90;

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
      item && typeof item === 'object' && Number.isFinite((item as EpochSnapshot).epochStartHeight),
    )) : [];
  } catch {
    return [];
  }
}

export function recordValidatorEpoch(feed: ValidatorFeed) {
  if (typeof localStorage === 'undefined' || !feed.live) return false;
  const history = readHistory();
  if (history.some((snapshot) => snapshot.epochStartHeight === feed.epochStartHeight)) return true;
  const capturedAt = new Date().toISOString();
  const snapshot: EpochSnapshot = {
    epochStartHeight: feed.epochStartHeight,
    capturedAt,
    validators: Object.fromEntries(feed.validators.map((validator) => [validator.accountId, {
      stakeYocto: validator.stakeYocto,
      rank: validator.rank,
      performancePercent: validator.uptime,
      feePercent: validator.feePercent,
    }])),
  };
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify([snapshot, ...history].slice(0, MAX_EPOCHS)));
    return true;
  } catch {
    return false;
  }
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
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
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

