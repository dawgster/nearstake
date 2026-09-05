import { describe, expect, it } from 'vitest';
import { DECK_ALGORITHM_VERSION } from '@/config';
import { clearSession, readSession, restoreDeckOrder, writeSession } from '@/lib/session';
import type { ValidatorProfile } from '@/types';

const validator = (accountId: string): ValidatorProfile => ({
  accountId, stakeYocto: '100', stakeBand: 'emerging', rank: 1, uptime: 99,
  blocksProduced: 1, blocksExpected: 1, chunksProduced: 1, chunksExpected: 1, endorsementsProduced: 1, endorsementsExpected: 1,
  title: '', tagline: '', bio: '', funFact: '', idealDelegator: '', accent: 'tomato', imagePosition: 0,
});

const session = {
  likedIds: ['a.pool.near', 'b.pool.near'],
  currentIndex: 7,
  passed: 5,
  view: 'plan' as const,
  deckOrder: ['b.pool.near', 'a.pool.near', 'c.pool.near'],
  epochStartHeight: 1234,
};

describe('discovery session', () => {
  it('survives a round trip, which is what a wallet redirect depends on', () => {
    expect(writeSession(session)).toBe(true);
    expect(readSession()).toMatchObject(session);
  });

  it('expires rather than restoring a stale shortlist', () => {
    writeSession(session);
    const thirteenHoursLater = Date.now() + (13 * 60 * 60 * 1000);
    expect(readSession(thirteenHoursLater)).toBeUndefined();
  });

  it('ignores anything that is not a well-formed session', () => {
    localStorage.setItem('nearstake:discovery-session:v1', '{"version":1,"likedIds":"not-an-array"}');
    expect(readSession()).toBeUndefined();
    localStorage.setItem('nearstake:discovery-session:v1', 'not json at all');
    expect(readSession()).toBeUndefined();
    localStorage.setItem('nearstake:discovery-session:v1', JSON.stringify({ ...session, version: 99 }));
    expect(readSession()).toBeUndefined();
    localStorage.setItem('nearstake:discovery-session:v1', JSON.stringify({ ...session, view: 'nowhere', version: 1, savedAt: new Date().toISOString() }));
    expect(readSession()).toBeUndefined();
  });

  it('keeps a session that names the retired portfolio view, pointing it at the tab that replaced it', () => {
    // Rejecting the whole session over a renamed view would take the
    // shortlist down with it.
    localStorage.setItem('nearstake:discovery-session:v1', JSON.stringify({
      ...session,
      view: 'portfolio',
      version: 1,
      deckVersion: DECK_ALGORITHM_VERSION,
      savedAt: new Date().toISOString(),
    }));

    const restored = readSession();
    expect(restored?.view).toBe('control-positions');
    expect(restored?.likedIds).toEqual(session.likedIds);
  });

  it('clears on demand', () => {
    writeSession(session);
    clearSession();
    expect(readSession()).toBeUndefined();
  });

  it('drops a deck order built by older rules but keeps the shortlist', () => {
    // The regression this guards: after eligibility changed, a saved session
    // replayed the old deck first and buried every newly-eligible validator
    // behind it — so the feed looked unchanged.
    localStorage.setItem('nearstake:discovery-session:v1', JSON.stringify({
      ...session,
      version: 1,
      deckVersion: 1,
      savedAt: new Date().toISOString(),
    }));

    const restored = readSession();
    expect(restored?.likedIds).toEqual(session.likedIds);
    expect(restored?.deckOrder).toEqual([]);
    expect(restored?.currentIndex).toBe(0);
    expect(restored?.passed).toBe(0);
  });

  it('keeps the deck order when the rules have not changed', () => {
    writeSession(session);
    expect(readSession()?.deckOrder).toEqual(session.deckOrder);
  });
});

describe('restoreDeckOrder', () => {
  it('puts the deck back in the order it was swiped, so a saved index still points at the same card', () => {
    const deck = [validator('a.pool.near'), validator('b.pool.near'), validator('c.pool.near')];
    const restored = restoreDeckOrder(deck, ['c.pool.near', 'a.pool.near', 'b.pool.near']);
    expect(restored.map((item) => item.accountId)).toEqual(['c.pool.near', 'a.pool.near', 'b.pool.near']);
  });

  it('drops validators that have left the set and appends ones that are new', () => {
    const deck = [validator('a.pool.near'), validator('new.pool.near')];
    const restored = restoreDeckOrder(deck, ['gone.pool.near', 'a.pool.near']);
    expect(restored.map((item) => item.accountId)).toEqual(['a.pool.near', 'new.pool.near']);
  });

  it('leaves the deck alone when there is no saved order', () => {
    const deck = [validator('a.pool.near'), validator('b.pool.near')];
    expect(restoreDeckOrder(deck, [])).toEqual(deck);
  });
});
