// Pool alerts: the per-epoch events a delegator actually needs to hear about.
//
// The poller already reads the whole validator set every epoch, so none of
// this costs an extra RPC call — every event below is a comparison between the
// sample just taken and the one before it. Detection is pure and lives here so
// it can be tested without a store, a clock or a network.
//
// Only *transitions* are events. A pool that has been below the performance
// floor for nine epochs is not news nine times; it was news once. That also
// means a pool we have never sampled before produces nothing at all, which is
// what keeps a fresh deploy from notifying every watcher about the whole
// network at once.

/**
 * Mirrors MIN_PERFORMANCE_PERCENT in the app's src/lib/validators.ts, which is
 * the threshold discovery already uses to decide a pool is healthy. A watched
 * pool crossing it is the same judgement applied after the fact.
 */
export const PERFORMANCE_FLOOR_PERCENT = 98;

/** Mirrors CAPTURE_THRESHOLD_PERCENT in the app's src/lib/stakeStats.ts. */
export const CAPTURE_THRESHOLD_PERCENT = 33;

/**
 * How many of the largest validators it takes to reach the capture threshold —
 * the same coalition discovery excludes. Mirrors validatorsToReachStakeShare.
 */
export function captureCoalitionSize(stakes, targetPercent = CAPTURE_THRESHOLD_PERCENT) {
  if (!stakes.length) return 0;
  const ranked = stakes.map(BigInt).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const total = ranked.reduce((sum, stake) => sum + stake, 0n);
  if (total === 0n) return 0;
  let cumulative = 0n;
  for (let index = 0; index < ranked.length; index += 1) {
    cumulative += ranked[index];
    if (cumulative * 10000n >= total * BigInt(Math.round(targetPercent * 100))) return index + 1;
  }
  return ranked.length;
}

/**
 * Compares this epoch against each pool's previous sample.
 *
 * `current` carries the pools present this epoch; `previousByPoolId` their last
 * recorded sample. `previousEpochHeight` is the last epoch actually recorded,
 * which is what makes "left the set" exact rather than a guess: a pool counts
 * as having left only if it was present the last time we looked. If the poller
 * misses epochs the alert arrives late instead of arriving wrongly.
 */
export function detectAlerts({
  epochStartHeight,
  previousEpochHeight,
  capturedAt,
  current,
  previousByPoolId,
  feeChanges = [],
}) {
  const alerts = feeChanges.map((change) => ({
    kind: 'fee',
    poolId: change.poolId,
    epochStartHeight,
    at: capturedAt,
    from: change.from,
    to: change.to,
  }));

  const presentIds = new Set(current.map((pool) => pool.poolId));

  for (const [poolId, previous] of Object.entries(previousByPoolId)) {
    if (presentIds.has(poolId)) continue;
    // Present when we last looked, absent now.
    if (previousEpochHeight !== undefined && previous?.epochStartHeight === previousEpochHeight) {
      alerts.push({ kind: 'left-set', poolId, epochStartHeight, at: capturedAt });
    }
  }

  for (const pool of current) {
    const previous = previousByPoolId[pool.poolId];
    // Never sampled before: nothing to have changed from.
    if (!previous) continue;

    if (pool.slashed && !previous.slashed) {
      alerts.push({ kind: 'slashed', poolId: pool.poolId, epochStartHeight, at: capturedAt });
    }

    if (pool.inCapture && !previous.inCapture) {
      alerts.push({ kind: 'capture', poolId: pool.poolId, epochStartHeight, at: capturedAt });
    }

    const was = previous.performancePercent;
    const now = pool.performancePercent;
    if (Number.isFinite(was) && Number.isFinite(now) && was >= PERFORMANCE_FLOOR_PERCENT && now < PERFORMANCE_FLOOR_PERCENT) {
      alerts.push({
        kind: 'performance',
        poolId: pool.poolId,
        epochStartHeight,
        at: capturedAt,
        from: Math.round(was * 100) / 100,
        to: Math.round(now * 100) / 100,
      });
    }
  }

  return alerts;
}

/**
 * One line per alert, for a push body. Deliberately literal: these arrive on a
 * lock screen with no surrounding page to qualify them, so they state what was
 * observed and nothing about what it is worth doing.
 */
export function alertLine(alert) {
  switch (alert.kind) {
    case 'fee':
      return `${alert.poolId}: fee ${alert.from}% → ${alert.to}%`;
    case 'left-set':
      return `${alert.poolId}: no longer in the active validator set`;
    case 'slashed':
      return `${alert.poolId}: slashed this epoch`;
    case 'capture':
      return `${alert.poolId}: now inside the top third of active stake`;
    case 'performance':
      return `${alert.poolId}: performance ${alert.from}% → ${alert.to}%`;
    default:
      return alert.poolId;
  }
}

/** The headline for a batch of alerts going to one watcher. */
export function alertTitle(alerts) {
  if (alerts.length === 1) {
    const [alert] = alerts;
    switch (alert.kind) {
      case 'fee': return `Fee change: ${alert.poolId}`;
      case 'left-set': return `${alert.poolId} left the active set`;
      case 'slashed': return `${alert.poolId} was slashed`;
      case 'capture': return `${alert.poolId} joined the capture coalition`;
      case 'performance': return `${alert.poolId} fell below ${PERFORMANCE_FLOOR_PERCENT}%`;
      default: return `Update: ${alert.poolId}`;
    }
  }
  const pools = new Set(alerts.map((alert) => alert.poolId)).size;
  return `${alerts.length} updates across ${pools} watched pool${pools === 1 ? '' : 's'}`;
}
