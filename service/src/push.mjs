// Web push for pool watchers. Subscriptions are keyed by their endpoint (a
// stable unique URL per browser) and carry the pool ids they watch. The
// history poller calls notifyFeeChanges after each epoch; failed deliveries
// (gone, expired) prune the subscription.
import webpush from 'web-push';

let configured = false;

export function configurePush({ publicKey, privateKey, subject }) {
  if (!publicKey || !privateKey) return;
  webpush.setVapidDetails(subject || 'https://nearstake.date', publicKey, privateKey);
  configured = true;
}

export function pushPublicKey() {
  return configured ? process.env.VAPID_PUBLIC_KEY : undefined;
}

export function pushConfigured() {
  return configured;
}

export async function notifyFeeChanges(subscriptions, changes) {
  if (!configured || !changes.length) return { sent: 0, prunedEndpoints: [] };
  let sent = 0;
  const prunedEndpoints = [];
  for (const [endpoint, subscription] of Object.entries(subscriptions)) {
    const watched = changes.filter((change) => subscription.poolIds.includes(change.poolId));
    if (!watched.length) continue;
    const payload = JSON.stringify({
      title: watched.length === 1 ? `Fee change: ${watched[0].poolId}` : `${watched.length} watched pools changed fees`,
      body: watched.map((change) => `${change.poolId}: ${change.from}% → ${change.to}%`).join(' · ').slice(0, 220),
      url: `/validator/${watched[0].poolId}`,
    });
    try {
      await webpush.sendNotification(subscription.subscription, payload);
      sent += 1;
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        prunedEndpoints.push(endpoint);
      }
    }
  }
  return { sent, prunedEndpoints };
}
