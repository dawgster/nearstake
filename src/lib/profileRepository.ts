import { generateNonce } from 'near-kit';
import { fetchJson } from '@/lib/http';
import { PROFILE_API_BASE_URL, PROFILE_RECIPIENT } from '@/config';
import { isLocalMediaUrl, pruneLocalMedia, resolveLocalMediaUrl } from '@/lib/localMedia';
import type { MediaKind, ProfileMedia, SavedValidatorProfile } from '@/types';

const PROFILE_STORAGE_KEY = 'nearstake:validator-profiles:v1';

export interface ProfileNonceChallenge {
  nonce: Uint8Array;
  nonceBase64: string;
  nonceId?: string;
  recipient: string;
  expiresAt?: string;
  storage: 'remote' | 'local';
}

export interface SignedProfilePublication {
  profile: SavedValidatorProfile;
  message: string;
  nonceBase64: string;
  nonceId?: string;
  recipient: string;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

// Mirrors the limits the owner studio enforces before signing. Anything read
// back — from a profile service or from this browser's own storage — is
// untrusted input that ends up in `<video src>` and `background-image`, so it
// gets the same checks on the way in as it got on the way out. `idb://` URLs
// are the local media store's own scheme and only ever come from this browser.
const FIELD_LIMITS = { title: 54, tagline: 96, bio: 280, funFact: 120 } as const;
const MAX_MEDIA_ITEMS = 6;
/**
 * Exported because the owner studio has to refuse a longer URL *before* it is
 * signed. Without that, a URL over this length publishes successfully and then
 * disappears here on the way back in, so the owner is told their gallery saved
 * and never sees it again.
 */
export const MAX_URL_LENGTH = 2048;

function isDisplayableMediaUrl(url: unknown): url is string {
  return typeof url === 'string' && url.length <= MAX_URL_LENGTH
    && (/^https:\/\//i.test(url) || isLocalMediaUrl(url));
}

function cleanText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

function cleanMedia(value: unknown): ProfileMedia[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is ProfileMedia => Boolean(item) && typeof item === 'object' && isDisplayableMediaUrl((item as ProfileMedia).url))
    .slice(0, MAX_MEDIA_ITEMS)
    .map((item) => ({ url: item.url, kind: item.kind === 'video' ? 'video' : 'image' }));
}

/** Returns undefined for anything that isn't a usable profile. */
export function sanitizeProfile(value: unknown): SavedValidatorProfile | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.poolId !== 'string' || !raw.poolId || typeof raw.ownerId !== 'string' || !raw.ownerId) return undefined;

  const media = cleanMedia(raw.media);
  const mediaUrl = isDisplayableMediaUrl(raw.mediaUrl) ? raw.mediaUrl : media[0]?.url || '';
  const mediaKind: MediaKind = raw.mediaKind === 'video' ? 'video' : 'image';
  return {
    poolId: raw.poolId,
    ownerId: raw.ownerId,
    title: cleanText(raw.title, FIELD_LIMITS.title),
    tagline: cleanText(raw.tagline, FIELD_LIMITS.tagline),
    bio: cleanText(raw.bio, FIELD_LIMITS.bio),
    funFact: cleanText(raw.funFact, FIELD_LIMITS.funFact),
    mediaUrl,
    mediaKind: mediaUrl === media[0]?.url && media[0] ? media[0].kind : mediaKind,
    media: media.length ? media : undefined,
    signature: typeof raw.signature === 'string' ? raw.signature : '',
    publicKey: typeof raw.publicKey === 'string' ? raw.publicKey : '',
    verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : '',
    publication: raw.publication === 'remote' ? 'remote' : 'local',
  };
}

function byPoolId(profiles: unknown[]): Record<string, SavedValidatorProfile> {
  return Object.fromEntries(profiles
    .flatMap((profile) => {
      const clean = sanitizeProfile(profile);
      return clean ? [[clean.poolId, clean] as const] : [];
    }));
}

export function loadLocalProfiles(): Record<string, SavedValidatorProfile> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return byPoolId(Object.values(parsed as Record<string, unknown>));
  } catch {
    return {};
  }
}

