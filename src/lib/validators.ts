import { Near } from 'near-kit';
import { withTimeout } from '@/lib/http';
import { BLOCKS_PER_EPOCH, CREATOR_POOL_ID, FALLBACK_EPOCH_SECONDS } from '@/config';
import { profileCopyFor } from '@/data/profileCopy';
import { grossApyPercent } from '@/lib/netApy';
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
  /** Actual rewards paid per validator for the previous epoch, when the RPC exposes them. */
  validator_reward_paid_prev_epoch?: Record<string, string>;
}

interface BlockResponse {
  header: { height: number; timestamp: string; total_supply: string };
}

interface FeeFraction {
  numerator: number;
  denominator: number;
}

// Weighted hard toward the long tail. The product exists to move stake away
// from validators that already have plenty, so eight of every ten cards are
// emerging pools. One established and one mid-sized card remain so the feed
// still contains the whole eligible set and the scale difference stays
// visible — a deck of nothing but small pools hides what "small" is relative to.
const deckQuotas: Record<StakeBand, number> = {
  established: 1,
  'mid-sized': 1,
  emerging: 8,
};

const MIN_PERFORMANCE_PERCENT = 98;

// Band cuts as a share of eligible stake. Deliberately top-heavy: half the
// stake sits with the handful of largest eligible pools, so putting the
// established cut at 50% keeps that group small and lets the emerging band —
// everything below the 80% mark — hold the overwhelming majority of operators.
const ESTABLISHED_STAKE_CUT_PERCENT = 50n;
const MID_SIZED_STAKE_CUT_PERCENT = 80n;

const readOnlyNear = new Near({ network: 'mainnet' });


/**
 * Builds a `(accountId, stake) -> gross APY` lookup for one validator-set read.
 *
 * Total supply and the network's total reward are the same for every validator
 * in an epoch, so they are fetched and summed once here rather than per card.
 * Returns a function answering undefined for everything when the chain did not
 * expose rewards or the supply read failed — the callers already treat an
 * absent gross as "fall back to the network rate".
 */
async function makeGrossApyLookup(
  rewardByAccountId: Map<string, string> | undefined,
): Promise<(accountId: string, stakeYocto: string) => number | undefined> {
  if (!rewardByAccountId || rewardByAccountId.size === 0) return () => undefined;
  let totalSupplyYocto: bigint;
  try {
    const head = await readOnlyNear.rpc.call<BlockResponse>('block', { finality: 'final' });
    totalSupplyYocto = BigInt(head.header.total_supply);
  } catch {
    return () => undefined;
  }
  let totalRewardYocto = 0n;
  for (const paid of rewardByAccountId.values()) {
    if (/^\d+$/.test(paid)) totalRewardYocto += BigInt(paid);
  }
  return (accountId, stakeYocto) => grossApyPercent({
    rewardYocto: rewardByAccountId.get(accountId),
    stakeYocto,
    totalRewardYocto,
    totalSupplyYocto,
  });
}

// One epoch-duration measurement per epoch, shared by every profile built in
// that epoch. Block time drifts, so the measured figure — not an assumed 12h
// epoch — is what annualizes paid rewards into an APY.
let epochsPerYearCache: { epochStartHeight: number; value: number | undefined } | undefined;

/**
 * Epochs per year, measured from how long the current epoch's worth of blocks
 * actually took. Falls back to a recent typical duration when the chain does
 * not answer, so the estimate degrades instead of disappearing.
 */
export async function measureEpochsPerYear(epochStartHeight: number): Promise<number> {
  if (epochsPerYearCache?.epochStartHeight === epochStartHeight) {
    return epochsPerYearCache.value ?? 365 * 24 * 60 * 60 / FALLBACK_EPOCH_SECONDS;
  }
  let measured: number | undefined;
  try {
    // rpc.call takes the JSON-RPC params object directly for `block`.
    const [currentBlock, previousBlock] = await Promise.all([
      readOnlyNear.rpc.call<BlockResponse>('block', { block_id: epochStartHeight }),
      readOnlyNear.rpc.call<BlockResponse>('block', { block_id: epochStartHeight - BLOCKS_PER_EPOCH }),
    ]);
    const seconds = Number(BigInt(currentBlock.header.timestamp) - BigInt(previousBlock.header.timestamp)) / 1e9;
    if (Number.isFinite(seconds) && seconds > 0) measured = 365 * 24 * 60 * 60 / seconds;
  } catch {
    measured = undefined;
  }
  const fallback = 365 * 24 * 60 * 60 / FALLBACK_EPOCH_SECONDS;
  epochsPerYearCache = { epochStartHeight: epochStartHeight, value: measured };
  return measured ?? fallback;
}

