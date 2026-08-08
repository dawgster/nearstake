import { META_POOL_VALIDATOR_APP, META_POOL_VOTE_CONTRACT } from '@/config';
import { readOnlyNear } from '@/lib/validators';

const VOTING_POWER_DIGITS = 24;

interface MetaPoolVotePositionResponse {
  votable_contract: string;
  id: string;
  current_votes: string;
  vote_timestamp: number;
}

export interface MetaPoolVotingState {
  availableVotingPower: string;
  usedVotingPower: string;
  validatorVotes: Record<string, string>;
  validatorVoteTimestamps: Record<string, number>;
}

export interface VoteExpiryStatus {
  expiresAt: number;
  daysRemaining: number;
  state: 'healthy' | 'due-soon' | 'expired';
}

export const META_POOL_VOTE_LIFETIME_DAYS = 60;

/**
 * NEAR contracts variously report time in milliseconds, microseconds or
 * nanoseconds. Guessing wrong here is silent and total: read a nanosecond value
 * as milliseconds and every vote is "healthy" until the year 55,000, so the
 * expiry warning and the refresh flow never fire at all. Normalize by
 * magnitude, and surface an implausible value instead of scaling it.
 */
export function normalizeContractTimestampMs(timestamp: number): number {
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new Error('Meta Pool returned an invalid vote timestamp.');
  // Boundaries sit between plausible present-day values in each unit:
  // ms ≈ 1.7e12, µs ≈ 1.7e15, ns ≈ 1.7e18.
  const milliseconds = timestamp >= 1e17 ? timestamp / 1e6
    : timestamp >= 1e14 ? timestamp / 1e3
      : timestamp;
  // Anything outside 2020–2100 means the unit guess was wrong, not that the
  // vote is ancient or futuristic.
  if (milliseconds < 1.5e12 || milliseconds > 4.1e12) {
    throw new Error('Meta Pool returned a vote timestamp outside the supported range.');
  }
  return milliseconds;
}

export function voteExpiryStatus(voteTimestamp: number, now = Date.now()): VoteExpiryStatus {
  const lifetime = META_POOL_VOTE_LIFETIME_DAYS * 24 * 60 * 60 * 1000;
  const expiresAt = normalizeContractTimestampMs(voteTimestamp) + lifetime;
  const daysRemaining = Math.max(0, Math.ceil((expiresAt - now) / (24 * 60 * 60 * 1000)));
  return { expiresAt, daysRemaining, state: expiresAt <= now ? 'expired' : daysRemaining <= 7 ? 'due-soon' : 'healthy' };
}

export interface MetaPoolVoteTarget {
  validatorId: string;
  weight: number;
  votingPower: string;
}

export interface MetaPoolVoteAction {
  validatorId: string;
  methodName: 'vote' | 'rebalance' | 'unvote';
  currentVotingPower: string;
  targetVotingPower: string;
}

export interface MetaPoolVotePlan {
  targets: MetaPoolVoteTarget[];
  actions: MetaPoolVoteAction[];
  redistributableVotingPower: string;
}

function parseU128(value: string, field: string) {
  if (!/^\d+$/.test(value)) throw new Error(`Meta Pool returned an invalid ${field}.`);
  const parsed = BigInt(value);
  if (parsed < 0n || parsed >= (1n << 128n)) throw new Error(`Meta Pool returned an out-of-range ${field}.`);
  return parsed;
}

export function parseVotingPower(value: string): bigint {
  const normalized = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{0,24})?$/.test(normalized)) {
    throw new Error('Enter voting power with up to 24 decimal places.');
  }

  const [whole, fraction = ''] = normalized.split('.');
  return (BigInt(whole) * (10n ** 24n)) + BigInt(fraction.padEnd(VOTING_POWER_DIGITS, '0') || '0');
}

