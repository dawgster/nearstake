/**
 * Six, which is what fits the panel without it needing to scroll. Past that a
 * suggestion list stops being a shortlist and starts being a directory — and
 * one more typed character is a better filter than a scrollbar.
 */
export const MAX_POOL_SUGGESTIONS = 6;

/**
 * Ranks a prefix match above a match in the middle of the id.
 *
 * Typing "zola" should put `zolanear.pool.near` first, not whatever happens to
 * come first among the pools that merely contain those letters somewhere. Pool
 * ids are long and share suffixes — `.poolv1.near` is in most of them — so a
 * plain substring filter puts the thing you are typing behind a dozen it
 * matched incidentally.
 *
 * `options` is expected largest-stake-first, and that order is preserved within
 * each of the two groups.
 */
export function rankPoolMatches(options: string[], query: string, limit = MAX_POOL_SUGGESTIONS) {
  const needle = query.trim().toLowerCase();
  if (!needle) return options.slice(0, limit);
  const prefix: string[] = [];
  const contains: string[] = [];
  for (const option of options) {
    const haystack = option.toLowerCase();
    if (haystack.startsWith(needle)) prefix.push(option);
    else if (haystack.includes(needle)) contains.push(option);
    if (prefix.length >= limit) break;
  }
  return [...prefix, ...contains].slice(0, limit);
}
