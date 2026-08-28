import { PROFILE_API_BASE_URL } from '@/config';

export function pushConfigured() {
  return Boolean(PROFILE_API_BASE_URL) && 'serviceWorker' in navigator && 'PushManager' in window;
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

/**
 * Watches the given pools: browser notification permission, a push
 * subscription against the profile API's VAPID key, and the subscription
 * uploaded with the watched pool ids. Per-epoch alerts on those pools — fee
 * changes, set exits, slashings, performance drops and capture-coalition
 * entries — arrive as notifications from the history poller.
 */
export async function watchPools(poolIds: string[]): Promise<void> {
  if (!PROFILE_API_BASE_URL) throw new Error('No profile service is configured, so watching is unavailable.');
  if (!poolIds.length) throw new Error('Shortlist a few pools to watch first.');

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');

  const registration = await navigator.serviceWorker.ready;
  const keyResponse = await fetch(`${PROFILE_API_BASE_URL}/v1/push/public-key`);
  if (!keyResponse.ok) throw new Error('Push is not available for this deployment.');
  const { publicKey } = await keyResponse.json() as { publicKey?: string };
  if (!publicKey) throw new Error('Push is not available for this deployment.');

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  const response = await fetch(`${PROFILE_API_BASE_URL}/v1/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: subscription.toJSON(), poolIds }),
  });
  if (!response.ok) throw new Error('The watch could not be saved.');
}
