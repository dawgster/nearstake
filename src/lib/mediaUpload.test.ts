import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateMediaFile } from '@/lib/mediaUpload';

const pngFile = (sizeBytes: number) => new File([new Uint8Array(sizeBytes)], 'card.png', { type: 'image/png' });
const CHALLENGE = { nonceId: 'nonce-1', nonceBase64: 'AAECAw==' };

/** Minimal XHR double: records the send() body and lets tests drive callbacks. */
class FakeXhr {
  static last: FakeXhr | undefined;
  upload = { onprogress: null as ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 200;
  response: unknown = null;
  responseType = 'json';
  sentBody: FormData | undefined;

  open() {}

  send(body: FormData) {
    FakeXhr.last = this;
    this.sentBody = body;
  }
}

describe('validateMediaFile', () => {
  it('accepts supported images and videos and reports the kind', () => {
    expect(validateMediaFile(new File([new Uint8Array(1)], 'a.jpg', { type: 'image/jpeg' }))).toBe('image');
    expect(validateMediaFile(new File([new Uint8Array(1)], 'a.webm', { type: 'video/webm' }))).toBe('video');
  });

  it('rejects unsupported types and oversized files before any network happens', () => {
    expect(() => validateMediaFile(new File([new Uint8Array(1)], 'a.svg', { type: 'image/svg+xml' }))).toThrow(/Only JPEG/);
    expect(() => validateMediaFile(pngFile(10 * 1024 * 1024 + 1))).toThrow(/capped at 10 MB/);
    expect(() => validateMediaFile(new File([new Uint8Array(80 * 1024 * 1024 + 1)], 'a.mp4', { type: 'video/mp4' }))).toThrow(/capped at 80 MB/);
  });
});

describe('uploadProfileMedia', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('rejects before any network when no profile service is configured', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', '');
    const { uploadProfileMedia: localUpload } = await import('@/lib/mediaUpload');
    await expect(localUpload(pngFile(10), 'a.pool.near', CHALLENGE)).rejects.toThrow(/No profile service/);
  });

  it('rejects before any network when the pool nonce is missing', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    await expect(remoteUpload(pngFile(10), 'a.pool.near', { nonceId: '', nonceBase64: '' })).rejects.toThrow(/Check your pool first/);
  });

  it('posts the file and pool as multipart and resolves the durable URL', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE);
    const request = FakeXhr.last;
    expect(request?.sentBody?.get('poolId')).toBe('a.pool.near');
    expect(request?.sentBody?.get('nonceId')).toBe('nonce-1');
    expect(request?.sentBody?.get('nonceBase64')).toBe('AAECAw==');
    expect(request?.sentBody?.get('file')).toBeInstanceOf(File);

    request!.response = { url: 'https://cdn.nearstake.test/m/1.png', kind: 'image', sizeBytes: 10 };
    request!.onload?.();

    await expect(pending).resolves.toEqual({ url: 'https://cdn.nearstake.test/m/1.png', kind: 'image', sizeBytes: 10 });
  });

  it('reports upload progress as a fraction', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const onProgress = vi.fn();
    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE, onProgress);
    const request = FakeXhr.last!;
    request.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });

    expect(onProgress).toHaveBeenCalledWith(0.5);
    request.response = { url: 'https://cdn.nearstake.test/m/1.png' };
    request.onload?.();
    await pending;
  });

  it('rejects non-HTTPS URLs from the service rather than embedding them', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE);
    FakeXhr.last!.response = { url: 'http://cdn.nearstake.test/m/1.png' };
    FakeXhr.last!.onload?.();

    await expect(pending).rejects.toThrow(/invalid upload response/);
  });

  it('surfaces an HTTP rejection with its status when the service says nothing', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE);
    FakeXhr.last!.status = 413;
    FakeXhr.last!.onload?.();

    await expect(pending).rejects.toThrow(/HTTP 413/);
  });

  // A bare "HTTP 415" leaves the owner with nothing to act on; the service
  // already says exactly what was wrong with the file.
  it('prefers the service’s own reason over the status code', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE);
    FakeXhr.last!.status = 415;
    FakeXhr.last!.response = { error: 'Unsupported file type (validated by content, not by filename).' };
    FakeXhr.last!.onload?.();

    await expect(pending).rejects.toThrow(/validated by content, not by filename/);
  });

  it('falls back to the status when the service sends a blank reason', async () => {
    vi.stubEnv('VITE_PROFILE_API_BASE_URL', 'https://profiles.nearstake.test');
    vi.stubGlobal('XMLHttpRequest', FakeXhr as unknown as typeof XMLHttpRequest);
    const { uploadProfileMedia: remoteUpload } = await import('@/lib/mediaUpload');

    const pending = remoteUpload(pngFile(10), 'a.pool.near', CHALLENGE);
    FakeXhr.last!.status = 403;
    FakeXhr.last!.response = { error: '   ' };
    FakeXhr.last!.onload?.();

    await expect(pending).rejects.toThrow(/HTTP 403/);
  });
});
