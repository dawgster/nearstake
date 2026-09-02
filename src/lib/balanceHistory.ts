// Daily balance snapshots, browser-local.
//
// "Is my NEAR going up?" needs a time series, and NEAR exposes balances only
// at the present moment — there is no public history endpoint for an account's
// worth. So NearStake records one snapshot per day, taken when the control
// room is opened: liquid + staked + unbonding, the number that only rises
// when rewards actually land (moving NEAR into a pool shifts it between
// buckets without changing the total). Local-only, like the rest of the
// session data; it accumulates as the owner keeps coming back.

const STORAGE_KEY = 'nearstake:balance-history:v1';
const MAX_AGE_DAYS = 365;

export interface BalanceSnapshot {
  date: string;
  /** Liquid + staked + unbonding, exact yoctoNEAR string. */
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
