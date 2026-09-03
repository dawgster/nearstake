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
/**
 * A staking pool's reward fee is the share it keeps. At 100% the delegator
 * receives nothing at all, so such a pool is not a candidate for discovery no
 * matter how it scores on uptime or decentralization — the whole proposition
 * is "stake here and earn". Two of these were live on mainnet during QA
 * (`svrn_bitwise.poolv1.near`, `shitzuapes-nf.pool.near`) and were being dealt,
 * shortlisted and staked with only a quiet "0.00% APY" as the signal.
 */
export const MAX_USEFUL_FEE_PERCENT = 100;
export const GAS_PER_STAKE = '50000000000000';
export const GAS_PER_META_VOTE = '50000000000000';
export const META_POOL_REFRESH_DEPOSIT = '10000000000000000000000';
export const GAS_PER_STAKE_MANAGEMENT = '50000000000000';
export const GAS_RESERVE_YOCTO = 250000000000000000000000n;
export const META_POOL_VOTE_CONTRACT = 'mpdao-vote.near';
export const META_POOL_VALIDATOR_APP = 'metastaking.app';
export const FASTNEAR_API = 'https://api.fastnear.com';
/**
 * The mainnet JSON-RPC this app talks to directly. It matches the endpoint
 * near-kit uses for every other read, so there is one host to reason about.
 *
 * Explicitly NOT `rpc.mainnet.near.org`: that endpoint is deprecated and now
 * answers essentially every request with HTTP 429 and the body "WARNING! THIS
 * ENDPOINT IS DEPRECATED! STOP USING IT NOW!". Worse for a browser, its 429
 * carries no `access-control-allow-origin`, so the failure arrives as an opaque
 * CORS error rather than a status code.
 */
export const MAINNET_RPC_URL = 'https://free.rpc.fastnear.com';
/**
 * NEAR's maximum annual issuance, as a percentage of total supply. A protocol
 * parameter, not an observation:
 *
 *   EXPERIMENTAL_protocol_config -> max_inflation_rate: [1, 40]   = 2.5%
 *                                  protocol_reward_rate: [0, 1]   = 0%
 *
 * The second line matters as much as the first: the protocol treasury's cut is
 * currently zero, so stakers receive the whole 2.5% rather than the 90% share
 * that older write-ups describe. Both are governance parameters that change on
 * the order of years, which is why this is a constant rather than a live read
 * of an EXPERIMENTAL_ endpoint on the critical path of every page.
 *
 * Re-check with:
 *   curl -s -X POST https://free.rpc.fastnear.com/ -H 'content-type: application/json' \
 *     -d '{"jsonrpc":"2.0","id":"x","method":"EXPERIMENTAL_protocol_config","params":{"finality":"final"}}' \
 *     | grep -o '"max_inflation_rate":\[[0-9,]*\]'
 *
 * Measured against the chain when this landed: the network minted 99.1% of the
 * cap over the sampled epoch, so treating issuance as the full 2.5% overstates
 * a validator's yield by about 1%. The previous method was out by ~9.5% in the
 * other direction, for the reason described in `grossApyPercent`.
 */
export const MAX_INFLATION_RATE_PERCENT = 2.5;

/**
 * Network-wide gross staking yield, for the last resort where neither this
 * validator's paid reward nor the live supply/stake figures are available
 * (demo snapshot, missing reward entry).
 *
 * Issuance is a share of *total supply*, but it is paid to *stakers only*, so
 * the yield on staked NEAR is the inflation rate divided by the staked share:
 *
 *   2.5% / 47.6% staked  =  5.25%
 *
 * Measured 2026-09-03: 621,614,847 NEAR staked of 1,305,313,024 total. The
 * staked share drifts slowly, so this is refreshed on the order of years along
 * with the rate above.
 *
 * It replaced a flat 4.6%, which was ~12% low because it was a guess at the
 * yield rather than a derivation from the issuance rate.
 */
export const FALLBACK_NETWORK_GROSS_APY_PERCENT = 5.25;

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
