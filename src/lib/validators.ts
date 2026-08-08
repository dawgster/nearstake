import { Near } from 'near-kit';
import { CREATOR_POOL_ID } from '@/config';
import { profileCopyFor } from '@/data/profileCopy';
import { stakeSharePercent, totalStake, validatorsToReachStakeShare } from '@/lib/stakeStats';
import { loadPublishedProfiles } from '@/lib/profileRepository';
import type { SavedValidatorProfile, StakeBand, ValidatorFeed, ValidatorProfile } from '@/types';

interface RpcValidator {
  account_id: string;
  is_slashed?: boolean;
  stake: string;
  num_produced_blocks: number;
  num_expected_blocks: number;
  num_produced_chunks: number;
  num_expected_chunks: number;
  num_produced_endorsements?: number;
  num_expected_endorsements?: number;
}

interface ValidatorsResponse {
  epoch_start_height: number;
  current_validators: RpcValidator[];
}

interface FeeFraction {
  numerator: number;
  denominator: number;
}

// Weighted hard toward the long tail. The product exists to move stake away
// from validators that already have plenty, so a full wave of ten cards is
// seven emerging pools, two mid-sized and one established — not the 2/3/5 it
// started as, which still gave the largest eligible operators a fifth of the
// deck.
const deckQuotas: Record<StakeBand, number> = {
  established: 1,
  'mid-sized': 2,
  emerging: 7,
};

const readOnlyNear = new Near({ network: 'mainnet' });

const fallbackValidators: RpcValidator[] = [
  { account_id: 'bisontrails2.poolv1.near', stake: '30537546194965435817402727581986', num_produced_blocks: 1557, num_expected_blocks: 1557, num_produced_chunks: 9803, num_expected_chunks: 9834 },
  { account_id: 'figment.poolv1.near', stake: '29069805279185737490123130133642', num_produced_blocks: 1361, num_expected_blocks: 1361, num_produced_chunks: 7021, num_expected_chunks: 7024 },
  { account_id: 'binancenode1.poolv1.near', stake: '23645285777900635186256900100811', num_produced_blocks: 1182, num_expected_blocks: 1182, num_produced_chunks: 5937, num_expected_chunks: 5937 },
  { account_id: 'bitwise_1.poolv1.near', stake: '21578711984563569833447352234028', num_produced_blocks: 1052, num_expected_blocks: 1052, num_produced_chunks: 14558, num_expected_chunks: 14558 },
  { account_id: 'zavodil.poolv1.near', stake: '19953852278799433010769558644179', num_produced_blocks: 996, num_expected_blocks: 996, num_produced_chunks: 7954, num_expected_chunks: 7956 },
  { account_id: 'sumerian.poolv1.near', stake: '18545567860049701534153155568705', num_produced_blocks: 915, num_expected_blocks: 915, num_produced_chunks: 9799, num_expected_chunks: 9805 },
  { account_id: 'ledgerbyfigment.poolv1.near', stake: '18035004063172717202739285839842', num_produced_blocks: 891, num_expected_blocks: 891, num_produced_chunks: 8421, num_expected_chunks: 8434 },
  { account_id: 'liver.pool.near', stake: '16244509269006059852888097321886', num_produced_blocks: 820, num_expected_blocks: 820, num_produced_chunks: 4050, num_expected_chunks: 4050 },
];

function isPool(accountId: string) {
  return accountId.includes('.pool');
}

// A consistent comparator: equal stakes must compare equal, or tie ordering is
// left to the engine's sort implementation.
function byStakeDescending(a: { stake: string }, b: { stake: string }) {
  const left = BigInt(a.stake);
  const right = BigInt(b.stake);
  if (left > right) return -1;
  return left < right ? 1 : 0;
}

function performancePercent(validator: RpcValidator) {
  const produced = validator.num_produced_blocks + validator.num_produced_chunks;
  const expected = validator.num_expected_blocks + validator.num_expected_chunks;
  if (expected > 0) return Math.min(100, (produced / expected) * 100);
  const endorsementsProduced = validator.num_produced_endorsements ?? 0;
  const endorsementsExpected = validator.num_expected_endorsements ?? 0;
  return endorsementsExpected > 0 ? Math.min(100, (endorsementsProduced / endorsementsExpected) * 100) : 0;
}

/**
 * Bands are equal thirds of *stake*, not of validator count.
 *
 * Splitting by rank percentile — top 20% established, next 30% mid-sized —
 * hides how skewed the distribution is. A handful of eligible pools can hold
 * as much stake as the entire rest of the set combined, so "top 20% by count"
 * quietly files genuinely small operators alongside large ones, and the
 * emerging band ends up meaning far less than it sounds like.
 *
 * Splitting by cumulative stake means each band carries a third of the
 * eligible stake. Because the distribution is heavily skewed, the emerging
 * third holds most of the operators — which is exactly the population this
 * app is trying to surface.
 *
 * `stakeAbove` is the combined stake of every eligible pool larger than this
 * one. Both the deck and the creator pool resolve their band through this
 * function against the same population, so the two cannot disagree.
 */
