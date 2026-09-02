import { DECK_ALGORITHM_VERSION } from '@/config';
import type { DiscoveryView, ValidatorProfile } from '@/types';

const SESSION_STORAGE_KEY = 'nearstake:discovery-session:v1';
/**
 * Long enough to survive a wallet redirect, a browser restart, or coming back
 * after lunch; short enough that a shortlist never outlives the epoch data it
 * was built from by more than half a day.
 */
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface DiscoverySession {
  version: 1;
  /** Which deck-building rules produced `deckOrder`. See DECK_ALGORITHM_VERSION. */
  deckVersion: number;
  likedIds: string[];
  currentIndex: number;
  passed: number;
  view: DiscoveryView;
  deckOrder: string[];
  epochStartHeight: number;
  savedAt: string;
}

const VIEWS: DiscoveryView[] = ['discover', 'plan', 'control', 'control-positions'];

/**
 * Views a saved session may still name. Dropping the whole session over a
 * renamed view would throw away the shortlist with it, so 'portfolio' — the
 * standalone "My stake" page — resolves to the tab that replaced it.
 */
const LEGACY_VIEWS: Record<string, DiscoveryView> = { portfolio: 'control-positions' };

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function readSession(now = Date.now()): DiscoverySession | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || 'null') as unknown;
    if (!parsed || typeof parsed !== 'object') return undefined;
    const session = parsed as DiscoverySession;
    if (session.version !== 1) return undefined;
    if (!isStringArray(session.likedIds) || !isStringArray(session.deckOrder)) return undefined;
    const view = VIEWS.includes(session.view) ? session.view : LEGACY_VIEWS[session.view as string];
    if (!view) return undefined;
    if (!Number.isInteger(session.currentIndex) || session.currentIndex < 0) return undefined;
    if (now - new Date(session.savedAt).getTime() > SESSION_TTL_MS) return undefined;

    // The deck was built by different rules than the ones running now, so the
    // saved order describes a deck that no longer exists. The shortlist is
    // still the user's own choice and worth keeping; the position is not.
    if (session.deckVersion !== DECK_ALGORITHM_VERSION) {
      return { ...session, view, deckVersion: DECK_ALGORITHM_VERSION, deckOrder: [], currentIndex: 0, passed: 0 };
    }
    return { ...session, view };
  } catch {
    return undefined;
  }
}

export function writeSession(session: Omit<DiscoverySession, 'version' | 'savedAt' | 'deckVersion'>) {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      ...session,
      version: 1,
      deckVersion: DECK_ALGORITHM_VERSION,
      savedAt: new Date().toISOString(),
    } satisfies DiscoverySession));
    return true;
  } catch {
    return false;
  }
}

export function clearSession() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // A storage that refuses removal will refuse writes too; the TTL still applies.
  }
}

/**
 * Restores the deck to the order the session was swiped in, so a saved
 * `currentIndex` still points at the card the user was actually looking at.
 * Validators that have since left the set are dropped; new ones are appended,
 * which keeps a restored session usable across an epoch boundary.
 */
export function restoreDeckOrder(validators: ValidatorProfile[], deckOrder: string[]): ValidatorProfile[] {
  if (!deckOrder.length) return validators;
  const byAccountId = new Map(validators.map((validator) => [validator.accountId, validator]));
  const restored = deckOrder.flatMap((accountId) => {
    const validator = byAccountId.get(accountId);
    if (!validator) return [];
    byAccountId.delete(accountId);
    return [validator];
  });
  return [...restored, ...byAccountId.values()];
}
