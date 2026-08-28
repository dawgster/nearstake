import { useEffect, useState } from 'react';
import { VALIDATOR_HISTORY_API_BASE_URL } from '@/config';

/**
 * The per-epoch events the history index detects for a pool. All of them are
 * transitions — the epoch a thing became true, not every epoch it stayed true —
 * so a pool shows at most one of each per event, not a running condition.
 */
export type PoolAlertKind = 'slashed' | 'left-set' | 'capture' | 'performance' | 'fee';

export interface PoolAlert {
  kind: PoolAlertKind;
  poolId: string;
  epochStartHeight: number;
  at: string;
  /** Fee percent, or performance percent, depending on kind. */
  from?: number;
  to?: number;
}

export interface PoolAlertFeed {
  byPoolId: Record<string, PoolAlert>;
  recent: PoolAlert[];
}

const EMPTY: PoolAlertFeed = { byPoolId: {}, recent: [] };

/**
 * Worst first. A card has room for one pill, and "was slashed" outranks
 * "changed its fee" however much more recent the fee change is.
 */
const SEVERITY: Record<PoolAlertKind, number> = {
  slashed: 0,
  'left-set': 1,
  capture: 2,
  performance: 3,
  fee: 4,
};

const KINDS = new Set<string>(Object.keys(SEVERITY));

function isAlert(value: unknown): value is PoolAlert {
  if (!value || typeof value !== 'object') return false;
  const alert = value as PoolAlert;
  return typeof alert.poolId === 'string' && KINDS.has(alert.kind) && typeof alert.at === 'string';
}

/** True while an alert is recent enough to still be worth a badge (two weeks). */
export function isAlertRecent(alert: PoolAlert | undefined, now = Date.now()): alert is PoolAlert {
  if (!alert) return false;
  const at = new Date(alert.at).getTime();
  return Number.isFinite(at) && now - at < 14 * 24 * 60 * 60 * 1000;
}

/**
 * The one alert to show for each pool: most severe, and among equals the most
 * recent. Alerts older than the badge window are dropped here rather than at
 * every call site.
 */
export function mostSevereByPool(alerts: PoolAlert[], now = Date.now()): Record<string, PoolAlert> {
  const byPoolId: Record<string, PoolAlert> = {};
  for (const alert of alerts) {
    if (!isAlertRecent(alert, now)) continue;
    const held = byPoolId[alert.poolId];
    if (!held) {
      byPoolId[alert.poolId] = alert;
      continue;
    }
    const bySeverity = SEVERITY[alert.kind] - SEVERITY[held.kind];
    if (bySeverity < 0 || (bySeverity === 0 && new Date(alert.at) > new Date(held.at))) {
      byPoolId[alert.poolId] = alert;
    }
  }
  return byPoolId;
}

/** Compact pill text. */
export function alertLabel(alert: PoolAlert): string {
  switch (alert.kind) {
    case 'fee': return `fee ${alert.from}% → ${alert.to}%`;
    case 'left-set': return 'left the active set';
    case 'slashed': return 'slashed';
    case 'capture': return 'now in the top third';
    case 'performance': return `performance ${alert.from}% → ${alert.to}%`;
  }
}

/** The full sentence, for the profile and for assistive technology. */
export function alertDetail(alert: PoolAlert): string {
  const epoch = alert.epochStartHeight.toLocaleString();
  switch (alert.kind) {
    case 'fee':
      return `This pool changed its fee from ${alert.from}% to ${alert.to}% at epoch ${epoch}.`;
    case 'left-set':
      return `This pool was in the active validator set last epoch and is not in it at epoch ${epoch}. Stake already delegated stays in the pool contract, but a validator outside the set earns no rewards.`;
    case 'slashed':
      return `The protocol slashed this pool at epoch ${epoch}.`;
    case 'capture':
      return `At epoch ${epoch} this pool entered the group of largest validators holding one third of active stake — the coalition NearStake leaves out of discovery.`;
    case 'performance':
      return `This pool's performance fell from ${alert.from}% to ${alert.to}% at epoch ${epoch}, below the level NearStake treats as healthy.`;
  }
}

/** high: the stake stopped working. medium: the reason to pick it weakened. */
export function alertSeverityClass(alert: PoolAlert): 'high' | 'medium' | 'low' {
  if (alert.kind === 'slashed' || alert.kind === 'left-set') return 'high';
  if (alert.kind === 'capture' || alert.kind === 'performance') return 'medium';
  return 'low';
}

/**
 * The pool-alert radar, straight from the history index's per-epoch reads.
 * Empty when no service is configured — the radar is silent, not alarmist.
 */
export function usePoolAlerts(): PoolAlertFeed {
  const [feed, setFeed] = useState<PoolAlertFeed>(EMPTY);

  useEffect(() => {
    if (!VALIDATOR_HISTORY_API_BASE_URL) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6_000);
    void fetch(`${VALIDATOR_HISTORY_API_BASE_URL}/v1/pool-alerts?limit=200`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((payload: { alerts?: unknown[] }) => {
        if (cancelled || !Array.isArray(payload.alerts)) return;
        const recent = payload.alerts.filter(isAlert);
        setFeed({ byPoolId: mostSevereByPool(recent), recent });
      })
      .catch(() => undefined)
      .finally(() => clearTimeout(timeoutId));
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, []);

  return feed;
}