export function bandForStakeShare(stakeAbove: bigint, eligibleTotal: bigint): StakeBand {
  if (eligibleTotal <= 0n) return 'emerging';
  if (stakeAbove * 3n < eligibleTotal) return 'established';
  return stakeAbove * 3n < eligibleTotal * 2n ? 'mid-sized' : 'emerging';
}

function shuffled<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[randomIndex]] = [copy[randomIndex], copy[index]];
  }
  return copy;
}

function healthyPoolsByStake(validators: RpcValidator[]) {
  return validators
    .filter((validator) => isPool(validator.account_id) && validator.num_expected_blocks > 0 && performancePercent(validator) >= 98)
    .sort(byStakeDescending);
}

// Classification only. Randomization happens once, in
// orderCandidatesAcrossStakeBands, which re-partitions by band anyway.
export function candidatesAcrossStakeBands<T extends { stake: string }>(healthyPools: T[], eligibleTotal: bigint): Array<{ validator: T; band: StakeBand }> {
  let stakeAbove = 0n;
  return healthyPools.map((validator) => {
    const band = bandForStakeShare(stakeAbove, eligibleTotal);
    stakeAbove += BigInt(validator.stake);
    return { validator, band };
  });
}

export function orderCandidatesAcrossStakeBands<T extends { band: StakeBand }>(candidates: T[]) {
  const queues = Object.fromEntries(
    (Object.keys(deckQuotas) as StakeBand[]).map((band) => [band, shuffled(candidates.filter((candidate) => candidate.band === band))]),
  ) as Record<StakeBand, T[]>;
  const ordered: T[] = [];

  while ((Object.keys(queues) as StakeBand[]).some((band) => queues[band].length > 0)) {
    const round = (Object.keys(deckQuotas) as StakeBand[]).flatMap((band) => queues[band].splice(0, deckQuotas[band]));
    ordered.push(...shuffled(round));
  }

  return ordered;
}

/**
 * Re-randomizes an existing deck through the same 1/2/7 band waves used to
 * build it, so "take another lap" genuinely deals a different order rather than
 * replaying the one just finished.
 */
export function reshuffleValidatorDeck(validators: ValidatorProfile[]): ValidatorProfile[] {
  return orderCandidatesAcrossStakeBands(validators.map((validator) => ({ validator, band: validator.stakeBand })))
    .map(({ validator }) => validator);
}

export function excludeCaptureCoalition<T>(rankedValidators: T[], captureCount: number | undefined) {
  if (captureCount === undefined) return rankedValidators;
  if (!Number.isInteger(captureCount) || captureCount < 0) throw new Error('Capture coalition size must be a non-negative integer.');
  return rankedValidators.slice(captureCount);
}

const poolMetadataCache = new Map<string, Promise<{ ownerId: string; feePercent: number }>>();

