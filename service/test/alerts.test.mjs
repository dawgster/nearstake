import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { captureCoalitionSize, detectAlerts, alertTitle, alertLine, PERFORMANCE_FLOOR_PERCENT } from '../src/alerts.mjs';

const EPOCH = 1001;
const PREVIOUS_EPOCH = 1000;
const AT = '2026-08-28T00:00:00.000Z';

function detect({ current = [], previousByPoolId = {}, feeChanges = [], previousEpochHeight = PREVIOUS_EPOCH } = {}) {
  return detectAlerts({
    epochStartHeight: EPOCH,
    previousEpochHeight,
    capturedAt: AT,
    current,
    previousByPoolId,
    feeChanges,
  });
}

const sample = (overrides = {}) => ({ epochStartHeight: PREVIOUS_EPOCH, performancePercent: 100, ...overrides });
const pool = (poolId, overrides = {}) => ({ poolId, performancePercent: 100, slashed: false, inCapture: false, ...overrides });

describe('captureCoalitionSize', () => {
  it('counts the smallest top group reaching one third of stake', () => {
    // 50 of 100 is already past a third, so the coalition is the single largest.
    assert.equal(captureCoalitionSize(['50', '20', '20', '10']), 1);
    // Evenly spread: it takes four of ten to pass 33%.
    assert.equal(captureCoalitionSize(Array.from({ length: 10 }, () => '10')), 4);
  });

  it('is empty for an empty or zero-stake set', () => {
    assert.equal(captureCoalitionSize([]), 0);
    assert.equal(captureCoalitionSize(['0', '0']), 0);
  });
});

describe('detectAlerts', () => {
  it('reports a pool that was in the set last epoch and is not in it now', () => {
    const alerts = detect({
      current: [pool('stays.pool.near')],
      previousByPoolId: { 'stays.pool.near': sample(), 'gone.pool.near': sample() },
    });
    assert.deepEqual(alerts.map((alert) => [alert.kind, alert.poolId]), [['left-set', 'gone.pool.near']]);
  });

  it('does not re-report a pool that was already absent last epoch', () => {
    const alerts = detect({
      current: [],
      // Its last sample is two epochs old: it left before, and was reported then.
      previousByPoolId: { 'long-gone.pool.near': sample({ epochStartHeight: 998 }) },
    });
    assert.deepEqual(alerts, []);
  });

  it('reports crossing below the performance floor, once', () => {
    const previousByPoolId = { 'slow.pool.near': sample({ performancePercent: 99.4 }) };
    const [alert] = detect({ current: [pool('slow.pool.near', { performancePercent: 91.2 })], previousByPoolId });
    assert.equal(alert.kind, 'performance');
    assert.equal(alert.from, 99.4);
    assert.equal(alert.to, 91.2);

    // Still below next epoch: it was news once, and it has already been news.
    const stillBelow = detect({
      current: [pool('slow.pool.near', { performancePercent: 90 })],
      previousByPoolId: { 'slow.pool.near': sample({ performancePercent: 91.2 }) },
    });
    assert.deepEqual(stillBelow, []);
  });

  it('treats the floor as inclusive so sitting exactly on it is not an event', () => {
    const alerts = detect({
      current: [pool('edge.pool.near', { performancePercent: PERFORMANCE_FLOOR_PERCENT })],
      previousByPoolId: { 'edge.pool.near': sample({ performancePercent: 99 }) },
    });
    assert.deepEqual(alerts, []);
  });

  it('reports slashing and capture-coalition entry only on the transition', () => {
    const entered = detect({
      current: [pool('grown.pool.near', { inCapture: true }), pool('hit.pool.near', { slashed: true })],
      previousByPoolId: { 'grown.pool.near': sample(), 'hit.pool.near': sample() },
    });
    assert.deepEqual(entered.map((alert) => alert.kind).sort(), ['capture', 'slashed']);

    const unchanged = detect({
      current: [pool('grown.pool.near', { inCapture: true }), pool('hit.pool.near', { slashed: true })],
      previousByPoolId: {
        'grown.pool.near': sample({ inCapture: true }),
        'hit.pool.near': sample({ slashed: true }),
      },
    });
    assert.deepEqual(unchanged, []);
  });

  it('says nothing about a pool it has never sampled', () => {
    // A fresh deploy sees the whole network for the first time. None of it is
    // a change, and watchers must not be notified about all of it.
    const alerts = detect({
      current: [pool('new.pool.near', { performancePercent: 12, slashed: true, inCapture: true })],
      previousByPoolId: {},
      previousEpochHeight: undefined,
    });
    assert.deepEqual(alerts, []);
  });

  it('carries fee changes through as alerts', () => {
    const [alert] = detect({ feeChanges: [{ poolId: 'pricey.pool.near', from: 5, to: 10 }] });
    assert.equal(alert.kind, 'fee');
    assert.equal(alert.poolId, 'pricey.pool.near');
    assert.equal(alert.from, 5);
    assert.equal(alert.to, 10);
    assert.equal(alert.epochStartHeight, EPOCH);
    assert.equal(alert.at, AT);
  });
});

describe('notification copy', () => {
  it('names the single event, and counts a batch', () => {
    assert.equal(alertTitle([{ kind: 'slashed', poolId: 'a.pool.near' }]), 'a.pool.near was slashed');
    assert.equal(
      alertTitle([{ kind: 'fee', poolId: 'a.pool.near' }, { kind: 'left-set', poolId: 'b.pool.near' }]),
      '2 updates across 2 watched pools',
    );
  });

  it('states what was observed without advising', () => {
    assert.equal(alertLine({ kind: 'fee', poolId: 'a.pool.near', from: 5, to: 10 }), 'a.pool.near: fee 5% → 10%');
    assert.equal(alertLine({ kind: 'capture', poolId: 'a.pool.near' }), 'a.pool.near: now inside the top third of active stake');
  });
});
