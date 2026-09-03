import { useEffect, useRef, useState } from 'react';
import { BLOCKS_PER_EPOCH, MAINNET_RPC_URL } from '@/config';
import { fetchJson } from '@/lib/http';
import { measureCurrentEpochsPerYear } from '@/lib/validators';

const RPC_URL = MAINNET_RPC_URL;
const POLL_MS = 30_000;

export interface EpochClock {
  /** 0–1 through the current epoch, from block heights. */
  progress: number | undefined;
  /** Estimated time until the epoch (and its rewards) rolls, in ms. */
  etaMs: number | undefined;
  /** True once the chain has passed the epoch the feed was built from. */
  rolled: boolean;
}

async function fetchLatestBlockHeight(): Promise<number | undefined> {
  // The clock is decoration: a failed poll leaves the last good reading on
  // screen and the next tick tries again, so every error collapses to undefined.
  try {
    const json = await fetchJson<{ result?: { sync_info?: { latest_block_height?: unknown } } }>(RPC_URL, {
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'nearstake-epoch', method: 'status', params: [] }),
      },
    });
    const height = json?.result?.sync_info?.latest_block_height;
    return typeof height === 'number' ? height : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Live epoch progress for the header pulse. Block heights give exact progress
 * through the epoch; the measured epochs-per-year figure converts remaining
 * blocks into wall-clock time. `rolled` flips when the chain moves past the
 * epoch the current feed was built from — rewards have posted, refresh to see
 * them.
 */
export function useEpochClock(epochStartHeight: number | undefined): EpochClock {
  const [latestHeight, setLatestHeight] = useState<number>();
  const [secondsPerBlock, setSecondsPerBlock] = useState<number>();
  const rolledRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void fetchLatestBlockHeight().then((height) => {
        if (!cancelled && height !== undefined) setLatestHeight(height);
      });
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void measureCurrentEpochsPerYear().then((epochsPerYear) => {
      if (!cancelled && epochsPerYear > 0) setSecondsPerBlock((365 * 24 * 60 * 60) / epochsPerYear / BLOCKS_PER_EPOCH);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // A new feed epoch resets the roll flag.
  const lastEpochRef = useRef(epochStartHeight);
  if (epochStartHeight !== lastEpochRef.current) {
    lastEpochRef.current = epochStartHeight;
    rolledRef.current = false;
  }

  const progress = epochStartHeight !== undefined && latestHeight !== undefined
    ? Math.min(1, Math.max(0, (latestHeight - epochStartHeight) / BLOCKS_PER_EPOCH))
    : undefined;
  const rolled = progress !== undefined && progress >= 1;
  if (rolled) rolledRef.current = true;

  const etaMs = progress !== undefined && secondsPerBlock !== undefined
    ? (BLOCKS_PER_EPOCH - (progress * BLOCKS_PER_EPOCH)) * secondsPerBlock * 1000
    : undefined;

  return { progress, etaMs, rolled };
}

export function formatEta(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes.toString().padStart(2, '0')}m` : `${minutes}m`;
}
