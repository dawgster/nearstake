import type { DiscoveryView } from '@/types';

const PATHS: Record<DiscoveryView, string> = {
  discover: '/',
  plan: '/plan',
  portfolio: '/portfolio',
  control: '/control',
};

const VALIDATOR_PATH_PATTERN = /^\/validator\/([^/]+)\/?$/;

export function pathForView(view: DiscoveryView) {
  return PATHS[view];
}

export function validatorPath(accountId: string) {
  return `/validator/${encodeURIComponent(accountId)}`;
}

/** The account behind a share link, or undefined for any other path. */
export function validatorIdFromPath(pathname: string): string | undefined {
  const match = VALIDATOR_PATH_PATTERN.exec(pathname);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function viewFromPath(pathname: string): DiscoveryView {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (VALIDATOR_PATH_PATTERN.test(normalized)) return 'discover';
  const match = (Object.keys(PATHS) as DiscoveryView[]).find((view) => PATHS[view] === normalized);
  return match ?? 'discover';
}
