// Web push for pool watchers. Subscriptions are keyed by their endpoint (a
// stable unique URL per browser) and carry the pool ids they watch. The
// history poller calls notifyPoolAlerts after each epoch; failed deliveries
// (gone, expired) prune the subscription.
import webpush from 'web-push';
import { alertLine, alertTitle } from './alerts.mjs';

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

/**
 * Alerts are ordered worst-first inside a notification, so the one line a lock
 * screen actually shows is the one that matters most.
 */
const KIND_SEVERITY = { slashed: 0, 'left-set': 1, capture: 2, performance: 3, fee: 4 };

export async function notifyPoolAlerts(subscriptions, alerts) {
  if (!configured || !alerts.length) return { sent: 0, prunedEndpoints: [] };
  let sent = 0;
  const prunedEndpoints = [];
  for (const [endpoint, subscription] of Object.entries(subscriptions)) {
    const watched = alerts
      .filter((alert) => subscription.poolIds.includes(alert.poolId))
      .sort((a, b) => (KIND_SEVERITY[a.kind] ?? 9) - (KIND_SEVERITY[b.kind] ?? 9));
    if (!watched.length) continue;
    const payload = JSON.stringify({
      title: alertTitle(watched),
      body: watched.map(alertLine).join(' · ').slice(0, 220),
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
