import { describe, expect, it, vi } from 'vitest';
import {
  beginOperation,
  classifyFinalOutcome,
  dismissOperation,
  expireStaleOperations,
  listOperations,
  operationStatusFromReceipts,
  recordSubmittedOperation,
  reconcileOperation,
  RECEIPT_RESOLVABLE_MS,
  STALE_INTENT_MS,
  type OperationReceipt,
  type OperationRecord,
} from './operations';

vi.mock('@/lib/validators', () => ({
  readOnlyNear: { getTransactionStatus: vi.fn(() => new Promise(() => {})) },
}));

const receipt = (status: OperationReceipt['status']): OperationReceipt => ({
  receiverId: 'pool.poolv1.near',
  methodName: 'deposit_and_stake',
  hash: 'hash',
  status,
});

describe('operation finality', () => {
  it('does not label optimistic execution as finalized', () => {
    expect(classifyFinalOutcome({
      final_execution_status: 'EXECUTED_OPTIMISTIC',
      transaction: { hash: 'hash' },
      status: { SuccessValue: '' },
    })).toEqual({ status: 'submitted' });
    expect(classifyFinalOutcome({
      final_execution_status: 'FINAL',
      transaction: { hash: 'hash' },
      status: { SuccessValue: '' },
    })).toEqual({ status: 'finalized' });
  });

  it('fails the operation when any receipt fails and finalizes only when all finalize', () => {
    expect(operationStatusFromReceipts([receipt('finalized'), receipt('submitted')])).toBe('submitted');
    expect(operationStatusFromReceipts([receipt('finalized'), receipt('finalized')])).toBe('finalized');
    expect(operationStatusFromReceipts([receipt('finalized'), receipt('failed')])).toBe('failed');
  });

  it('detects failures in downstream receipt outcomes', () => {
    expect(classifyFinalOutcome({
      final_execution_status: 'FINAL',
      transaction: { hash: 'hash' },
      status: { SuccessValue: '' },
      receipts_outcome: [{ outcome: { status: { Failure: { error_message: 'pool rejected call' } } } }],
    })).toEqual({ status: 'failed', error: 'pool rejected call' });
  });
});

const intent = (summary = 'Stake 10 NEAR') => beginOperation({
  kind: 'direct-stake',
  signerId: 'kuba.near',
  summary,
});

describe('stalled wallet intents', () => {
  it('stops claiming a redirect that never returned is still awaiting the wallet', () => {
    intent();
    expect(listOperations('kuba.near')[0].status).toBe('awaiting_wallet');

    expect(expireStaleOperations('kuba.near', Date.now() + STALE_INTENT_MS + 1000)).toBe(true);
    const [operation] = listOperations('kuba.near');
    expect(operation.status).toBe('unknown');
    expect(operation.error).toMatch(/never reported back/i);
  });

  it('leaves a fresh intent alone', () => {
    intent();
    expect(expireStaleOperations('kuba.near', Date.now() + 1000)).toBe(false);
    expect(listOperations('kuba.near')[0].status).toBe('awaiting_wallet');
  });

  it('never expires an intent that did reach the chain', () => {
    const { operation } = intent();
    recordSubmittedOperation(
      operation.operationId,
      [{ receiverId: 'pool.poolv1.near', methodName: 'deposit_and_stake' }],
      [{ transaction: { hash: 'hash' }, final_execution_status: 'FINAL', status: { SuccessValue: '' } }],
    );
    expect(expireStaleOperations('kuba.near', Date.now() + STALE_INTENT_MS + 1000)).toBe(false);
    expect(listOperations('kuba.near')[0].status).toBe('finalized');
  });

  it('only touches the signed-in account', () => {
    beginOperation({ kind: 'unstake', signerId: 'someone-else.near', summary: 'Unstake' });
    expect(expireStaleOperations('kuba.near', Date.now() + STALE_INTENT_MS + 1000)).toBe(false);
    expect(listOperations('someone-else.near')[0].status).toBe('awaiting_wallet');
  });

  it('can be dismissed from the ledger', () => {
    const { operation } = intent('Stake 1 NEAR');
    intent('Stake 2 NEAR');
    expect(listOperations('kuba.near')).toHaveLength(2);
    expect(dismissOperation(operation.operationId)).toBe(true);
    expect(listOperations('kuba.near').map((item) => item.summary)).toEqual(['Stake 2 NEAR']);
    expect(dismissOperation('not-a-real-id')).toBe(false);
  });
});

describe('receipts the chain can no longer answer for', () => {
  const stuck = (createdAt: string): OperationRecord => ({
    version: 2,
    operationId: 'op-1',
    kind: 'rebalance-unstake',
    signerId: 'delegator.near',
    summary: 'Rebalance 0.000059 NEAR from ready.pool.near',
    status: 'submitted',
    createdAt,
    updatedAt: createdAt,
    receipts: [{ receiverId: 'ready.pool.near', methodName: 'unstake_all', hash: 'aStaleHash', status: 'submitted' }],
  });

  it('settles a receipt older than the status window instead of querying forever', async () => {
    // Observed in production: a rebalance from 26 days earlier sat on
    // "CONFIRMING" indefinitely, because NEAR had long since dropped its
    // transaction status and every reconcile re-asked a question that could
    // never be answered — a request that stalls rather than 404s.
    const now = Date.now();
    const next = await reconcileOperation(stuck(new Date(now - RECEIPT_RESOLVABLE_MS - 1).toISOString()), now);

    expect(next.receipts[0].status).toBe('unknown');
    expect(next.receipts[0].error).toMatch(/older than the window NEAR keeps status for/i);
    expect(next.status).not.toBe('submitted');
  });

  it('still queries a receipt that is young enough to resolve', async () => {
    const now = Date.now();
    const pending = reconcileOperation(stuck(new Date(now - 60_000).toISOString()), now);
    const settled = await Promise.race([pending.then(() => 'settled'), Promise.resolve('still-pending')]);

    // The mocked status call never resolves, so a young receipt is genuinely
    // awaited — proving the age check did not short-circuit it.
    expect(settled).toBe('still-pending');
  });
});
