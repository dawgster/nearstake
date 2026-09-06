// Multi-epoch history index: poll the validators RPC once per epoch, record a
// sample for every validator, serve the window the client asks for.
//
// Fees are the only per-pool contract read, and they almost never change — so
// they are fetched once per pool, cached forever, and backfilled across polls
// until every pool in the set has one.
import fs from 'node:fs';
import path from 'node:path';
import { JsonStore } from './store.mjs';

const POLL_INTERVAL_MS = Number(process.env.HISTORY_POLL_MS || 5 * 60 * 1000);
const MAX_SAMPLES_PER_VALIDATOR = 120;
const FEE_CONCURRENCY = 8;

/**
 * Every fee this index stores or compares is rounded here first. A reward fee
 * is a fraction, and `numerator / denominator * 100` is not exact in binary:
 * 7/100 is 7.000000000000001, 29/100 is 28.999999999999996. Two decimals is
 * finer than any fee a pool actually sets and finer than the client displays.
 */
const FEE_DECIMALS = 2;
export function roundFeePercent(value) {
  const factor = 10 ** FEE_DECIMALS;
  return Math.round(value * factor) / factor;
}

// Same scoring the client uses, so indexed performance matches live cards.
function performancePercent(validator) {
  const produced = validator.num_produced_blocks + validator.num_produced_chunks + (validator.num_produced_endorsements ?? 0);
  const expected = validator.num_expected_blocks + validator.num_expected_chunks + (validator.num_expected_endorsements ?? 0);
  return expected > 0 ? Math.min(100, (produced / expected) * 100) : 0;
}

export class HistoryIndex {
  constructor(dataDir, rpcUrl) {
    this.rpcUrl = rpcUrl;
    this.store = new JsonStore(path.join(dataDir, 'history.json'), { lastEpochHeight: 0, fees: {}, samples: {}, feeChanges: [] });
    this.polling = false;
    this.measuredEpochsPerYear = undefined;
  }

  /** Measured once per snapshot; undefined until the first one succeeds. */
  epochsPerYear() {
    return this.measuredEpochsPerYear;
  }

  async measureEpochsPerYear(epochStartHeight) {
    try {
      const blocks = 43200; // protocol constant
      const [current, previous] = await Promise.all([
        this.rpcCall('block', { block_id: epochStartHeight }),
        this.rpcCall('block', { block_id: epochStartHeight - blocks }),
      ]);
      const seconds = Number(BigInt(current.header.timestamp) - BigInt(previous.header.timestamp)) / 1e9;
      if (Number.isFinite(seconds) && seconds > 0) this.measuredEpochsPerYear = 365 * 24 * 60 * 60 / seconds;
    } catch {
      // Keep the previous measurement; a missed read beats a guessed one.
    }
  }