function saveLocalProfile(profile: SavedValidatorProfile) {
  const profiles = loadLocalProfiles();
  profiles[profile.poolId] = profile;
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    throw new Error('This browser could not store the profile. Free up site storage and sign again.');
  }
  // Local uploads live in IndexedDB; drop anything this profile no longer
  // references so replaced galleries do not pile up as orphans.
  void pruneLocalMedia(profile.poolId, [profile.mediaUrl, ...(profile.media?.map((item) => item.url) ?? [])]).catch(() => undefined);
}

/**
 * Resolves the local media store's `idb://` references into blob object URLs a
 * renderer can actually load. Remote HTTPS URLs pass through untouched.
 */
export async function resolveProfileMedia<T extends { mediaUrl?: string; media?: ProfileMedia[] }>(profile: T): Promise<T> {
  const resolve = (url: string) => (isLocalMediaUrl(url) ? resolveLocalMediaUrl(url) : Promise.resolve(url));
  const [mediaUrl, media] = await Promise.all([
    profile.mediaUrl ? resolve(profile.mediaUrl) : Promise.resolve(profile.mediaUrl),
    profile.media ? Promise.all(profile.media.map(async (item) => ({ ...item, url: await resolve(item.url) }))) : Promise.resolve(profile.media),
  ]);
  return { ...profile, mediaUrl, media };
}

export async function loadPublishedProfiles({ resolveLocalMedia = true }: { resolveLocalMedia?: boolean } = {}): Promise<Record<string, SavedValidatorProfile>> {
  if (!PROFILE_API_BASE_URL) {
    const profiles = loadLocalProfiles();
    if (resolveLocalMedia) {
      await Promise.all(Object.keys(profiles).map(async (poolId) => {
        profiles[poolId] = await resolveProfileMedia(profiles[poolId]);
      }));
    }
    return profiles;
  }
  const payload = await fetchJson<{ profiles?: unknown }>(`${PROFILE_API_BASE_URL}/v1/validator-profiles`, {
    timeoutMs: 5_000,
    init: { headers: { Accept: 'application/json' } },
    messageForStatus: (status) => `Profile service returned HTTP ${status}.`,
  });
  if (!Array.isArray(payload.profiles)) throw new Error('Profile service returned an invalid profile list.');
  return byPoolId(payload.profiles);
}

export async function requestProfileNonce(poolId: string, ownerId: string): Promise<ProfileNonceChallenge> {
  if (!PROFILE_API_BASE_URL) {
    const nonce = generateNonce();
    return { nonce, nonceBase64: bytesToBase64(nonce), recipient: PROFILE_RECIPIENT, storage: 'local' };
  }
  const response = await fetch(`${PROFILE_API_BASE_URL}/v1/profile-nonces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ poolId, ownerId }),
  });
  if (!response.ok) throw new Error(`Profile service could not issue a nonce (HTTP ${response.status}).`);
  const challenge = await response.json() as { nonceBase64?: string; nonceId?: string; recipient?: string; expiresAt?: string };
  if (!challenge.nonceBase64 || !challenge.nonceId || !challenge.recipient) throw new Error('Profile service returned an incomplete nonce challenge.');
  return {
    nonce: base64ToBytes(challenge.nonceBase64),
    nonceBase64: challenge.nonceBase64,
    nonceId: challenge.nonceId,
    recipient: challenge.recipient,
    expiresAt: challenge.expiresAt,
    storage: 'remote',
  };
}

export async function publishValidatorProfile(publication: SignedProfilePublication) {
  if (!PROFILE_API_BASE_URL) {
    saveLocalProfile({ ...publication.profile, publication: 'local' });
    return { profile: { ...publication.profile, publication: 'local' as const }, storage: 'local' as const };
  }
  const response = await fetch(`${PROFILE_API_BASE_URL}/v1/validator-profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(publication),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Profile publication failed (HTTP ${response.status})${body ? `: ${body.slice(0, 180)}` : '.'}`);
  }
  const payload = await response.json() as { profile?: SavedValidatorProfile };
  if (!payload.profile?.poolId) throw new Error('Profile service did not return the published profile.');
  return { profile: { ...payload.profile, publication: 'remote' as const }, storage: 'remote' as const };
}

export function profileServiceConfigured() {
  return Boolean(PROFILE_API_BASE_URL);
}
