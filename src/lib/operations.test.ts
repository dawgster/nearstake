import { describe, expect, it } from 'vitest';
import {
  beginOperation,
  classifyFinalOutcome,
  dismissOperation,
  expireStaleOperations,
  listOperations,
  operationStatusFromReceipts,
  recordSubmittedOperation,
  STALE_INTENT_MS,
  type OperationReceipt,
} from './operations';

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
