/**
 * One-time rename of the `poolside:` storage prefix to `nearstake:`.
 *
 * The activity ledger is a user's own record of what they sent to their wallet,
 * so dropping it on a rebrand would silently destroy the one thing Poolside
 * asked them to keep. This copies each key across and removes the old one.
 *
 * Safe to delete once no browser is likely to still hold `poolside:` keys.
 */

const RENAMED_KEYS = [
  ['poolside:operations:v2', 'nearstake:operations:v2'],
  ['poolside:portfolio-targets:v1', 'nearstake:portfolio-targets:v1'],
  ['poolside:validator-profiles:v1', 'nearstake:validator-profiles:v1'],
  ['poolside:discovery-session:v1', 'nearstake:discovery-session:v1'],
] as const;

export function migratePoolsideStorage() {
  if (typeof localStorage === 'undefined') return 0;
  let migrated = 0;

  RENAMED_KEYS.forEach(([from, to]) => {
    try {
      const value = localStorage.getItem(from);
      if (value === null) return;
      // Never clobber data already written under the new name.
      if (localStorage.getItem(to) === null) {
        localStorage.setItem(to, value);
        migrated += 1;
      }
      localStorage.removeItem(from);
    } catch {
      // A storage that refuses reads or writes is not worth failing a page
      // load over; the app simply starts fresh under the new keys.
    }
  });

  return migrated;
}
