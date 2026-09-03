import { FASTNEAR_API } from '@/config';
import { parseNearToYocto } from '@/lib/allocation';
import { readOnlyNear } from '@/lib/validators';

interface FastNearPoolRow {
  pool_id: string;
  last_update_block_height: number | null;
}

interface FastNearStakingResponse {
  account_id: string;
  pools: FastNearPoolRow[];
}

interface PoolAccountResponse {
  account_id: string;
  unstaked_balance: string;
  staked_balance: string;
  can_withdraw: boolean;
}

export interface StakingPosition {
  poolId: string;
  stakedBalanceYocto: string;
  unstakedBalanceYocto: string;
  canWithdraw: boolean;
  relationshipBlockHeight?: number;
}

export interface StakingPortfolio {
  accountId: string;
  positions: StakingPosition[];
  discoveryComplete: boolean;
  /**
   * Every pool was discovered AND every balance verified, so the totals are the
   * whole account. False means positions are missing and any sum built from
   * them understates the truth — callers that persist a total (the daily
   * balance history) must not record one.
   */
  totalsComplete: boolean;
  warning?: string;
}

export interface UnstakePlan {
  poolId: string;
  amountYocto: string;
  methodName: 'unstake' | 'unstake_all';
  args: { amount: string } | Record<string, never>;
}

export interface PortfolioTotals {
  staked: bigint;
  unbonding: bigint;
  withdrawable: bigint;
}

function isAccountId(value: string) {
  return value.length >= 2 && value.length <= 64 && /^[a-z0-9._-]+$/.test(value);
}

function parseYocto(value: string, label: string) {
  if (!/^\d+$/.test(value)) throw new Error(`The staking pool returned an invalid ${label}.`);
  return BigInt(value);
}

function validatePoolAccount(poolId: string, accountId: string, account: PoolAccountResponse | undefined): StakingPosition {
  if (!account || account.account_id !== accountId || typeof account.can_withdraw !== 'boolean') {
    throw new Error(`${poolId} did not return a valid staking account.`);
  }
  parseYocto(account.staked_balance, 'staked balance');
  parseYocto(account.unstaked_balance, 'unstaked balance');
  return {
    poolId,
    stakedBalanceYocto: account.staked_balance,
    unstakedBalanceYocto: account.unstaked_balance,
    canWithdraw: account.can_withdraw,
  };
}

export async function readStakingPoolAccount(poolId: string, accountId: string): Promise<StakingPosition> {
  if (!isAccountId(poolId) || !isAccountId(accountId)) throw new Error('Invalid NEAR account ID.');
  const account = await readOnlyNear.view<PoolAccountResponse>(poolId, 'get_account', { account_id: accountId });
  return validatePoolAccount(poolId, accountId, account);
}

async function discoverPoolRows(accountId: string) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${FASTNEAR_API}/v1/account/${encodeURIComponent(accountId)}/staking`, { signal: controller.signal });
    if (!response.ok) throw new Error(`FastNEAR returned HTTP ${response.status}.`);
    const payload = await response.json() as FastNearStakingResponse;
    if (payload.account_id !== accountId || !Array.isArray(payload.pools)) throw new Error('FastNEAR returned an invalid staking relationship list.');
    return payload.pools.filter((row) => row && isAccountId(row.pool_id)).slice(0, 200);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results: Array<PromiseSettledResult<R>> = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: 'fulfilled', value: await mapper(items[index]) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

export async function fetchStakingPortfolio(accountId: string, extraPoolIds: string[] = []): Promise<StakingPortfolio> {
  if (!isAccountId(accountId)) throw new Error('Invalid connected NEAR account ID.');
  let rows: FastNearPoolRow[] = [];
  let discoveryComplete = true;
  let warning: string | undefined;
  try {
    rows = await discoverPoolRows(accountId);
  } catch {
    discoveryComplete = false;
    warning = 'Pool discovery is temporarily unavailable. Showing positions found in your current NearStake shortlist.';
  }

  const relationshipHeights = new Map(rows.map((row) => [row.pool_id, row.last_update_block_height ?? undefined]));
  const poolIds = [...new Set([...rows.map((row) => row.pool_id), ...extraPoolIds.filter(isAccountId)])];
  const results = await mapWithConcurrency(poolIds, 8, (poolId) => readStakingPoolAccount(poolId, accountId));
  const failedVerifications = results.filter((result) => result.status === 'rejected').length;
  if (failedVerifications > 0) {
    const verificationWarning = `${failedVerifications} discovered pool balance${failedVerifications === 1 ? '' : 's'} could not be verified and ${failedVerifications === 1 ? 'is' : 'are'} excluded from these totals.`;
    warning = warning ? `${warning} ${verificationWarning}` : verificationWarning;
  }
  const positions = results.flatMap((result) => {
    if (result.status !== 'fulfilled') return [];
    const staked = BigInt(result.value.stakedBalanceYocto);
    const unstaked = BigInt(result.value.unstakedBalanceYocto);
    if (staked === 0n && unstaked === 0n) return [];
    return [{ ...result.value, relationshipBlockHeight: relationshipHeights.get(result.value.poolId) }];
  }).sort((a, b) => {
    if (a.canWithdraw !== b.canWithdraw) return a.canWithdraw ? -1 : 1;
    const aTotal = BigInt(a.stakedBalanceYocto) + BigInt(a.unstakedBalanceYocto);
    const bTotal = BigInt(b.stakedBalanceYocto) + BigInt(b.unstakedBalanceYocto);
    return aTotal > bTotal ? -1 : 1;
  });

  return { accountId, positions, discoveryComplete, totalsComplete: discoveryComplete && failedVerifications === 0, warning };
}

export function portfolioTotals(positions: StakingPosition[]): PortfolioTotals {
  return positions.reduce<PortfolioTotals>((totals, position) => {
    totals.staked += BigInt(position.stakedBalanceYocto);
    if (position.canWithdraw) totals.withdrawable += BigInt(position.unstakedBalanceYocto);
    else totals.unbonding += BigInt(position.unstakedBalanceYocto);
    return totals;
  }, { staked: 0n, unbonding: 0n, withdrawable: 0n });
}

export function buildUnstakePlan(position: StakingPosition, amountNear: string, unstakeAll = false): UnstakePlan {
  const staked = parseYocto(position.stakedBalanceYocto, 'staked balance');
  if (staked === 0n) throw new Error('This position has no active stake to unstake.');
  if (unstakeAll) return { poolId: position.poolId, amountYocto: staked.toString(), methodName: 'unstake_all', args: {} };

  const amount = parseNearToYocto(amountNear);
  if (amount <= 0n) throw new Error('Unstake amount must be greater than zero.');
  if (amount > staked) throw new Error('Unstake amount exceeds the current staked balance.');
  if (amount === staked) return { poolId: position.poolId, amountYocto: amount.toString(), methodName: 'unstake_all', args: {} };
  return { poolId: position.poolId, amountYocto: amount.toString(), methodName: 'unstake', args: { amount: amount.toString() } };
}
