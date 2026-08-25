import { useEffect, useRef, useState } from 'react';
import { accruedYocto } from '@/lib/accrual';

const TICK_MS = 250;

export interface AccruingBalance {
  /** Base + estimated accrual since the anchor, in yoctoNEAR. */
  displayYocto: bigint | undefined;
  /** True while the counter is ticking; false for static or reduced motion. */
  streaming: boolean;
}

/**
 * A balance that visibly streams upward at the estimated reward rate.
 *
 * `baseYocto` is the real on-chain figure and stays the anchor: the counter
 * only adds the estimated accrual since it loaded, so it can never drift far
 * from truth — a refresh re-anchors it. Honors prefers-reduced-motion by not
 * animating at all.
 */
export function useAccruingBalance(baseYocto: bigint | undefined, apyPercent: number | undefined): AccruingBalance {
  const [displayYocto, setDisplayYocto] = useState<bigint | undefined>(baseYocto);
  const anchorRef = useRef<{ base: bigint; at: number } | undefined>(undefined);

  useEffect(() => {
    if (!baseYocto) {
      anchorRef.current = undefined;
      setDisplayYocto(undefined);
      return;
    }
    anchorRef.current = { base: baseYocto, at: Date.now() };
    setDisplayYocto(baseYocto);
  }, [baseYocto]);

  useEffect(() => {
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!baseYocto || !apyPercent || reducedMotion) return undefined;

    const tick = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      setDisplayYocto(anchor.base + accruedYocto(anchor.base, apyPercent, Date.now() - anchor.at));
    };
    const timer = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(timer);
  }, [apyPercent, baseYocto]);

  return { displayYocto, streaming: Boolean(baseYocto && apyPercent && displayYocto !== undefined) };
}
