// Daily balance snapshots, browser-local.
//
// "Is my NEAR going up?" needs a time series, and NEAR exposes balances only
// at the present moment — there is no public history endpoint for an account's
// worth. So NearStake records one snapshot per day, taken when the control
// center is opened: liquid + staked + unbonding + withdrawable. That is every
// bucket the account's NEAR can sit in, which is the point — staking, waiting
// out an unbonding period and withdrawing all move NEAR between buckets
// without changing the sum, so the line moves only when rewards land or gas
// is burned. Omitting any bucket would report a transfer as a loss.
// Local-only, like the rest of the session data; it accumulates as the owner
// keeps coming back.

const STORAGE_KEY = 'nearstake:balance-history:v2';
/**
 * v1 totals were summed as liquid + staked + unbonding, omitting the
 * withdrawable bucket. Those points cannot be repaired — the withdrawable
 * balance on a past date is not recoverable — and plotting them beside
 * correctly-summed points draws a step on the day of the fix that never
 * happened. So v1 is dropped rather than migrated.
 */
const LEGACY_STORAGE_KEY = 'nearstake:balance-history:v1';
const MAX_AGE_DAYS = 365;

export interface BalanceSnapshot {
  date: string;
  /** Liquid + staked + unbonding + withdrawable, exact yoctoNEAR string. */
  totalYocto: string;
}

function loadAll(): Record<string, BalanceSnapshot[]> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, BalanceSnapshot[]> = {};
    for (const [accountId, series] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(series)) continue;
      clean[accountId] = series.filter((snapshot): snapshot is BalanceSnapshot =>
        typeof snapshot?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.date)
        && typeof snapshot?.totalYocto === 'string' && /^\d+$/.test(snapshot.totalYocto));
    }
    return clean;
  } catch {
    return {};
  }
}

export function dropLegacyBalanceHistory() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // A storage that refuses removal is not worth failing a page load over.
  }
}

export function getBalanceHistory(accountId: string): BalanceSnapshot[] {
  return loadAll()[accountId] ?? [];
}

/** Upserts today's snapshot and returns the pruned, date-sorted series. */
export function recordBalanceSnapshot(accountId: string, totalYocto: string): BalanceSnapshot[] {
  if (typeof localStorage === 'undefined' || !/^\d+$/.test(totalYocto)) return getBalanceHistory(accountId);
  const all = loadAll();
  const series = all[accountId] ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const existing = series.find((snapshot) => snapshot.date === today);
  if (existing) existing.totalYocto = totalYocto;
  else series.push({ date: today, totalYocto });
  const cutoff = new Date(Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const pruned = series.filter((snapshot) => snapshot.date >= cutoff).sort((a, b) => a.date.localeCompare(b.date));
  all[accountId] = pruned;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // A full quota must not break the control center over a chart.
  }
  return pruned;
}
