import { PROFILE_API_BASE_URL } from '@/config';
import type { MediaKind } from '@/types';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);

export interface UploadedMedia {
  url: string;
  kind: MediaKind;
  sizeBytes: number;
}

export function validateMediaFile(file: File): MediaKind {
  if (IMAGE_TYPES.has(file.type)) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(`Images are capped at ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
    return 'image';
  }
  if (VIDEO_TYPES.has(file.type)) {
    if (file.size > MAX_VIDEO_BYTES) throw new Error(`Videos are capped at ${MAX_VIDEO_BYTES / 1024 / 1024} MB.`);
    return 'video';
  }
  throw new Error('Only JPEG, PNG, WebP or GIF images and MP4 or WebM videos are supported.');
}

export interface UploadChallenge {
  nonceId: string;
  nonceBase64: string;
}

/**
 * Durable upload to the profile service. XMLHttpRequest because fetch cannot
 * report upload progress, and an 80 MB video needs one.
 *
 * The upload must carry the pool's session nonce, so every byte is traceable
 * to a publish intent. The returned URL is not yet public: it becomes visible
 * only when a signed profile referencing it is approved by the service.
 */
export function uploadProfileMedia(
  file: File,
  poolId: string,
  challenge: UploadChallenge,
  onProgress?: (fraction: number) => void,
): Promise<UploadedMedia> {
  if (!PROFILE_API_BASE_URL) {
    return Promise.reject(new Error('No profile service is configured, so uploads are unavailable in this deployment.'));
  }
  if (!challenge?.nonceId || !challenge?.nonceBase64) {
    return Promise.reject(new Error('Check your pool first — uploads must carry its nonce.'));
  }

  return new Promise((resolve, reject) => {
    const kind = validateMediaFile(file);
    const request = new XMLHttpRequest();
    request.open('POST', `${PROFILE_API_BASE_URL}/v1/uploads`);
    request.responseType = 'json';

    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    request.onerror = () => reject(new Error('The upload failed before it reached the profile service.'));
    request.onabort = () => reject(new Error('The upload was canceled.'));

    request.onload = () => {
      const payload = request.response as { url?: unknown; kind?: unknown; sizeBytes?: unknown; error?: unknown } | null;
      if (request.status !== 201 && request.status !== 200) {
        // The service explains itself ("Unsupported file type (validated by
        // content, not by filename).", "Files of this type are capped at 10 MB.",
        // "Uploads require a valid nonce for this pool."). Reporting only the
        // status code threw away the one part the owner can act on.
        const reason = typeof payload?.error === 'string' && payload.error.trim() ? payload.error.trim() : undefined;
        reject(new Error(reason || `The upload was rejected (HTTP ${request.status}).`));
        return;
      }
      if (!payload || typeof payload.url !== 'string' || !payload.url.startsWith('https://')) {
        reject(new Error('The profile service returned an invalid upload response.'));
        return;
      }
      resolve({
        url: payload.url,
        kind: payload.kind === 'video' ? 'video' : kind,
        sizeBytes: typeof payload.sizeBytes === 'number' ? payload.sizeBytes : file.size,
      });
    };

    const body = new FormData();
    body.append('poolId', poolId);
    body.append('nonceId', challenge.nonceId);
    body.append('nonceBase64', challenge.nonceBase64);
    body.append('file', file);
    request.send(body);
  });
}