  async rpcCall(method, params) {
    const response = await fetch(this.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'nearstake-history', method, params }),
    });
    const json = await response.json();
    if (!json?.result) throw new Error(`${method} RPC failed.`);
    return json.result;
  }

  async fetchValidatorSet() {
    const json = await this.rpcCall('validators', [null]);
    if (!json?.current_validators) throw new Error('validators RPC returned no set.');
    return json;
  }

  async fetchFeePercent(poolId) {
    const response = await fetch(this.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 'nearstake-fee',
        method: 'query',
        params: { request_type: 'call_function', finality: 'final', account_id: poolId, method_name: 'get_reward_fee_fraction', args_base64: '' },
      }),
    });
    const json = await response.json();
    const bytes = json?.result?.result;
    if (!Array.isArray(bytes)) throw new Error('fee query failed');
    const parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
    if (!parsed || typeof parsed.numerator !== 'number' || !parsed.denominator) throw new Error('fee shape invalid');
    // Rounded at the source, so the backfill and the per-epoch refresh cannot
    // cache two different numbers for one unchanged fee.
    return roundFeePercent((parsed.numerator / parsed.denominator) * 100);
  }

  /** Backfills the persistent fee cache for pools we have not priced yet. */
  async backfillFees(poolIds) {
    const missing = poolIds.filter((poolId) => this.store.get(`fees.${poolId}`) === undefined);
    let index = 0;
    let failures = 0;
    const workers = Array.from({ length: Math.min(FEE_CONCURRENCY, missing.length) }, async () => {
      while (index < missing.length) {
        const poolId = missing[index];
        index += 1;
        try {
          this.store.set(`fees.${poolId}`, await this.fetchFeePercent(poolId));
        } catch {
          failures += 1;
        }
      }
    });
    await Promise.all(workers);
    return { priced: missing.length - failures, failures };
  }

  /**
   * Re-reads every pool's fee fresh (they can and do change between epochs),
   * falling back to the cache on failures, and records any change as a
   * fee-change event — the raw material for the app's fee-change radar.
   */
  async refreshFees(poolIds, epochStartHeight, capturedAt) {
    const changes = [];
    let index = 0;
    const workers = Array.from({ length: Math.min(FEE_CONCURRENCY, poolIds.length) }, async () => {
      while (index < poolIds.length) {
        const poolId = poolIds[index];
        index += 1;
        let fresh;
        try {
          fresh = await this.fetchFeePercent(poolId);
        } catch {
          continue; // Keep the cached value on failure; next epoch retries.
        }
        const previous = this.store.get(`fees.${poolId}`);
        this.store.set(`fees.${poolId}`, fresh);
        const baseline = previous ?? this.previousSampleFee(poolId);
        // Both sides rounded before comparing: values cached by an older build
        // are still on disk unrounded, and an unchanged fee must not look like
        // a change just because one of the two carries binary noise.
        if (baseline !== undefined && roundFeePercent(baseline) !== fresh) {
          changes.push({ poolId, epochStartHeight, from: roundFeePercent(baseline), to: fresh, at: capturedAt });
        }
      }
    });
    await Promise.all(workers);
    if (changes.length) {
      this.store.update((data) => {
        data.feeChanges = [...changes, ...(data.feeChanges ?? [])].slice(0, 200);
      });
    }
    return changes;
  }

  previousSampleFee(poolId) {
    const series = this.store.get(`samples.${poolId}`) ?? [];
    return series.at(-1)?.feePercent;
  }

  async snapshotIfNewEpoch() {
    const set = await this.fetchValidatorSet();
    const epochStartHeight = set.epoch_start_height;
    if (epochStartHeight === this.store.get('lastEpochHeight')) return { recorded: false, epochStartHeight };

    const ranked = [...set.current_validators].sort((a, b) => (BigInt(a.stake) > BigInt(b.stake) ? -1 : 1));
    const rankByAccountId = new Map(ranked.map((validator, index) => [validator.account_id, index + 1]));
    const rewards = set.validator_reward_paid_prev_epoch || {};

    const capturedAt = new Date().toISOString();
    const poolIds = ranked.map((validator) => validator.account_id).filter((accountId) => accountId.includes('.pool'));
    await this.measureEpochsPerYear(epochStartHeight);
    const feeChanges = await this.refreshFees(poolIds, epochStartHeight, capturedAt);

    let recorded = 0;
    for (const validator of ranked) {
      const accountId = validator.account_id;
      // Only pool-shaped contracts can ever have a fee; skip fee-less non-pools.
      const isPool = accountId.includes('.pool');
      const feePercent = isPool ? this.store.get(`fees.${accountId}`) : undefined;
      const sample = {
        epochStartHeight,
        capturedAt,
        stakeYocto: String(BigInt(validator.stake)),
        rank: rankByAccountId.get(accountId),
        performancePercent: Math.round(performancePercent(validator) * 100) / 100,
      };
      if (Number.isFinite(feePercent)) sample.feePercent = roundFeePercent(feePercent);
      if (rewards[accountId] && /^\d+$/.test(rewards[accountId])) sample.rewardYocto = rewards[accountId];

      const key = `samples.${accountId}`;
      const series = this.store.get(key) || [];
      if (series.at(-1)?.epochStartHeight === epochStartHeight) continue; // idempotent re-poll
      series.push(sample);
      this.store.set(key, series.slice(-MAX_SAMPLES_PER_VALIDATOR));
      recorded += 1;
    }
    this.store.set('lastEpochHeight', epochStartHeight);
    return { recorded: recorded > 0, recordedCount: recorded, epochStartHeight, feeChanges };
  }

  recentFeeChanges(limit) {
    return (this.store.get('feeChanges') ?? []).slice(0, limit);
  }

  latestSample(accountId) {
    return (this.store.get(`samples.${accountId}`) ?? []).at(-1);
  }

  /**
   * Fills the fee cache for pools we have not priced yet and patches stored
   * samples whose fee was missing when they were recorded — otherwise the
   * first epoch after a fresh deploy stays fee-less forever.
   */
  async backfillAndPatchFees() {
    const set = await this.fetchValidatorSet();
    const pools = set.current_validators.filter((validator) => validator.account_id.includes('.pool'));
    await this.backfillFees(pools.map((validator) => validator.account_id));
    let patched = 0;
    this.store.update((data) => {
      for (const validator of pools) {
        // The store keeps flat dot-path keys, not nested objects.
        const feePercent = data[`fees.${validator.account_id}`];
        if (feePercent === undefined) continue;
        const series = data[`samples.${validator.account_id}`] ?? [];
        for (const sample of series) {
          if (sample.feePercent === undefined) {
            // Rounded on the way in: the cache may still hold raw values written
            // by an older build.
            sample.feePercent = roundFeePercent(feePercent);
            patched += 1;
          }
        }
      }
    });
    if (patched > 0) console.log(`[history] patched ${patched} samples with cached fees`);
    return patched;
  }

  start() {
    // Snapshot immediately on boot (covers fresh deploys), then poll. Every
    // tick also retries missing fees so early samples heal themselves.
    const tick = () => {
      if (this.polling) return;
      this.polling = true;
      this.snapshotWithHooks()
        .then(async (result) => {
          if (result.recorded) console.log(`[history] recorded epoch ${result.epochStartHeight} (${result.recordedCount} validators)`);
          await this.backfillAndPatchFees();
        })
        .catch((error) => console.error('[history]', error.message))
        .finally(() => {
          this.polling = false;
        });
    };
    tick();
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    timer.unref?.();
  }

  /** Called with detected fee changes after each snapshot; set by the server for push. */
  onFeeChanges = undefined;

  /** Overridden snapshot hook point so detected changes can be published. */
  async snapshotWithHooks() {
    const result = await this.snapshotIfNewEpoch();
    if (result.recorded && result.feeChanges?.length && typeof this.onFeeChanges === 'function') {
      try {
        this.onFeeChanges(result.feeChanges);
      } catch {
        // A broken subscriber must not break the poller.
      }
    }
    return result;
  }

  historyFor(accountId, limit) {
    const series = this.store.get(`samples.${accountId}`) || [];
    return series.slice(-limit);
  }
}
