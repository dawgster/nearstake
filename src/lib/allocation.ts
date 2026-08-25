import type { Allocation } from '@/types';

const YOCTO_DIGITS = 24;

export function parseNearToYocto(value: string): bigint {
  const normalized = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{0,24})?$/.test(normalized)) {
    throw new Error('Enter a positive NEAR amount with up to 24 decimal places.');
  }

  const [whole, fraction = ''] = normalized.split('.');
  const fractionPadded = fraction.padEnd(YOCTO_DIGITS, '0');
  return (BigInt(whole) * (10n ** 24n)) + BigInt(fractionPadded || '0');
}

export function formatYoctoNear(value: bigint, maxDecimals = 4): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / (10n ** 24n);
  const fraction = (absolute % (10n ** 24n))
    .toString()
    .padStart(24, '0')
    .slice(0, maxDecimals)
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/**
 * Like formatYoctoNear but keeps trailing zeros, so a live-updating counter
 * has a stable width and every tick is visible.
 */
export function formatYoctoNearFixed(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / (10n ** 24n);
  const fraction = (absolute % (10n ** 24n)).toString().padStart(24, '0').slice(0, decimals);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Short display form for large stake figures: 30.54M, 5.00K, 812. */
export function compactStake(yocto: string): string {
  const whole = BigInt(yocto) / (10n ** 24n);
  if (whole >= 1_000_000n) return `${(Number(whole / 10_000n) / 100).toLocaleString()}M`;
  if (whole >= 1_000n) return `${(Number(whole / 10n) / 100).toLocaleString()}K`;
  return formatYoctoNear(BigInt(yocto), 0);
}

export function evenWeights(ids: string[]): Record<string, number> {
  if (ids.length === 0) return {};
  const base = Math.floor(100 / ids.length);
  let remainder = 100 - (base * ids.length);
  return Object.fromEntries(ids.map((id) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return [id, base + extra];
  }));
}

export function rebalanceWeights(
  current: Record<string, number>,
  changedId: string,
  requested: number,
): Record<string, number> {
  const ids = Object.keys(current);
  if (ids.length <= 1) return ids.length ? { [ids[0]]: 100 } : {};

  const target = Math.max(0, Math.min(100, Math.round(requested)));
  const others = ids.filter((id) => id !== changedId);
  const remaining = 100 - target;
  const previousOtherTotal = others.reduce((sum, id) => sum + current[id], 0);
  const raw = others.map((id) => ({
    id,
    value: previousOtherTotal === 0 ? remaining / others.length : (current[id] / previousOtherTotal) * remaining,
  }));
  const next: Record<string, number> = { [changedId]: target };
  let allocated = target;

  raw.forEach(({ id, value }) => {
    next[id] = Math.floor(value);
    allocated += next[id];
  });

  raw
    .sort((a, b) => (b.value % 1) - (a.value % 1) || a.id.localeCompare(b.id))
    .slice(0, 100 - allocated)
    .forEach(({ id }) => { next[id] += 1; });

  return next;
}

export function addAllocationWeight(current: Record<string, number>, validatorId: string): Record<string, number> {
  if (!validatorId || current[validatorId] !== undefined) return current;
  const currentIds = Object.keys(current);
  if (!currentIds.length) return { [validatorId]: 100 };
  const targetWeight = Math.max(1, Math.round(100 / (currentIds.length + 1)));
  return rebalanceWeights({ ...current, [validatorId]: 0 }, validatorId, targetWeight);
}

export function buildAllocations(totalNear: string, weights: Record<string, number>): Allocation[] {
  const totalYocto = parseNearToYocto(totalNear);
  if (totalYocto <= 0n) throw new Error('Stake amount must be greater than zero.');

  const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
  const weightTotal = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (weightTotal !== 100) throw new Error('Validator weights must total 100%.');

  const allocations = entries.map(([validatorId, weight]) => ({
    validatorId,
    weight,
    amountYocto: ((totalYocto * BigInt(weight)) / 100n).toString(),
  }));

  const allocated = allocations.reduce((sum, item) => sum + BigInt(item.amountYocto), 0n);
  const residual = totalYocto - allocated;
  if (residual > 0n) {
    const residualIndex = allocations.reduce((best, item, index, list) => (
      item.weight > list[best].weight ? index : best
    ), 0);
    allocations[residualIndex].amountYocto = (BigInt(allocations[residualIndex].amountYocto) + residual).toString();
  }

  return allocations;
}
