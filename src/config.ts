export const NetworkId = 'mainnet' as const;
export const CREATOR_POOL_ID = 'zolanear.pool.near';
/**
 * Bumped whenever the deck changes shape — eligibility rules, band cuts, or
 * wave quotas. A saved session stores the order it was swiping through; if the
 * deck is rebuilt differently, replaying that order pins the user to a deck
 * that no longer exists and hides everything the change was meant to surface.
 *
 * v2: endorsement-only chunk validators became eligible, which took the pool
 * count from 90 to 346 and added the entire sub-590k NEAR long tail.
 */
export const DECK_ALGORITHM_VERSION = 2;

/**
 * A suggestion, not a cap. Ten is enough validators for the diversification to
 * mean something and few enough to stay reviewable in one wallet prompt, so the
 * UI aims there — but passing it is allowed and the deck keeps dealing.
 */
export const SHORTLIST_TARGET = 10;

/**
 * The hard ceiling, and it is arithmetic rather than taste. Allocation weights
 * are whole percentages that must total 100, so beyond 100 validators some
 * would be assigned 0% and silently dropped from the plan by `buildAllocations`.
 *
 * Long before that it is impractical: every validator is one more transaction
 * to sign, and the flat 0.25 NEAR gas reserve covers roughly fifty of them.
 */
export const SHORTLIST_MAX = 100;
// NEP-413 recipient: names the relying party inside the signed payload, so a
// signature produced for NearStake cannot be replayed at another app. The
// domain is used rather than a `.near` account because it is the identity the
// project demonstrably controls.
export const PROFILE_RECIPIENT = 'nearstake.date';
export const GAS_PER_STAKE = '50000000000000';
export const GAS_PER_META_VOTE = '50000000000000';
export const META_POOL_REFRESH_DEPOSIT = '10000000000000000000000';
export const GAS_PER_STAKE_MANAGEMENT = '50000000000000';
export const GAS_RESERVE_YOCTO = 250000000000000000000000n;
export const META_POOL_VOTE_CONTRACT = 'mpdao-vote.near';
export const META_POOL_VALIDATOR_APP = 'metastaking.app';
export const FASTNEAR_API = 'https://api.fastnear.com';
/**
 * Fallback gross staking yield used when neither the RPC exposes per-validator
 * rewards nor the epoch duration could be measured (roughly 4.5-5.5% in 2026).
 * The primary source is the `validator_reward_paid_prev_epoch` field on the
 * validators RPC annualized with a measured epochs-per-year figure.
 */
export const PROTOCOL_BASE_APY_PERCENT = 4.6;

/**
 * A protocol constant, not an observation: NEAR epochs are always 43,200
 * blocks. What drifts is the block time, which is why the epochs-per-year
 * figure used for APY is *measured* from block timestamps rather than derived
 * from this number alone.
 */
export const BLOCKS_PER_EPOCH = 43_200;

/** Used until an epoch duration has been measured from the chain. */
export const FALLBACK_EPOCH_SECONDS = 7.3 * 60 * 60;
export const PROFILE_API_BASE_URL = import.meta.env.VITE_PROFILE_API_BASE_URL?.replace(/\/$/, '') as string | undefined;
export const VALIDATOR_HISTORY_API_BASE_URL = import.meta.env.VITE_VALIDATOR_HISTORY_API_BASE_URL?.replace(/\/$/, '') as string | undefined;
