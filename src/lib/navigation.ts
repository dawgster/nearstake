import type { DiscoveryView } from '@/types';

const PATHS: Record<DiscoveryView, string> = {
  discover: '/',
  plan: '/plan',
  portfolio: '/portfolio',
  control: '/control',
};

export function pathForView(view: DiscoveryView) {
  return PATHS[view];
}

export function viewFromPath(pathname: string): DiscoveryView {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const match = (Object.keys(PATHS) as DiscoveryView[]).find((view) => PATHS[view] === normalized);
  return match ?? 'discover';
}
