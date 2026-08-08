import { generateNonce } from 'near-kit';
import { PROFILE_API_BASE_URL, PROFILE_RECIPIENT } from '@/config';
import type { SavedValidatorProfile } from '@/types';

const PROFILE_STORAGE_KEY = 'poolside:validator-profiles:v1';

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

export function loadLocalProfiles(): Record<string, SavedValidatorProfile> {
  if (typeof localStorage === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || '{}') as Record<string, SavedValidatorProfile>;
  } catch {
    return {};
  }
}

function saveLocalProfile(profile: SavedValidatorProfile) {
  const profiles = loadLocalProfiles();
  profiles[profile.poolId] = profile;
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
}

export async function loadPublishedProfiles(): Promise<Record<string, SavedValidatorProfile>> {
  if (!PROFILE_API_BASE_URL) return loadLocalProfiles();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${PROFILE_API_BASE_URL}/v1/validator-profiles`, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error(`Profile service returned HTTP ${response.status}.`);
    const payload = await response.json() as { profiles?: SavedValidatorProfile[] };
    if (!Array.isArray(payload.profiles)) throw new Error('Profile service returned an invalid profile list.');
    return Object.fromEntries(payload.profiles.map((profile) => [profile.poolId, profile]));
  } finally {
    window.clearTimeout(timeoutId);
  }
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
