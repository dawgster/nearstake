import { describe, expect, it } from 'vitest';
import { pathForView, viewFromPath } from '@/lib/navigation';
import type { DiscoveryView } from '@/types';

const VIEWS: DiscoveryView[] = ['discover', 'plan', 'portfolio', 'control'];

describe('view routing', () => {
  it('round-trips every view through its path', () => {
    VIEWS.forEach((view) => {
      expect(viewFromPath(pathForView(view))).toBe(view);
    });
  });

  it('tolerates a trailing slash', () => {
    expect(viewFromPath('/plan/')).toBe('plan');
    expect(viewFromPath('/')).toBe('discover');
    expect(viewFromPath('')).toBe('discover');
  });

  it('falls back to discovery for an unknown path', () => {
    expect(viewFromPath('/nope')).toBe('discover');
  });
});
