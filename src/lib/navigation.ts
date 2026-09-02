import type { DiscoveryView } from '@/types';

const PATHS: Record<DiscoveryView, string> = {
  discover: '/',
  plan: '/plan',
  control: '/control',
  'control-positions': '/control/positions',
};

/**
 * Paths that no longer own a view but are still sitting in bookmarks and shared
 * links. `/portfolio` was the standalone "My stake" page before it became the
 * control center's Positions tab.
 */
const LEGACY_PATHS: Record<string, DiscoveryView> = {
  '/portfolio': 'control-positions',
};

const VALIDATOR_PATH_PATTERN = /^\/validator\/([^/]+)\/?$/;
const MIX_PATH_PATTERN = /^\/mix\/([a-f\d]{4,32})\/?$/;

export function pathForView(view: DiscoveryView) {
  return PATHS[view];
}

export function validatorPath(accountId: string) {
  return `/validator/${encodeURIComponent(accountId)}`;
}

export function mixPath(mixId: string) {
  return `/mix/${mixId}`;
}

/** The account behind a share link, or undefined for any other path. */
export function validatorIdFromPath(pathname: string): string | undefined {
  const match = VALIDATOR_PATH_PATTERN.exec(pathname);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function mixIdFromPath(pathname: string): string | undefined {
  const match = MIX_PATH_PATTERN.exec(pathname);
  return match ? match[1] : undefined;
}

export function viewFromPath(pathname: string): DiscoveryView {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (VALIDATOR_PATH_PATTERN.test(normalized) || MIX_PATH_PATTERN.test(normalized)) return 'discover';
  const match = (Object.keys(PATHS) as DiscoveryView[]).find((view) => PATHS[view] === normalized);
  return match ?? LEGACY_PATHS[normalized] ?? 'discover';
}