export function formatVotingPower(value: bigint, maxDecimals = 2): string {
  const whole = value / (10n ** 24n);
  const fraction = (value % (10n ** 24n))
    .toString()
    .padStart(VOTING_POWER_DIGITS, '0')
    .slice(0, maxDecimals)
    .replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}`;
}

export function buildMetaPoolVotePlan(
  totalVotingPower: string,
  weights: Record<string, number>,
  currentVotes: Record<string, string>,
  availableVotingPower: string,
): MetaPoolVotePlan {
  const total = parseVotingPower(totalVotingPower);
  const entries = Object.entries(weights);
  if (entries.length === 0) throw new Error('Choose at least one validator.');

  const weightTotal = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (weightTotal !== 100) throw new Error('Validator weights must total 100%.');
  if (entries.some(([, weight]) => !Number.isInteger(weight) || weight < 0 || weight > 100)) {
    throw new Error('Validator weights must be whole percentages between 0 and 100.');
  }

  const normalizedCurrentVotes = Object.fromEntries(entries.map(([validatorId]) => [
    validatorId,
    parseU128(currentVotes[validatorId] ?? '0', 'validator vote position'),
  ]));
  const available = parseU128(availableVotingPower, 'available voting power');
  const selectedCurrent = Object.values(normalizedCurrentVotes).reduce((sum, value) => sum + value, 0n);
  const redistributable = available + selectedCurrent;
  if (total > redistributable) {
    throw new Error(`You can distribute up to ${formatVotingPower(redistributable, 4)} VP across this shortlist.`);
  }

  const targets = entries.map(([validatorId, weight]) => ({
    validatorId,
    weight,
    votingPower: ((total * BigInt(weight)) / 100n).toString(),
  }));
  const allocated = targets.reduce((sum, target) => sum + BigInt(target.votingPower), 0n);
  const residual = total - allocated;
  if (residual > 0n) {
    const residualIndex = targets.reduce((best, target, index, list) => (
      target.weight > list[best].weight ? index : best
    ), 0);
    targets[residualIndex].votingPower = (BigInt(targets[residualIndex].votingPower) + residual).toString();
  }

  const actions = targets.flatMap<MetaPoolVoteAction>((target) => {
    const current = normalizedCurrentVotes[target.validatorId];
    const next = BigInt(target.votingPower);
    if (current === next) return [];
    if (next === 0n) {
      return [{ validatorId: target.validatorId, methodName: 'unvote', currentVotingPower: current.toString(), targetVotingPower: '0' }];
    }
    return [{
      validatorId: target.validatorId,
      methodName: current === 0n ? 'vote' : 'rebalance',
      currentVotingPower: current.toString(),
      targetVotingPower: next.toString(),
    }];
  }).sort((a, b) => {
    const aReleases = BigInt(a.targetVotingPower) < BigInt(a.currentVotingPower);
    const bReleases = BigInt(b.targetVotingPower) < BigInt(b.currentVotingPower);
    return Number(bReleases) - Number(aReleases);
  });

  return { targets, actions, redistributableVotingPower: redistributable.toString() };
}

export async function fetchMetaPoolVotingState(voterId: string): Promise<MetaPoolVotingState> {
  const [availableVotingPower, usedVotingPower, positions] = await Promise.all([
    readOnlyNear.view<string>(META_POOL_VOTE_CONTRACT, 'get_available_voting_power', { voter_id: voterId }),
    readOnlyNear.view<string>(META_POOL_VOTE_CONTRACT, 'get_used_voting_power', { voter_id: voterId }),
    readOnlyNear.view<MetaPoolVotePositionResponse[]>(META_POOL_VOTE_CONTRACT, 'get_votes_by_voter', { voter_id: voterId }),
  ]);

  if (typeof availableVotingPower !== 'string' || typeof usedVotingPower !== 'string' || !Array.isArray(positions)) {
    throw new Error('Meta Pool did not return a complete voting-power state.');
  }
  parseU128(availableVotingPower, 'available voting power');
  parseU128(usedVotingPower, 'used voting power');
  const validatorVotes = Object.fromEntries(positions
    .filter((position) => position.votable_contract === META_POOL_VALIDATOR_APP)
    .map((position) => {
      parseU128(position.current_votes, 'validator vote position');
      return [position.id, position.current_votes];
    }));
  const validatorVoteTimestamps = Object.fromEntries(positions
    .filter((position) => position.votable_contract === META_POOL_VALIDATOR_APP)
    .map((position) => [position.id, position.vote_timestamp]));

  return { availableVotingPower, usedVotingPower, validatorVotes, validatorVoteTimestamps };
}
