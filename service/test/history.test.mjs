import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HistoryIndex } from '../src/history.mjs';

const validatorSet = {
  epoch_start_height: 1000,
  current_validators: [
    { account_id: 'big.pool.near', stake: '2000', num_produced_blocks: 10, num_expected_blocks: 10, num_produced_chunks: 20, num_expected_chunks: 20, num_produced_endorsements: 0, num_expected_endorsements: 0 },
    { account_id: 'small.pool.near', stake: '500', num_produced_blocks: 0, num_expected_blocks: 0, num_produced_chunks: 0, num_expected_chunks: 0, num_produced_endorsements: 99, num_expected_endorsements: 100 },
    { account_id: 'not-a-pool.near', stake: '900', num_produced_blocks: 5, num_expected_blocks: 5, num_produced_chunks: 5, num_expected_chunks: 5 },
  ],
  validator_reward_paid_prev_epoch: { 'big.pool.near': '123', 'small.pool.near': '456' },
};

function stubFetch(feeNumerator) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === 'validators') {
      return { json: async () => ({ result: validatorSet }) };
    }
    if (body.method === 'query' && body.params.method_name === 'get_reward_fee_fraction') {
      if (body.params.account_id === 'not-a-pool.near') return { json: async () => ({ error: 'contract does not exist' }) };
      return { json: async () => ({ result: { result: Array.from(Buffer.from(JSON.stringify({ numerator: feeNumerator, denominator: 100 }))) } }) };
    }
    throw new Error(`unexpected RPC call: ${body.method}`);
  };
}

describe('HistoryIndex', () => {
  let dataDir;
  const pristine = JSON.parse(JSON.stringify(validatorSet));
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
    globalThis.fetch = stubFetch(10);
    // Tests below advance the epoch and drop validators on the shared fixture.
    Object.assign(validatorSet, JSON.parse(JSON.stringify(pristine)));
    validatorSet.current_validators = pristine.current_validators.map((validator) => ({ ...validator }));
  });

  it('records one sample per validator with rank, fee and reward', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    const result = await index.snapshotIfNewEpoch();
    assert.equal(result.recorded, true);

    const big = index.historyFor('big.pool.near', 30);
    assert.equal(big.length, 1);
    assert.equal(big[0].rank, 1);
    assert.equal(big[0].feePercent, 10);
    assert.equal(big[0].rewardYocto, '123');
    assert.equal(big[0].stakeYocto, '2000');
    assert.ok(big[0].capturedAt);

    // Endorsement-based performance, same scoring the client cards use.
    assert.equal(index.historyFor('small.pool.near', 30)[0].performancePercent, 99);
  });

  it('skips the fee for non-pool accounts instead of storing a wrong zero', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    assert.equal(index.historyFor('not-a-pool.near', 30)[0].feePercent, undefined);
  });

  it('is idempotent within an epoch and prunes to the window', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    const second = await index.snapshotIfNewEpoch();
    assert.equal(second.recorded, false);
    assert.equal(index.historyFor('big.pool.near', 30).length, 1);
  });

  it('patches stored samples once a missing fee lands in the cache', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    // First snapshot: the fee query fails for big.pool.near.
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.method === 'validators') return { json: async () => ({ result: validatorSet }) };
      return { json: async () => ({ error: 'temporarily unavailable' }) };
    };
    await index.snapshotIfNewEpoch();
    assert.equal(index.historyFor('big.pool.near', 30)[0].feePercent, undefined);

    // Later tick: the fee query works and the stored sample heals.
    globalThis.fetch = stubFetch(10);
    await index.backfillAndPatchFees();
    assert.equal(index.historyFor('big.pool.near', 30)[0].feePercent, 10);
  });

  it('records a fee-change event when a pool changes its fee between epochs', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    assert.equal(index.recentFeeChanges(10).length, 0);

    // Next epoch: the pool contract now reports a doubled fee.
    validatorSet.epoch_start_height = 1001;
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.method === 'validators') return { json: async () => ({ result: validatorSet }) };
      return { json: async () => ({ result: { result: Array.from(Buffer.from(JSON.stringify({ numerator: 20, denominator: 100 }))) } }) };
    };
    await index.snapshotIfNewEpoch();

    const changes = index.recentFeeChanges(10);
    assert.equal(changes.length, 2); // both pools re-read; both changed 10 → 20
    assert.equal(changes[0].from, 10);
    assert.equal(changes[0].to, 20);
    assert.equal(changes[0].epochStartHeight, 1001);
    // The new sample carries the new fee.
    assert.equal(index.historyFor('big.pool.near', 30).at(-1).feePercent, 20);
  });

  it('alerts once when a watched pool drops out of the validator set', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    assert.equal(index.recentAlerts(10).length, 0);

    // Next epoch: small.pool.near is no longer in the set.
    validatorSet.epoch_start_height = 1001;
    validatorSet.current_validators = validatorSet.current_validators.filter(
      (validator) => validator.account_id !== 'small.pool.near',
    );
    await index.snapshotIfNewEpoch();

    const alerts = index.recentAlerts(10);
    assert.deepEqual(alerts.map((alert) => [alert.kind, alert.poolId]), [['left-set', 'small.pool.near']]);
    assert.equal(alerts[0].epochStartHeight, 1001);

    // A third epoch with it still absent says nothing further.
    validatorSet.epoch_start_height = 1002;
    await index.snapshotIfNewEpoch();
    assert.equal(index.recentAlerts(10).length, 1);
  });

  it('alerts when a pool grows into the capture coalition', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    // big.pool.near holds 2000 of 3400 and is already the coalition; the first
    // snapshot has no previous sample to compare against, so it says nothing.
    assert.equal(index.recentAlerts(10).length, 0);

    // small.pool.near overtakes everything and joins the top third.
    validatorSet.epoch_start_height = 1001;
    validatorSet.current_validators = validatorSet.current_validators.map((validator) => (
      validator.account_id === 'small.pool.near' ? { ...validator, stake: '5000' } : validator
    ));
    await index.snapshotIfNewEpoch();

    assert.deepEqual(
      index.recentAlerts(10).map((alert) => [alert.kind, alert.poolId]),
      [['capture', 'small.pool.near']],
    );
  });

  it('keeps the fee-only view working for older clients', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    validatorSet.epoch_start_height = 1001;
    validatorSet.current_validators = validatorSet.current_validators.filter(
      (validator) => validator.account_id !== 'small.pool.near',
    );
    globalThis.fetch = stubFetch(20);
    await index.snapshotIfNewEpoch();

    // One exit and one fee change recorded; the legacy view shows only the fee.
    assert.equal(index.recentAlerts(10).length, 2);
    const fees = index.recentFeeChanges(10);
    assert.equal(fees.length, 1);
    assert.equal(fees[0].kind, 'fee');
    assert.equal(fees[0].to, 20);
  });

  it('serves the newest samples up to the requested limit', async () => {
    const index = new HistoryIndex(dataDir, 'http://rpc.test');
    await index.snapshotIfNewEpoch();
    for (const height of [1001, 1002, 1003]) {
      validatorSet.epoch_start_height = height;
      await index.snapshotIfNewEpoch();
    }
    const samples = index.historyFor('big.pool.near', 2);
    assert.deepEqual(samples.map((sample) => sample.epochStartHeight), [1002, 1003]);
  });
});
