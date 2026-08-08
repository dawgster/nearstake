export const NetworkId = 'mainnet' as const;
export const CREATOR_POOL_ID = 'zolanear.pool.near';
export const BASE_SHORTLIST_LIMIT = 10;
export const CREATOR_SHORTLIST_LIMIT = 11;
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
export const PROFILE_API_BASE_URL = import.meta.env.VITE_PROFILE_API_BASE_URL?.replace(/\/$/, '') as string | undefined;
export const VALIDATOR_HISTORY_API_BASE_URL = import.meta.env.VITE_VALIDATOR_HISTORY_API_BASE_URL?.replace(/\/$/, '') as string | undefined;
