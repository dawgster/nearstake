import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Copy, LoaderCircle } from 'lucide-react';
import { useDialog } from '@/hooks/useDialog';
import { Sparkline } from '@/components/Sparkline';
import { usePoolsHistory } from '@/hooks/usePoolsHistory';
import { measureCurrentEpochsPerYear, fetchSharedValidators } from '@/lib/validators';
import { fetchMix, mixSharingConfigured, type SharedMix } from '@/lib/mixShare';
import { computeMixQuests } from '@/lib/quests';
import { netApyPercent, rewardApyPercent as annualizeRewardApy, formatNetApy } from '@/lib/netApy';
import type { ValidatorProfile } from '@/types';

interface MixPageProps {
  mixId: string;
  onImport: (poolIds: string[]) => void;
  onBack: () => void;
}

type LoadState = 'loading' | 'ready' | 'error';

/**
 * A shared mix, behind a short link: the pools, the weights, the estimated
 * net APY, the quests it earns, and one tap to make it yours.
 */
export function MixPage({ mixId, onImport, onBack }: MixPageProps) {
  const { containerRef } = useDialog<HTMLElement>({ open: true, onClose: onBack });
  const [state, setState] = useState<LoadState>('loading');
  const [mix, setMix] = useState<SharedMix>();
  const [profiles, setProfiles] = useState<Record<string, ValidatorProfile>>({});
  const [epochsPerYear, setEpochsPerYear] = useState<number>();
  const [copied, setCopied] = useState(false);
  const [imported, setImported] = useState(false);

  const poolIds = useMemo(() => Object.keys(mix?.weights ?? {}), [mix]);
  const historyByPoolId = usePoolsHistory(poolIds);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    void fetchMix(mixId)
      .then(async (loaded) => {
        if (cancelled) return;
        setMix(loaded);
        const resolved = await fetchSharedValidators(Object.keys(loaded.weights));
        if (!cancelled) setProfiles(resolved);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => { cancelled = true; };
  }, [mixId]);

  useEffect(() => {
    void measureCurrentEpochsPerYear().then(setEpochsPerYear).catch(() => undefined);
  }, []);

  // Fees come from the shared validator read when it worked, else the cache.
  const feeByPool = useMemo(() => {
    const fees: Record<string, number | undefined> = {};
    for (const poolId of poolIds) fees[poolId] = profiles[poolId]?.feePercent;
    return fees;
  }, [poolIds, profiles]);

  const apySeriesByPool = useMemo(() => {
    const series: Record<string, Array<number | undefined>> = {};
    for (const poolId of poolIds) {
      series[poolId] = (historyByPoolId[poolId] ?? []).map((sample) => netApyPercent({
        feePercent: sample.feePercent,
        performancePercent: sample.performancePercent,
        rewardApyPercent: annualizeRewardApy(sample.rewardYocto, sample.stakeYocto, epochsPerYear),
      }));
    }
    return series;
  }, [poolIds, historyByPoolId, epochsPerYear]);

  const weightedApy = useMemo(() => {
    if (!mix) return undefined;
    let sum = 0;
    let totalWeight = 0;
    for (const [poolId, percent] of Object.entries(mix.weights)) {
      const samples = historyByPoolId[poolId] ?? [];
      const latest = samples.at(-1);
      if (!latest) continue;
      const apy = netApyPercent({
        feePercent: latest.feePercent,
        performancePercent: latest.performancePercent,
        rewardApyPercent: annualizeRewardApy(latest.rewardYocto, latest.stakeYocto, epochsPerYear),
      });
      if (apy !== undefined) {
        sum += apy * percent;
        totalWeight += percent;
      }
    }
    return totalWeight > 0 ? sum / totalWeight : undefined;
  }, [mix, historyByPoolId, epochsPerYear]);

  const quests = useMemo(() => computeMixQuests({
    weights: mix?.weights ?? {},
    feeByPool,
    bandByPool: Object.fromEntries(Object.entries(profiles).map(([poolId, profile]) => [poolId, profile.stakeBand])),
  }), [mix, feeByPool, profiles]);

  const sortedPools = useMemo(() => [...poolIds].sort((a, b) => (mix?.weights[b] ?? 0) - (mix?.weights[a] ?? 0)), [poolIds, mix]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard blocked; the address bar still works.
    }
  };

  if (state === 'error') {
    return (
      <main id="main-content" className="mix-page">
        <section className="mix-card">
          <p className="kicker">Shared mix</p>
          <h1>This mix link<br /><em>doesn’t go anywhere.</em></h1>
          <p className="mix-lede">The link may be mistyped, or the mix was removed.</p>
          <button className="primary-action" type="button" onClick={onBack}>Discover validators <ArrowLeft size={16} /></button>
        </section>
      </main>
    );
  }

  return (
    <main id="main-content" className="mix-page" ref={containerRef}>
      <section className="mix-card">
        <button className="text-button mix-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <p className="kicker">A shared NEAR mix</p>
        <h1>Copy this<br /><em>chemistry.</em></h1>

        {state === 'loading' || !mix ? (
          <p className="mix-lede"><LoaderCircle className="spin" size={16} /> Reading the mix…</p>
        ) : (
          <>
            <div className="mix-stats">
              <div><span>Est. net APY</span><strong>{formatNetApy(weightedApy)}</strong><small>Staked-weighted estimate</small></div>
              <div><span>Pools</span><strong>{poolIds.length}</strong><small>{mix.views} view{mix.views === 1 ? '' : 's'}</small></div>
              <div><span>Earned badges</span><strong>{quests.filter((quest) => quest.earned).length}<em>/{quests.length}</em></strong><small>Delegator quests</small></div>
            </div>

            <div className="mix-quests">
              {quests.map((quest) => (
                <span key={quest.id} className={`quest-pill${quest.earned ? ' earned' : ''}`}>
                  {quest.earned ? <BadgeCheck size={13} /> : null} {quest.label}
                </span>
              ))}
            </div>

            <div className="mix-pools">
              {sortedPools.map((poolId, index) => {
                const profile = profiles[poolId];
                return (
                  <div className="mix-pool-row" key={poolId}>
                    <span className={`mix-pool-number accent-${profile?.accent ?? 'tomato'}`}>{index + 1}</span>
                    <div className="mix-pool-main">
                      <strong>{poolId}</strong>
                      <small>{profile ? `${profile.stakeBand} pool · rank #${profile.rank}` : 'live on-chain pool'}</small>
                    </div>
                    {(apySeriesByPool[poolId]?.filter((value) => value !== undefined).length ?? 0) > 1 && (
                      <Sparkline values={apySeriesByPool[poolId]} width={110} height={26} label={`${poolId} estimated net APY trend`} className="mix-sparkline" />
                    )}
                    <output>{mix.weights[poolId]}%</output>
                  </div>
                );
              })}
            </div>

            <div className="mix-actions">
              <button
                className="primary-action"
                type="button"
                disabled={imported}
                onClick={() => {
                  onImport(sortedPools);
                  setImported(true);
                }}
              >
                {imported ? <><Check size={17} /> Added to your shortlist</> : <>Make this mix yours <ArrowRight size={17} /></>}
              </button>
              {mixSharingConfigured() && (
                <button className="secondary-action" type="button" onClick={() => void copyLink()}>
                  {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Link copied' : 'Copy link'}
                </button>
              )}
            </div>
            <p className="mix-fine-print">Estimates from live mainnet data, not promises. Making it yours adds these pools to your shortlist; your wallet signs every stake.</p>
          </>
        )}
      </section>
    </main>
  );
}
