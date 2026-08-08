import { describe, expect, it } from 'vitest';
import { classifyFinalOutcome, operationStatusFromReceipts, type OperationReceipt } from './operations';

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
