import type { StakingPosition } from '@/lib/stakingPortfolio';

const TARGET_STORAGE_KEY = 'nearstake:portfolio-targets:v1';
const TARGET_EVENT = 'nearstake:portfolio-targets-changed';

export type PortfolioTargetMode = 'direct' | 'metapool';

export interface PortfolioTarget {
  version: 1;
  signerId: string;
  mode: PortfolioTargetMode;
  weights: Record<string, number>;
  savedAt: string;
  sourceOperationId?: string;
}

export interface PortfolioDriftRow {
  poolId: string;
  targetPercent: number;
  actualPercent: number;
  driftPercent: number;
  stakedYocto: string;
  desiredYocto: string;
  differenceYocto: string;
  direction: 'over' | 'under' | 'on-target';
}

export interface DiversificationImpact {
  validatorCount: number;
  effectiveValidatorCount: number;
  largestExposurePercent: number;
  concentrationScore: number;
}

export interface DistributionConcentrationComparison {
  proposed: DiversificationImpact;
  networkWeighted: DiversificationImpact;
  networkWeightedWeights: Record<string, number>;
  concentrationReductionPercent: number;
}

function validateWeights(weights: Record<string, number>) {
  const entries = Object.entries(weights);
  if (!entries.length) throw new Error('A target needs at least one validator.');
  if (entries.some(([id, weight]) => !id || !Number.isInteger(weight) || weight < 0 || weight > 100)) {
    throw new Error('Target weights must be whole percentages between 0 and 100.');
  }
  if (entries.reduce((sum, [, weight]) => sum + weight, 0) !== 100) throw new Error('Target weights must total 100%.');
}

function readTargets(): PortfolioTarget[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const value = JSON.parse(localStorage.getItem(TARGET_STORAGE_KEY) || '[]') as unknown;
    return Array.isArray(value) ? value.filter((target): target is PortfolioTarget => Boolean(
      target && typeof target === 'object' && (target as PortfolioTarget).version === 1,
    )) : [];
  } catch {
    return [];
  }
}

export function savePortfolioTarget(input: Omit<PortfolioTarget, 'version' | 'savedAt'>) {
  validateWeights(input.weights);
  const target: PortfolioTarget = { ...input, version: 1, savedAt: new Date().toISOString() };
  if (typeof localStorage === 'undefined') return { target, persisted: false };
  try {
    const others = readTargets().filter((item) => item.signerId !== input.signerId || item.mode !== input.mode);
    localStorage.setItem(TARGET_STORAGE_KEY, JSON.stringify([target, ...others].slice(0, 50)));
    window.dispatchEvent(new CustomEvent(TARGET_EVENT));
    return { target, persisted: true };
  } catch {
    return { target, persisted: false };
  }
}

export function getPortfolioTarget(signerId: string, mode: PortfolioTargetMode = 'direct') {
  return readTargets().find((target) => target.signerId === signerId && target.mode === mode);
}

export function subscribePortfolioTargets(listener: () => void) {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(TARGET_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(TARGET_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function diversificationImpact(weights: Record<string, number>): DiversificationImpact {
  const positive = Object.values(weights).filter((weight) => weight > 0);
  if (!positive.length) return { validatorCount: 0, effectiveValidatorCount: 0, largestExposurePercent: 0, concentrationScore: 0 };
  const fractions = positive.map((weight) => weight / 100);
  const concentrationScore = fractions.reduce((sum, fraction) => sum + (fraction * fraction), 0);
  return {
    validatorCount: positive.length,
    effectiveValidatorCount: 1 / concentrationScore,
    largestExposurePercent: Math.max(...positive),
    concentrationScore,
  };
}

export function compareDistributionConcentration(
  proposedWeights: Record<string, number>,
  networkStakeShares: Record<string, number | undefined>,
): DistributionConcentrationComparison | undefined {
  const activeEntries = Object.entries(proposedWeights).filter(([, weight]) => Number.isFinite(weight) && weight > 0);
  if (activeEntries.length < 2) return undefined;

  const proposedTotal = activeEntries.reduce((sum, [, weight]) => sum + weight, 0);
  const networkEntries = activeEntries.map(([validatorId]) => [validatorId, networkStakeShares[validatorId]] as const);
  if (proposedTotal <= 0 || networkEntries.some(([, share]) => share === undefined || !Number.isFinite(share) || share <= 0)) return undefined;

  const networkTotal = networkEntries.reduce((sum, [, share]) => sum + (share ?? 0), 0);
  if (networkTotal <= 0) return undefined;

  const normalizedProposedWeights = Object.fromEntries(activeEntries.map(([validatorId, weight]) => [
    validatorId,
    (weight / proposedTotal) * 100,
  ]));
  const networkWeightedWeights = Object.fromEntries(networkEntries.map(([validatorId, share]) => [
    validatorId,
    ((share ?? 0) / networkTotal) * 100,
  ]));
  const proposed = diversificationImpact(normalizedProposedWeights);
  const networkWeighted = diversificationImpact(networkWeightedWeights);

  return {
    proposed,
    networkWeighted,
    networkWeightedWeights,
    concentrationReductionPercent: networkWeighted.concentrationScore === 0
      ? 0
      : ((networkWeighted.concentrationScore - proposed.concentrationScore) / networkWeighted.concentrationScore) * 100,
  };
}

export function actualPortfolioImpact(positions: StakingPosition[]) {
  const total = positions.reduce((sum, position) => sum + BigInt(position.stakedBalanceYocto), 0n);
  if (total === 0n) return diversificationImpact({});
  const weights = Object.fromEntries(positions
    .filter((position) => BigInt(position.stakedBalanceYocto) > 0n)
    .map((position) => [position.poolId, Number((BigInt(position.stakedBalanceYocto) * 10_000n) / total) / 100]));
  return diversificationImpact(weights);
}

export function calculatePortfolioDrift(positions: StakingPosition[], target: PortfolioTarget): PortfolioDriftRow[] {
  validateWeights(target.weights);
  const positionMap = new Map(positions.map((position) => [position.poolId, BigInt(position.stakedBalanceYocto)]));
  const total = positions.reduce((sum, position) => sum + BigInt(position.stakedBalanceYocto), 0n);
  const poolIds = [...new Set([...Object.keys(target.weights), ...positionMap.keys()])];
  return poolIds.map<PortfolioDriftRow>((poolId) => {
    const staked = positionMap.get(poolId) ?? 0n;
    const targetPercent = target.weights[poolId] ?? 0;
    const desired = total * BigInt(targetPercent) / 100n;
    const difference = desired - staked;
    const actualPercent = total === 0n ? 0 : Number((staked * 1_000_000n) / total) / 10_000;
    const driftPercent = actualPercent - targetPercent;
    return {
      poolId,
      targetPercent,
      actualPercent,
      driftPercent,
      stakedYocto: staked.toString(),
      desiredYocto: desired.toString(),
      differenceYocto: difference.toString(),
      direction: difference > 0n ? 'under' : difference < 0n ? 'over' : 'on-target',
    };
  }).sort((a, b) => Math.abs(b.driftPercent) - Math.abs(a.driftPercent));
}
