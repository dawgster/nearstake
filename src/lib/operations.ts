import { readOnlyNear } from '@/lib/validators';

const OPERATION_STORAGE_KEY = 'nearstake:operations:v2';
const OPERATION_EVENT = 'nearstake:operations-changed';

export type OperationKind = 'direct-stake' | 'metapool-vote' | 'metapool-refresh' | 'unstake' | 'rebalance-unstake' | 'withdraw';
export type OperationStatus = 'awaiting_wallet' | 'submitted' | 'finalized' | 'failed' | 'unknown';
export type OperationReceiptStatus = 'submitted' | 'finalized' | 'failed' | 'unknown';

export interface OperationReceipt {
  receiverId: string;
  methodName: string;
  hash?: string;
  status: OperationReceiptStatus;
  error?: string;
  finalizedAt?: string;
  lastCheckedAt?: string;
}

export interface OperationRecord {
  version: 2;
  operationId: string;
  kind: OperationKind;
  signerId: string;
  summary: string;
  status: OperationStatus;
  createdAt: string;
  updatedAt: string;
  receipts: OperationReceipt[];
  details?: Record<string, unknown>;
  nextAction?: string;
  error?: string;
}

interface BeginOperationInput {
  kind: OperationKind;
  signerId: string;
  summary: string;
  details?: Record<string, unknown>;
  nextAction?: string;
}

interface SubmittedTransaction {
  receiverId: string;
  methodName: string;
}

function storageAvailable() {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function emitChange() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPERATION_EVENT));
}

function safeParseOperations(raw: string | null): OperationRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is OperationRecord => Boolean(
      item && typeof item === 'object' &&
      (item as OperationRecord).version === 2 &&
      typeof (item as OperationRecord).operationId === 'string' &&
      typeof (item as OperationRecord).signerId === 'string' &&
      Array.isArray((item as OperationRecord).receipts),
    ));
  } catch {
    return [];
  }
}

function readAllOperations() {
  if (!storageAvailable()) return [];
  return safeParseOperations(localStorage.getItem(OPERATION_STORAGE_KEY));
}

function writeAllOperations(operations: OperationRecord[]) {
  if (!storageAvailable()) return false;
  try {
    localStorage.setItem(OPERATION_STORAGE_KEY, JSON.stringify(operations.slice(0, 250)));
    emitChange();
    return true;
  } catch {
    return false;
  }
}

function upsertOperation(operation: OperationRecord) {
  const operations = readAllOperations();
  const existingIndex = operations.findIndex((item) => item.operationId === operation.operationId);
  if (existingIndex >= 0) operations[existingIndex] = operation;
  else operations.unshift(operation);
  return writeAllOperations(operations);
}

export function transactionHash(outcome: unknown) {
  if (!outcome || typeof outcome !== 'object' || !('transaction' in outcome)) return undefined;
  return (outcome as { transaction?: { hash?: string } }).transaction?.hash;
}

function failureFromStatus(status: unknown) {
  if (!status || typeof status !== 'object' || !('Failure' in status)) return undefined;
  const failure = (status as { Failure?: { error_message?: string; error_type?: string } }).Failure;
  return failure?.error_message || failure?.error_type || 'The transaction failed on-chain.';
}

export function classifyFinalOutcome(outcome: unknown): { status: OperationReceiptStatus; error?: string } {
  if (!outcome || typeof outcome !== 'object') return { status: 'unknown' };
  const value = outcome as { final_execution_status?: string; status?: unknown; receipts_outcome?: Array<{ outcome?: { status?: unknown } }> };
  const directFailure = failureFromStatus(value.status);
  const receiptFailure = value.receipts_outcome?.map((receipt) => failureFromStatus(receipt.outcome?.status)).find(Boolean);
  if (directFailure || receiptFailure) return { status: 'failed', error: directFailure || receiptFailure };
  if (value.final_execution_status === 'FINAL') return { status: 'finalized' };
  return { status: transactionHash(outcome) ? 'submitted' : 'unknown' };
}

export function operationStatusFromReceipts(receipts: OperationReceipt[], fallback: OperationStatus = 'submitted'): OperationStatus {
  if (receipts.some((receipt) => receipt.status === 'failed')) return 'failed';
  if (receipts.length > 0 && receipts.every((receipt) => receipt.status === 'finalized')) return 'finalized';
  if (receipts.some((receipt) => receipt.status === 'unknown')) return 'unknown';
  if (receipts.some((receipt) => receipt.status === 'submitted')) return 'submitted';
  return fallback;
}