async function readPoolMetadata(accountId: string) {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const metadata = Promise.all([
    readOnlyNear.view<string>(accountId, 'get_owner_id', {}),
    readOnlyNear.view<FeeFraction>(accountId, 'get_reward_fee_fraction', {}),
  ]);
  // If the timeout wins the race, `metadata` is still pending and will usually
  // reject; keep a handler attached so it never surfaces as an unhandled rejection.
  metadata.catch(() => undefined);
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${accountId} compatibility check timed out.`)), 8_000);
  });
  const [ownerId, fee] = await Promise.race([metadata, timeout]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
  if (!ownerId || !fee || fee.denominator <= 0) throw new Error('Not a compatible staking pool');
  return { ownerId, feePercent: (fee.numerator / fee.denominator) * 100 };
}

/**
 * Cached for the discovery feed, where the same pool is read again after a
 * restart or a prefetch. Callers that need a fresh compatibility check
 * immediately before signing must use `verifyPoolCompatibility`.
 */
export function getPoolMetadata(accountId: string) {
  const cached = poolMetadataCache.get(accountId);
  if (cached) return cached;
  const pending = readPoolMetadata(accountId);
  poolMetadataCache.set(accountId, pending);
  pending.catch(() => poolMetadataCache.delete(accountId));
  return pending;
}

/** Always hits the network. Used on the path to the wallet. */
export function verifyPoolCompatibility(accountId: string) {
  const fresh = readPoolMetadata(accountId);
  poolMetadataCache.set(accountId, fresh);
  fresh.catch(() => poolMetadataCache.delete(accountId));
  return fresh;
}

function toProfile(
  validator: RpcValidator,
  rank: number,
  band: StakeBand,
  networkTotal?: bigint,
  metadata?: { ownerId: string; feePercent: number },
  saved?: SavedValidatorProfile,
): ValidatorProfile {
  const copy = profileCopyFor(validator.account_id);
  return {
    accountId: validator.account_id,
    ownerId: metadata?.ownerId,
    stakeYocto: validator.stake,
    stakeSharePercent: networkTotal === undefined ? undefined : stakeSharePercent(validator.stake, networkTotal),
    stakeBand: band,
    rank,
    uptime: performancePercent(validator),
    feePercent: metadata?.feePercent,
    blocksProduced: validator.num_produced_blocks,
    blocksExpected: validator.num_expected_blocks,
    chunksProduced: validator.num_produced_chunks,
    chunksExpected: validator.num_expected_chunks,
    ...copy,
    ...(saved ? {
      title: saved.title || copy.title,
      tagline: saved.tagline || copy.tagline,
      bio: saved.bio || copy.bio,
      funFact: saved.funFact || copy.funFact,
      mediaUrl: saved.mediaUrl || undefined,
      mediaKind: saved.mediaKind,
      media: saved.media?.filter((item) => item.url) || (saved.mediaUrl ? [{ url: saved.mediaUrl, kind: saved.mediaKind }] : undefined),
      ownerVerified: true,
      profilePublication: saved.publication,
    } : {}),
  };
}

export function fallbackValidatorFeed(): ValidatorFeed {
  return {
    validators: shuffled(fallbackValidators).map((validator, index) => toProfile(validator, index + 1, 'established')),
    epochStartHeight: 207805934,
    live: false,
  };
}

export async function fetchValidatorFeed(): Promise<ValidatorFeed> {
  let response: ValidatorsResponse;
  let live = true;
  try {
    response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
  } catch {
    live = false;
    response = { epoch_start_height: 207805934, current_validators: fallbackValidators };
  }

  const allRanked = [...response.current_validators].sort(byStakeDescending);
  // One pass instead of a findIndex per card.
  const rankByAccountId = new Map(allRanked.map((validator, index) => [validator.account_id, index + 1]));
  const networkTotal = totalStake(allRanked.map((validator) => validator.stake));
  const capture33Count = live ? validatorsToReachStakeShare(allRanked.map((validator) => validator.stake)) : undefined;
  const discoveryEligible = excludeCaptureCoalition(allRanked, capture33Count);
  const healthyPools = healthyPoolsByStake(discoveryEligible);
  const eligibleTotal = totalStake(healthyPools.map((validator) => validator.stake));
  const candidates = candidatesAcrossStakeBands(healthyPools, eligibleTotal);
  let savedProfiles: Record<string, SavedValidatorProfile> = {};
  try {
    savedProfiles = await loadPublishedProfiles();
  } catch {
    savedProfiles = {};
  }
  const randomizedDeck = orderCandidatesAcrossStakeBands(candidates);
  const creatorSource = live ? allRanked.find((validator) => validator.account_id === CREATOR_POOL_ID && !validator.is_slashed) : undefined;
  // Banded against the same healthy-pool population as the deck, so the creator
  // card can never claim a different band than a pool of the same size.
  const creatorStakeAbove = creatorSource
    ? healthyPools
      .filter((pool) => byStakeDescending(pool, creatorSource) < 0)
      .reduce((sum, pool) => sum + BigInt(pool.stake), 0n)
    : 0n;
  const creatorValidator = creatorSource ? toProfile(
    creatorSource,
    rankByAccountId.get(creatorSource.account_id) ?? 0,
    bandForStakeShare(creatorStakeAbove, eligibleTotal),
    networkTotal,
    undefined,
    savedProfiles[creatorSource.account_id],
  ) : undefined;

  const validators = randomizedDeck.map(({ validator, band }) => toProfile(
    validator,
    rankByAccountId.get(validator.account_id) ?? 0,
    band,
    live ? networkTotal : undefined,
    undefined,
    savedProfiles[validator.account_id],
  ));

  if (validators.length < 4 && live) {
    return {
      ...fallbackValidatorFeed(),
      creatorValidator,
      epochStartHeight: response.epoch_start_height,
    };
  }

  const feed: ValidatorFeed = {
    validators,
    creatorValidator,
    epochStartHeight: response.epoch_start_height,
    live,
    capture33Count,
    totalStakeYocto: live ? networkTotal.toString() : undefined,
  };
  return feed;
}

export async function getPoolOwner(poolId: string) {
  const ownerId = await readOnlyNear.view<string>(poolId, 'get_owner_id', {});
  if (!ownerId) throw new Error('This account did not return a staking pool owner.');
  return ownerId;
}

export { readOnlyNear };
