import { describe, expect, it, vi } from 'vitest';
import { loadLocalProfiles, loadPublishedProfiles, sanitizeProfile } from '@/lib/profileRepository';

vi.mock('@/lib/localMedia', () => ({
  isLocalMediaUrl: (url: string) => url.startsWith('idb://'),
  resolveLocalMediaUrl: vi.fn(async (url: string) => url.replace('idb://', 'blob:mock/')),
  pruneLocalMedia: vi.fn(async () => undefined),
}));

const valid = {
  poolId: 'aurora.poolv1.near',
  ownerId: 'aurora.near',
  title: 'The steady hand',
  tagline: 'Online when it counts.',
  bio: 'An active pool.',
  funFact: 'Never leaves a block on read.',
  mediaUrl: 'https://cdn.example/one.png',
  mediaKind: 'image',
  media: [{ kind: 'image', url: 'https://cdn.example/one.png' }],
  signature: 'sig',
  publicKey: 'ed25519:key',
  verifiedAt: '2026-01-01T00:00:00.000Z',
  publication: 'remote',
};

describe('sanitizeProfile', () => {
  it('accepts a well-formed profile unchanged', () => {
    expect(sanitizeProfile(valid)).toMatchObject({ poolId: valid.poolId, mediaUrl: valid.mediaUrl, publication: 'remote' });
  });

  it('rejects a profile with no pool or owner', () => {
    expect(sanitizeProfile({ ...valid, poolId: '' })).toBeUndefined();
    expect(sanitizeProfile({ ...valid, ownerId: undefined })).toBeUndefined();
    expect(sanitizeProfile(null)).toBeUndefined();
    expect(sanitizeProfile('a string')).toBeUndefined();
  });

  it('strips media that is not HTTPS, whatever the service claims', () => {
    const clean = sanitizeProfile({
      ...valid,
      mediaUrl: 'http://cdn.example/insecure.png',
      media: [
        { kind: 'image', url: 'http://cdn.example/insecure.png' },
        { kind: 'video', url: 'javascript:alert(1)' },
        { kind: 'image', url: 'data:image/svg+xml,<svg onload="alert(1)">' },
        { kind: 'image', url: 'https://cdn.example/ok.png' },
      ],
    });
    expect(clean?.media).toEqual([{ kind: 'image', url: 'https://cdn.example/ok.png' }]);
    expect(clean?.mediaUrl).toBe('https://cdn.example/ok.png');
  });

  it('leaves no media at all rather than keeping an unusable URL', () => {
    const clean = sanitizeProfile({ ...valid, mediaUrl: 'http://x/a.png', media: [{ kind: 'image', url: 'ftp://x/a.png' }] });
    expect(clean?.media).toBeUndefined();
    expect(clean?.mediaUrl).toBe('');
  });

  it('caps text fields at the lengths the studio enforces before signing', () => {
    const clean = sanitizeProfile({ ...valid, title: 'x'.repeat(500), bio: 'y'.repeat(5000) });
    expect(clean?.title).toHaveLength(54);
    expect(clean?.bio).toHaveLength(280);
  });

  it('caps the gallery at six items', () => {
    const clean = sanitizeProfile({
      ...valid,
      media: Array.from({ length: 12 }, (_, index) => ({ kind: 'image', url: `https://cdn.example/${index}.png` })),
    });
    expect(clean?.media).toHaveLength(6);
  });

  it('coerces an unknown media kind to an image rather than trusting it', () => {
    const clean = sanitizeProfile({ ...valid, media: [{ kind: 'iframe', url: 'https://cdn.example/a.png' }] });
    expect(clean?.media?.[0].kind).toBe('image');
  });

  it('never reports a locally stored profile as remotely published', () => {
    expect(sanitizeProfile({ ...valid, publication: 'something-else' })?.publication).toBe('local');
  });

  it('keeps the local media store scheme alongside HTTPS', () => {
    const clean = sanitizeProfile({
      ...valid,
      mediaUrl: 'idb://aurora.poolv1.near:one',
      media: [
        { kind: 'image', url: 'idb://aurora.poolv1.near:one' },
        { kind: 'image', url: 'blob:https://nearstake.date/deadbeef' },
      ],
    });
    expect(clean?.mediaUrl).toBe('idb://aurora.poolv1.near:one');
    expect(clean?.media).toEqual([{ kind: 'image', url: 'idb://aurora.poolv1.near:one' }]);
  });
});

describe('loadLocalProfiles', () => {
  it('drops malformed entries instead of handing them to the UI', () => {
    localStorage.setItem('nearstake:validator-profiles:v1', JSON.stringify({
      'good.poolv1.near': valid,
      'bad.poolv1.near': { poolId: '', ownerId: '' },
    }));
    const profiles = loadLocalProfiles();
    expect(Object.keys(profiles)).toEqual(['aurora.poolv1.near']);
  });

  it('returns nothing for unparsable storage', () => {
    localStorage.setItem('nearstake:validator-profiles:v1', '{{{');
    expect(loadLocalProfiles()).toEqual({});
  });
});

describe('loadPublishedProfiles in local mode', () => {
  it('resolves idb:// media to displayable blob URLs for rendering', async () => {
    localStorage.setItem('nearstake:validator-profiles:v1', JSON.stringify({
      'aurora.poolv1.near': { ...valid, mediaUrl: 'idb://aurora.poolv1.near:one', media: [{ kind: 'image', url: 'idb://aurora.poolv1.near:one' }] },
    }));

    const profiles = await loadPublishedProfiles();
    expect(profiles['aurora.poolv1.near']?.mediaUrl).toBe('blob:mock/aurora.poolv1.near:one');
    expect(profiles['aurora.poolv1.near']?.media?.[0].url).toBe('blob:mock/aurora.poolv1.near:one');
  });

  it('leaves raw idb:// keys in place when asked, so the studio can re-edit them', async () => {
    localStorage.setItem('nearstake:validator-profiles:v1', JSON.stringify({
      'aurora.poolv1.near': { ...valid, mediaUrl: 'idb://aurora.poolv1.near:one' },
    }));

    const profiles = await loadPublishedProfiles({ resolveLocalMedia: false });
    expect(profiles['aurora.poolv1.near']?.mediaUrl).toBe('idb://aurora.poolv1.near:one');
  });

  it('passes HTTPS media through untouched', async () => {
    localStorage.setItem('nearstake:validator-profiles:v1', JSON.stringify({ 'aurora.poolv1.near': valid }));
    const profiles = await loadPublishedProfiles();
    expect(profiles['aurora.poolv1.near']?.mediaUrl).toBe(valid.mediaUrl);
  });
});