export function beginOperation(input: BeginOperationInput) {
  const now = new Date().toISOString();
  const operation: OperationRecord = {
    version: 2,
    operationId: crypto.randomUUID(),
    kind: input.kind,
    signerId: input.signerId,
    summary: input.summary,
    status: 'awaiting_wallet',
    createdAt: now,
    updatedAt: now,
    receipts: [],
    details: input.details,
    nextAction: input.nextAction,
  };
  return { operation, persisted: upsertOperation(operation) };
}

export function recordSubmittedOperation(operationId: string, transactions: SubmittedTransaction[], outcomes: unknown[]) {
  const operation = readAllOperations().find((item) => item.operationId === operationId);
  if (!operation) return false;
  const now = new Date().toISOString();
  const receipts = transactions.map((transaction, index): OperationReceipt => {
    const outcome = outcomes[index];
    const classification = classifyFinalOutcome(outcome);
    return {
      ...transaction,
      hash: transactionHash(outcome),
      status: classification.status,
      error: classification.error,
      finalizedAt: classification.status === 'finalized' ? now : undefined,
      lastCheckedAt: now,
    };
  });
  return upsertOperation({
    ...operation,
    receipts,
    status: operationStatusFromReceipts(receipts),
    updatedAt: now,
  });
}

export function markOperationUnknown(operationId: string, error: unknown) {
  const operation = readAllOperations().find((item) => item.operationId === operationId);
  if (!operation) return false;
  return upsertOperation({
    ...operation,
    status: 'unknown',
    error: error instanceof Error ? error.message : 'The wallet outcome is unknown.',
    updatedAt: new Date().toISOString(),
  });
}

/**
 * How long an intent may sit in `awaiting_wallet` before we stop implying the
 * wallet is still open. A redirect wallet that never comes back leaves a record
 * with no receipts and therefore no hash, which reconciliation cannot resolve —
 * it would otherwise claim "Awaiting wallet" forever.
 */
export const STALE_INTENT_MS = 30 * 60 * 1000;

export function expireStaleOperations(signerId: string, now = Date.now()) {
  const operations = readAllOperations();
  let changed = false;
  const next = operations.map((operation) => {
    const stale = operation.signerId === signerId &&
      operation.status === 'awaiting_wallet' &&
      operation.receipts.length === 0 &&
      now - new Date(operation.createdAt).getTime() > STALE_INTENT_MS;
    if (!stale) return operation;
    changed = true;
    return {
      ...operation,
      status: 'unknown' as const,
      error: 'The wallet never reported back, so this intent was never confirmed. Check your account history before retrying.',
      updatedAt: new Date(now).toISOString(),
    };
  });
  if (changed) writeAllOperations(next);
  return changed;
}

export function dismissOperation(operationId: string) {
  const operations = readAllOperations();
  const next = operations.filter((operation) => operation.operationId !== operationId);
  if (next.length === operations.length) return false;
  return writeAllOperations(next);
}

export function listOperations(signerId?: string) {
  return readAllOperations()
    .filter((operation) => !signerId || operation.signerId === signerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function subscribeOperations(listener: () => void) {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(OPERATION_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(OPERATION_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export async function reconcileOperation(operation: OperationRecord) {
  if (!operation.receipts.some((receipt) => receipt.hash && receipt.status !== 'finalized' && receipt.status !== 'failed')) return operation;
  const checkedAt = new Date().toISOString();
  const receipts = await Promise.all(operation.receipts.map(async (receipt): Promise<OperationReceipt> => {
    if (!receipt.hash || receipt.status === 'finalized' || receipt.status === 'failed') return receipt;
    try {
      const outcome = await readOnlyNear.getTransactionStatus(receipt.hash, operation.signerId, 'FINAL');
      const classification = classifyFinalOutcome(outcome);
      return {
        ...receipt,
        status: classification.status,
        error: classification.error,
        lastCheckedAt: checkedAt,
        finalizedAt: classification.status === 'finalized' ? checkedAt : receipt.finalizedAt,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not verify transaction finality.';
      const definitivelyFailed = /invalid transaction|execution.*fail|invalidtxerror/i.test(message);
      return { ...receipt, status: definitivelyFailed ? 'failed' : receipt.status, error: message, lastCheckedAt: checkedAt };
    }
  }));
  const next: OperationRecord = {
    ...operation,
    receipts,
    status: operationStatusFromReceipts(receipts, operation.status),
    updatedAt: checkedAt,
  };
  upsertOperation(next);
  return next;
}

export async function reconcileOperations(signerId: string) {
  const operations = listOperations(signerId);
  return Promise.all(operations.map((operation) => reconcileOperation(operation)));
}

