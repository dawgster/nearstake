import { SHORTLIST_MAX } from '@/config';

/** True once no further validator can be added without breaking the weighting. */
export function shortlistAtCapacity(accountIds: string[]) {
  return accountIds.length >= SHORTLIST_MAX;
}

/**
 * Adds a validator unless it is already there, or the list has reached the
 * ceiling where whole-percentage weights stop working. The ten-match target is
 * deliberately not enforced here — it is a goal the UI shows, not a limit.
 */
export function addToShortlist(accountIds: string[], accountId: string) {
  if (!accountId || accountIds.includes(accountId)) return accountIds;
  return shortlistAtCapacity(accountIds) ? accountIds : [...accountIds, accountId];
}
