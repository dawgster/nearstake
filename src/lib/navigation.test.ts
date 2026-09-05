import { describe, expect, it } from 'vitest';
import { isKnownPath, pathForView, validatorIdFromPath, validatorPath, viewFromPath } from '@/lib/navigation';

describe('validator share links', () => {
  it('builds and parses /validator/:id paths', () => {
    const path = validatorPath('aurora.poolv1.near');
    expect(path).toBe('/validator/aurora.poolv1.near');
    expect(validatorIdFromPath(path)).toBe('aurora.poolv1.near');
  });

  it('escapes account ids that need it and decodes them back exactly', () => {
    // Not a real NEAR account shape, but the round trip must hold for anything
    // the URL layer accepts.
    const path = validatorPath('weird id%2Fnear.test');
    expect(path).toBe('/validator/weird%20id%252Fnear.test');
    expect(validatorIdFromPath(path)).toBe('weird id%2Fnear.test');
  });

  it('tolerates a trailing slash', () => {
    expect(validatorIdFromPath('/validator/aurora.poolv1.near/')).toBe('aurora.poolv1.near');
  });

  it('rejects look-alike paths rather than guessing an account', () => {
    expect(validatorIdFromPath('/validator/')).toBeUndefined();
    expect(validatorIdFromPath('/validator/a/b')).toBeUndefined();
    expect(validatorIdFromPath('/validators/aurora.poolv1.near')).toBeUndefined();
    expect(validatorIdFromPath('/portfolio/validator/x')).toBeUndefined();
    expect(validatorIdFromPath('/')).toBeUndefined();
  });

  it('resolves validator paths to the discover view', () => {
    expect(viewFromPath('/validator/aurora.poolv1.near')).toBe('discover');
    expect(viewFromPath('/validator/aurora.poolv1.near/')).toBe('discover');
  });
});

describe('view routing', () => {
  it('round-trips every known view', () => {
    for (const view of ['discover', 'plan', 'control', 'control-positions', 'studio'] as const) {
      expect(viewFromPath(pathForView(view))).toBe(view);
    }
  });

  it('routes /studio to the owner studio page', () => {
    // The studio was a modal over the deck; it is a page now, so the URL has to
    // survive a reload and a shared link rather than resolving to discovery.
    expect(viewFromPath('/studio')).toBe('studio');
    expect(viewFromPath('/studio/')).toBe('studio');
    expect(pathForView('studio')).toBe('/studio');
  });

  it('lands the old /portfolio links on the tab that replaced that page', () => {
    // "My stake" was folded into the control center; bookmarks and shared
    // links to it must not silently drop the visitor on discovery.
    expect(viewFromPath('/portfolio')).toBe('control-positions');
    expect(viewFromPath('/portfolio/')).toBe('control-positions');
  });

  it('falls back to discover for unknown paths', () => {
    expect(viewFromPath('/nope')).toBe('discover');
  });
});

describe('isKnownPath', () => {
  it('recognises every route the app actually serves', () => {
    for (const path of ['/', '/plan', '/control', '/control/positions', '/studio', '/portfolio', '/validator/aurora.pool.near', '/mix/abcd1234']) {
      expect(isKnownPath(path)).toBe(true);
    }
  });

  it('recognises trailing slashes as the same route', () => {
    expect(isKnownPath('/plan/')).toBe(true);
    expect(isKnownPath('/control/positions/')).toBe(true);
  });

  it('rejects paths the app has no route for', () => {
    // viewFromPath answers "discover" for all of these, which is the right
    // landing behaviour but makes a typo look like an ordinary visit.
    for (const path of ['/nonexistent-page', '/control/nope', '/mix/not-hex']) {
      expect(isKnownPath(path)).toBe(false);
      expect(viewFromPath(path)).toBe('discover');
    }
  });
});
