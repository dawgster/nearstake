import { NearSymbol } from '@/components/NearSymbol';
import { formatYoctoNearFixed } from '@/lib/allocation';
import { useAccruingBalance } from '@/hooks/useAccruingBalance';

interface StreamingNearProps {
  baseYocto: bigint | undefined;
  apyPercent: number | undefined;
  decimals?: number;
}

/**
 * A NEAR amount that visibly streams upward at the estimated reward rate.
 * The ≈ and the tooltip carry the honesty: it is the estimate accruing in
 * real time, re-anchored to the real on-chain balance on every refresh.
 */
export function StreamingNear({ baseYocto, apyPercent, decimals = 8 }: StreamingNearProps) {
  const { displayYocto, streaming } = useAccruingBalance(baseYocto, apyPercent);
  if (displayYocto === undefined) return <strong>—</strong>;
  return (
    <strong
      title={streaming
        ? `Streaming the estimated reward accrual at ${apyPercent?.toFixed(2)}% net APY. An estimate, re-anchored to your real balance on every refresh — actual NEAR rewards post per epoch.`
        : undefined}
    >
      {streaming ? '≈ ' : ''}{formatYoctoNearFixed(displayYocto, decimals)}<NearSymbol />
    </strong>
  );
}