// The control center and builder pages ask about overlapping pool sets, so the
// reward read is cached per epoch rather than paid again per page.
let rewardApysByEpoch: { epochStartHeight: number; apys: Map<string, number> } | undefined;

/**
 * Gross reward-based APY for every current validator, from one RPC read.
 * Resolves to an empty map when the chain did not expose rewards this epoch.
 */
export async function fetchRewardApys(): Promise<Map<string, number>> {
  if (rewardApysByEpoch) return rewardApysByEpoch.apys;
  const response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
  const rewards = response.validator_reward_paid_prev_epoch;
  const apys = new Map<string, number>();

  if (rewards) {
    // Total supply comes from a block header rather than being tracked here.
    // It is the denominator of the protocol's issuance rate, so it has to be
    // the live figure — supply grows every epoch.
    let totalSupplyYocto: bigint | undefined;
    try {
      const head = await readOnlyNear.rpc.call<BlockResponse>('block', { finality: 'final' });
      totalSupplyYocto = BigInt(head.header.total_supply);
    } catch {
      totalSupplyYocto = undefined;
    }

    const totalRewardYocto = Object.values(rewards).reduce(
      (sum, paid) => (/^\d+$/.test(paid) ? sum + BigInt(paid) : sum),
      0n,
    );

    if (totalSupplyYocto !== undefined) {
      for (const validator of response.current_validators) {
        const apy = grossApyPercent({
          rewardYocto: rewards[validator.account_id],
          stakeYocto: validator.stake,
          totalRewardYocto,
          totalSupplyYocto,
        });
        if (apy !== undefined) apys.set(validator.account_id, apy);
      }
    }
  }

  rewardApysByEpoch = { epochStartHeight: response.epoch_start_height, apys };
  return apys;
}

// One measurement per session is plenty: block time drifts over days, not
// minutes, and the history windows only need the year to be roughly right.
let currentEpochsPerYear: Promise<number> | undefined;

/** Measured epochs-per-year for the currently running epoch, cached. */
export function measureCurrentEpochsPerYear(): Promise<number> {
  currentEpochsPerYear ??= (async () => {
    try {
      const response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
      return await measureEpochsPerYear(response.epoch_start_height);
    } catch {
      return 365 * 24 * 60 * 60 / FALLBACK_EPOCH_SECONDS;
    }
  })();
  return currentEpochsPerYear;
}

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

/**
 * Scored across every duty the protocol actually assigned.
 *
 * Under stateless validation the large majority of staking pools are chunk
 * validators that only endorse: zero expected blocks *and* zero expected
 * chunks, with tens of thousands of expected endorsements. Treating
 * endorsements as a fallback for the blocks-and-chunks ratio — rather than as
 * duties in their own right — made those validators unscoreable, and the
 * `num_expected_blocks > 0` health check then removed them from discovery
 * entirely. On current mainnet that silently discarded 313 of 412 pools and
 * every single validator below ~590k NEAR, which is most of the network.
 */
export function performancePercent(validator: RpcValidator) {
  const produced = validator.num_produced_blocks + validator.num_produced_chunks + (validator.num_produced_endorsements ?? 0);
  const expected = validator.num_expected_blocks + validator.num_expected_chunks + (validator.num_expected_endorsements ?? 0);
  return expected > 0 ? Math.min(100, (produced / expected) * 100) : 0;
}

/**
 * Bands are shares of *stake*, not of validator count.
 *
 * Splitting by rank percentile — top 20% established, next 30% mid-sized —
 * hides how skewed the distribution is. A handful of eligible pools hold as
 * much stake as the entire rest of the set combined, so "top 20% by count"
 * quietly files genuinely small operators alongside large ones, and the
 * emerging band ends up meaning far less than it sounds like.
 *
 * Cutting on cumulative stake instead, at 50% and 80%, keeps the established
 * band to the handful of pools that actually dominate and leaves everything
 * below the 80% mark — the overwhelming majority of operators — in the
 * emerging band. On current mainnet that is roughly 17 established, 32
 * mid-sized and 297 emerging pools.
 *
 * `stakeAbove` is the combined stake of every eligible pool larger than this
 * one. Both the deck and the creator pool resolve their band through this
 * function against the same population, so the two cannot disagree.
 */
