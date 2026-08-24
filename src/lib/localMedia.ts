import type { MediaKind } from '@/types';

/**
 * Browser-local media store for local-profile mode.
 *
 * Without a profile service there is nowhere durable to put an upload, but the
 * local profile is browser-local anyway — so the media lives in IndexedDB next
 * to it, and profile JSON references it with an `idb://<key>` pseudo-URL. The
 * loader resolves those to blob object URLs once per page load, after which
 * every renderer treats them like any other URL.
 */

const DB_NAME = 'nearstake:media:v1';
const STORE = 'media';
const IDB_SCHEME = 'idb://';

export function isLocalMediaUrl(url: string) {
  return url.startsWith(IDB_SCHEME);
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local media storage.'));
  });
}

interface StoredMedia {
  blob: Blob;
  kind: MediaKind;
  poolId: string;
  createdAt: string;
}

/** Stores the file and returns the pseudo-URL to reference in profile JSON. */
export async function putLocalMedia(file: File, poolId: string): Promise<string> {
  const database = await openDatabase();
  const key = `${poolId}:${crypto.randomUUID()}`;
  const record: StoredMedia = { blob: file, kind: file.type.startsWith('video/') ? 'video' : 'image', poolId, createdAt: new Date().toISOString() };
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put(record, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not store the file locally.'));
  });
  database.close();
  return `${IDB_SCHEME}${key}`;
}

export async function getLocalMediaBlob(idbUrl: string): Promise<Blob | undefined> {
  const database = await openDatabase();
  const blob = await new Promise<Blob | undefined>((resolve, reject) => {
    const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(idbUrl.slice(IDB_SCHEME.length));
    request.onsuccess = () => resolve((request.result as StoredMedia | undefined)?.blob);
    request.onerror = () => reject(request.error ?? new Error('Could not read local media.'));
  });
  database.close();
  return blob;
}

export async function deleteLocalMedia(idbUrl: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(idbUrl.slice(IDB_SCHEME.length));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete local media.'));
  });
  database.close();
}

/** Deletes every stored media for a pool that is not in the kept set. */
export async function pruneLocalMedia(poolId: string, keptUrls: Iterable<string>): Promise<void> {
  const kept = new Set([...keptUrls].filter(isLocalMediaUrl));
  const database = await openDatabase();
  const keys = await new Promise<string[]>((resolve, reject) => {
    const request = database.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys();
    request.onsuccess = () => resolve(request.result.map(String));
    request.onerror = () => reject(request.error ?? new Error('Could not list local media.'));
  });
  const stale = keys
    .map((key) => `${IDB_SCHEME}${key}`)
    .filter((url) => url.startsWith(`${IDB_SCHEME}${poolId}:`) && !kept.has(url));
  database.close();
  await Promise.all(stale.map(deleteLocalMedia));
}

// Blob object URLs live until the page unloads, so resolving once per load is
// enough — and it keeps every renderer free of async URL concerns.
const resolvedUrls = new Map<string, string>();

export async function resolveLocalMediaUrl(idbUrl: string): Promise<string> {
  const cached = resolvedUrls.get(idbUrl);
  if (cached) return cached;
  const blob = await getLocalMediaBlob(idbUrl);
  if (!blob) return idbUrl;
  const objectUrl = URL.createObjectURL(blob);
  resolvedUrls.set(idbUrl, objectUrl);
  return objectUrl;
}
