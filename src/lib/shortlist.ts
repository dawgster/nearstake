import { BASE_SHORTLIST_LIMIT, CREATOR_POOL_ID, CREATOR_SHORTLIST_LIMIT } from '@/config';

export function shortlistLimit(accountIds: string[]) {
  return accountIds.includes(CREATOR_POOL_ID) ? CREATOR_SHORTLIST_LIMIT : BASE_SHORTLIST_LIMIT;
}

export function addToShortlist(accountIds: string[], accountId: string) {
  if (!accountId || accountIds.includes(accountId)) return accountIds;
  const nextLimit = accountId === CREATOR_POOL_ID ? CREATOR_SHORTLIST_LIMIT : shortlistLimit(accountIds);
  return accountIds.length < nextLimit ? [...accountIds, accountId] : accountIds;
}