export function bandForStakeShare(stakeAbove: bigint, eligibleTotal: bigint): StakeBand {
  if (eligibleTotal <= 0n) return 'emerging';
  const share = stakeAbove * 100n;
  if (share < eligibleTotal * ESTABLISHED_STAKE_CUT_PERCENT) return 'established';
  return share < eligibleTotal * MID_SIZED_STAKE_CUT_PERCENT ? 'mid-sized' : 'emerging';
}

function shuffled<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[randomIndex]] = [copy[randomIndex], copy[index]];
  }
  return copy;
}

export function healthyPoolsByStake<T extends RpcValidator>(validators: T[]) {
  return validators
    .filter((validator) => isPool(validator.account_id)
      && !validator.is_slashed
      && performancePercent(validator) >= MIN_PERFORMANCE_PERCENT)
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
 * Re-randomizes an existing deck through the same 1/1/8 band waves used to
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

/** Two view calls against one pool; past this the card is not going to render. */
const POOL_METADATA_TIMEOUT_MS = 8_000;

const poolMetadataCache = new Map<string, Promise<{ ownerId: string; feePercent: number }>>();

async function readPoolMetadata(accountId: string) {
  const [ownerId, fee] = await withTimeout(
    Promise.all([
      readOnlyNear.view<string>(accountId, 'get_owner_id', {}),
      readOnlyNear.view<FeeFraction>(accountId, 'get_reward_fee_fraction', {}),
    ]),
    POOL_METADATA_TIMEOUT_MS,
    `${accountId} compatibility check timed out.`,
  );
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
  rewardApy?: number,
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
    grossApyPercent: rewardApy,
    endorsementsProduced: validator.num_produced_endorsements ?? 0,
    endorsementsExpected: validator.num_expected_endorsements ?? 0,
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

interface ValidatorSetIndex {
  allRanked: RpcValidator[];
  rankByAccountId: Map<string, number>;
  networkTotal: bigint;
  capture33Count: number | undefined;
  healthyPools: RpcValidator[];
  eligibleTotal: bigint;
  rewardByAccountId?: Map<string, string>;
}

function indexValidatorSet(response: ValidatorsResponse, live: boolean): ValidatorSetIndex {
  const allRanked = [...response.current_validators].sort(byStakeDescending);
  // One pass instead of a findIndex per card.
  const rankByAccountId = new Map(allRanked.map((validator, index) => [validator.account_id, index + 1]));
  const networkTotal = totalStake(allRanked.map((validator) => validator.stake));
  const capture33Count = live ? validatorsToReachStakeShare(allRanked.map((validator) => validator.stake)) : undefined;
  const healthyPools = healthyPoolsByStake(excludeCaptureCoalition(allRanked, capture33Count));
  const eligibleTotal = totalStake(healthyPools.map((validator) => validator.stake));
  const rewards = response.validator_reward_paid_prev_epoch;
  return {
    allRanked,
    rankByAccountId,
    networkTotal,
    capture33Count,
    healthyPools,
    eligibleTotal,
    rewardByAccountId: rewards ? new Map(Object.entries(rewards)) : undefined,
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

  const { allRanked, rankByAccountId, networkTotal, capture33Count, healthyPools, eligibleTotal, rewardByAccountId } = indexValidatorSet(response, live);
  // Derived once per epoch and reused for every card.
  const grossApyFor = await makeGrossApyLookup(live ? rewardByAccountId : undefined);
  const rewardApyFor = (accountId: string) => grossApyFor(
    accountId,
    allRanked.find((validator) => validator.account_id === accountId)?.stake ?? '0',
  );
  let savedProfiles: Record<string, SavedValidatorProfile> = {};
  try {
    savedProfiles = await loadPublishedProfiles();
  } catch {
    savedProfiles = {};
  }
  const candidates = candidatesAcrossStakeBands(healthyPools, eligibleTotal);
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
    rewardApyFor(creatorSource.account_id),
  ) : undefined;

  const validators = randomizedDeck.map(({ validator, band }) => toProfile(
    validator,
    rankByAccountId.get(validator.account_id) ?? 0,
    band,
    live ? networkTotal : undefined,
    undefined,
    savedProfiles[validator.account_id],
    rewardApyFor(validator.account_id),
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

/**
 * Resolves several validators for shared links in one RPC read — the mix page
 * needs band, stake and rank for every pool without paying per-pool reads.
 * Pools that are not live compatible staking pools are simply absent.
 */
export async function fetchSharedValidators(accountIds: string[]): Promise<Record<string, ValidatorProfile>> {
  let response: ValidatorsResponse;
  try {
    response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
  } catch {
    return {};
  }
  const { allRanked, rankByAccountId, networkTotal, healthyPools, eligibleTotal, rewardByAccountId } = indexValidatorSet(response, true);
  const grossApyFor = await makeGrossApyLookup(rewardByAccountId);
  let savedProfiles: Record<string, SavedValidatorProfile> = {};
  try {
    savedProfiles = await loadPublishedProfiles();
  } catch {
    savedProfiles = {};
  }

  const result: Record<string, ValidatorProfile> = {};
  for (const accountId of accountIds) {
    const target = allRanked.find((validator) => validator.account_id === accountId);
    if (!target || target.is_slashed || !isPool(accountId)) continue;
    let metadata: { ownerId: string; feePercent: number } | undefined;
    try {
      metadata = await getPoolMetadata(accountId);
    } catch {
      metadata = undefined;
    }
    const stakeAbove = healthyPools
      .filter((pool) => byStakeDescending(pool, target) < 0)
      .reduce((sum, pool) => sum + BigInt(pool.stake), 0n);
    result[accountId] = toProfile(
      target,
      rankByAccountId.get(accountId) ?? 0,
      bandForStakeShare(stakeAbove, eligibleTotal),
      networkTotal,
      metadata,
      savedProfiles[accountId],
      grossApyFor(accountId, target.stake),
    );
  }
  return result;
}

/**
 * Every pool-shaped account in the current validator set, largest stake first.
 *
 * For the studio's account field, which is a free-text input with suggestions
 * rather than a picker — so this deliberately skips the health, band and
 * capture-coalition filtering the deck applies. An owner whose pool is slashed,
 * or is one of the biggest on the network, still has a profile to edit. An
 * empty list on failure is correct: the field keeps working without it.
 */
export async function fetchPoolAccountIds(): Promise<string[]> {
  try {
    const response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
    return response.current_validators
      .filter((validator) => validator.account_id.includes('.pool'))
      .sort((a, b) => (BigInt(a.stake) > BigInt(b.stake) ? -1 : 1))
      .map((validator) => validator.account_id);
  } catch {
    return [];
  }
}

export async function getPoolOwner(poolId: string) {
  const ownerId = await readOnlyNear.view<string>(poolId, 'get_owner_id', {});
  if (!ownerId) throw new Error('This account did not return a staking pool owner.');
  return ownerId;
}

/**
 * Resolves one validator for a shared profile link, independent of the
 * discovery deck. Unlike the deck it does not exclude the capture coalition —
 * a large pool sharing its profile should still resolve, even though NearStake
 * never deals its card. Returns undefined for anything that is not a live,
 * compatible staking pool.
 */
export async function fetchSharedValidator(accountId: string): Promise<ValidatorProfile | undefined> {
  let response: ValidatorsResponse;
  try {
    response = await readOnlyNear.rpc.call<ValidatorsResponse>('validators', [null]);
  } catch {
    return undefined;
  }
  const { allRanked, rankByAccountId, networkTotal, healthyPools, eligibleTotal, rewardByAccountId } = indexValidatorSet(response, true);
  const grossApyFor = await makeGrossApyLookup(rewardByAccountId);
  const target = allRanked.find((validator) => validator.account_id === accountId);
  if (!target || target.is_slashed || !isPool(accountId)) return undefined;

  let savedProfiles: Record<string, SavedValidatorProfile> = {};
  try {
    savedProfiles = await loadPublishedProfiles();
  } catch {
    savedProfiles = {};
  }

  let metadata: { ownerId: string; feePercent: number } | undefined;
  try {
    metadata = await getPoolMetadata(accountId);
  } catch {
    metadata = undefined;
  }

  const stakeAbove = healthyPools
    .filter((pool) => byStakeDescending(pool, target) < 0)
    .reduce((sum, pool) => sum + BigInt(pool.stake), 0n);
  return toProfile(
    target,
    rankByAccountId.get(accountId) ?? 0,
    bandForStakeShare(stakeAbove, eligibleTotal),
    networkTotal,
    metadata,
    savedProfiles[accountId],
    grossApyFor(accountId, target.stake),
  );
}

export { readOnlyNear };
