import { useCallback, useEffect, useMemo, useState } from 'react';
import { Actions, useNearWallet } from 'near-connect-hooks';
import { Activity, AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Clock3, ExternalLink, Gauge, Landmark, LoaderCircle, RefreshCw, RotateCw, ShieldAlert, Target, TrendingUp, Vote, Wallet, X } from 'lucide-react';
import { GAS_PER_META_VOTE, META_POOL_REFRESH_DEPOSIT, META_POOL_VOTE_CONTRACT } from '@/config';
import { formatYoctoNear } from '@/lib/allocation';
import { getBalanceHistory, recordBalanceSnapshot } from '@/lib/balanceHistory';
import { usePoolsHistory } from '@/hooks/usePoolsHistory';
import { fetchMetaPoolVotingState, formatVotingPower, voteExpiryStatus, type MetaPoolVotingState } from '@/lib/metapool';
import { beginOperation, dismissOperation, expireStaleOperations, listOperations, markOperationUnknown, reconcileOperations, recordSubmittedOperation, subscribeOperations, type OperationRecord, type OperationStatus } from '@/lib/operations';
import { actualPortfolioImpact, calculatePortfolioDrift, diversificationImpact, getPortfolioTarget, subscribePortfolioTargets, type PortfolioTarget } from '@/lib/portfolioTargets';
import { fetchStakingPortfolio, portfolioTotals, type PortfolioTotals, type StakingPortfolio } from '@/lib/stakingPortfolio';
import { NearSymbol } from '@/components/NearSymbol';
import { PositionsPanel } from '@/components/PositionsPanel';
import { Sparkline } from '@/components/Sparkline';
import { StreamingNear } from '@/components/StreamingNear';
import { useAccruingBalance } from '@/hooks/useAccruingBalance';
import { usePoolsNetApy } from '@/hooks/usePoolsNetApy';
import type { ValidatorProfile } from '@/types';

export type ControlTab = 'overview' | 'positions';

interface ControlCenterProps {
  shortlist: ValidatorProfile[];
  shortlistTarget: number;
  tab: ControlTab;
  onTabChange: (tab: ControlTab) => void;
  onBack: () => void;
  onBuildMix: () => void;
}

const statusLabels: Record<OperationStatus, string> = {
  awaiting_wallet: 'Awaiting wallet',
  submitted: 'Confirming',
  finalized: 'Final',
  failed: 'Failed on-chain',
  unknown: 'Needs verification',
};

/** Digits only — every call site pairs this with a <NearSymbol />. */
function displayNear(value: bigint, decimals = 4) {
  const magnitude = value < 0n ? -value : value;
  if (magnitude === 0n) return '0';
  const formatted = formatYoctoNear(magnitude, decimals);
  // A non-zero balance must never render as a flat 0.
  return formatted === '0' ? `<0.${'0'.repeat(Math.max(0, decimals - 1))}1` : formatted;
}

/**
 * Everything the account holds inside staking pools. Stake that finishes
 * unbonding moves to `withdrawable`, so a total that omits it reports a
 * maturing position as a loss.
 */
function heldInPools(totals: PortfolioTotals) {
  return totals.staked + totals.unbonding + totals.withdrawable;
}

function operationIcon(status: OperationStatus) {
  if (status === 'finalized') return <CheckCircle2 size={17} />;
  if (status === 'failed') return <ShieldAlert size={17} />;
  if (status === 'unknown') return <AlertTriangle size={17} />;
  return <Clock3 size={17} />;
}

/**
 * The one wallet-aware surface. Overview is the watching half — growth, target
 * drift, deadlines, finality — and Positions is the acting half. They were two
 * pages that read the same account twice and spent half the overview's inbox
 * linking to each other.
 */
export function ControlCenter({ shortlist, shortlistTarget, tab, onTabChange, onBack, onBuildMix }: ControlCenterProps) {
  const { signedAccountId, signIn, signAndSendTransactions, getBalance } = useNearWallet();
  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [portfolio, setPortfolio] = useState<StakingPortfolio>();
  const [target, setTarget] = useState<PortfolioTarget>();
  const [voteTarget, setVoteTarget] = useState<PortfolioTarget>();
  const [metaState, setMetaState] = useState<MetaPoolVotingState>();
  const [loading, setLoading] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [refreshingVotes, setRefreshingVotes] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const syncLocal = useCallback(() => {
    setOperations(listOperations(signedAccountId));
    setTarget(signedAccountId ? getPortfolioTarget(signedAccountId, 'direct') : undefined);
    setVoteTarget(signedAccountId ? getPortfolioTarget(signedAccountId, 'metapool') : undefined);
  }, [signedAccountId]);

  const loadOnChain = useCallback(async () => {
    if (!signedAccountId) {
      setPortfolio(undefined);
      setMetaState(undefined);
      return;
    }
    setLoading(true);
    setError('');
    const [portfolioResult, metaResult] = await Promise.allSettled([
      fetchStakingPortfolio(signedAccountId, shortlist.map((validator) => validator.accountId)),
      fetchMetaPoolVotingState(signedAccountId),
    ]);
    if (portfolioResult.status === 'fulfilled') setPortfolio(portfolioResult.value);
    else setError(portfolioResult.reason instanceof Error ? portfolioResult.reason.message : 'Could not load staking positions.');
    if (metaResult.status === 'fulfilled') setMetaState(metaResult.value);
    setLoading(false);
  }, [shortlist, signedAccountId]);

  const reconcile = useCallback(async () => {
    if (!signedAccountId) return;
    setReconciling(true);
    try {
      expireStaleOperations(signedAccountId);
      // Deliberately concurrent, not sequential. Reconciliation asks the chain
      // about receipts it may no longer be able to answer for — NEAR drops
      // transaction status a few epochs on — and that request can stall. When
      // loadOnChain() ran after it, a single unanswerable receipt stopped the
      // portfolio from ever being fetched, and the page told a funded account
      // it had no pools, with no error and no warning. Balances are on-chain
      // truth and must never be gated behind bookkeeping.
      const [reconciled] = await Promise.allSettled([
        reconcileOperations(signedAccountId),
        loadOnChain(),
      ]);
      if (reconciled.status === 'fulfilled') syncLocal();
    } finally {
      setReconciling(false);
    }
  }, [loadOnChain, signedAccountId, syncLocal]);

  useEffect(() => {
    syncLocal();
    const unsubscribeOperations = subscribeOperations(syncLocal);
    const unsubscribeTargets = subscribePortfolioTargets(syncLocal);
    return () => { unsubscribeOperations(); unsubscribeTargets(); };
  }, [syncLocal]);

  useEffect(() => {
    if (!signedAccountId) {
      void loadOnChain();
      return;
    }
    // reconcile() ends with its own loadOnChain(), so calling both here fetched
    // the whole portfolio twice on every mount.
    const needsReconciling = listOperations(signedAccountId).some(
      (operation) => operation.status !== 'finalized' && operation.status !== 'failed',
    );
    if (needsReconciling) void reconcile();
    else void loadOnChain();
  }, [loadOnChain, reconcile, signedAccountId]);

  const dismiss = useCallback((operationId: string) => {
    dismissOperation(operationId);
    syncLocal();
  }, [syncLocal]);

  const positions = useMemo(() => portfolio?.positions ?? [], [portfolio]);
  const totals = useMemo(() => portfolioTotals(positions), [positions]);
  const poolIds = useMemo(() => positions.map((position) => position.poolId), [positions]);

  // Daily total-worth snapshots: liquid + staked + unbonding, so moving NEAR
  // into a pool shifts buckets without moving the line — only rewards do that.
  const [balanceSeries, setBalanceSeries] = useState(() => (signedAccountId ? getBalanceHistory(signedAccountId) : []));
  const [liquidYocto, setLiquidYocto] = useState<bigint>();
  useEffect(() => {
    setBalanceSeries(signedAccountId ? getBalanceHistory(signedAccountId) : []);
    setLiquidYocto(undefined);
  }, [signedAccountId]);

  useEffect(() => {
    if (!portfolio || !signedAccountId) return undefined;
    let cancelled = false;
    void getBalance(signedAccountId).then((liquid) => {
      if (cancelled) return;
      setLiquidYocto(liquid);
      // A read that lost pools to a FastNEAR timeout or a failed contract call
      // sums to less than the account holds. Recording it would write a cliff
      // into the history — and because the snapshot upserts by date, it would
      // overwrite a good reading taken earlier the same day.
      if (!portfolio.totalsComplete) return;
      const onChainTotals = portfolioTotals(portfolio.positions);
      setBalanceSeries(recordBalanceSnapshot(signedAccountId, (heldInPools(onChainTotals) + liquid).toString()));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [getBalance, portfolio, signedAccountId]);

  // 1e18 in BigInt keeps micro-NEAR precision; the remaining 1e6 lands in NEAR.
  const growthSeries = useMemo(() => balanceSeries.map((snapshot) => Number(BigInt(snapshot.totalYocto) / 10n ** 18n) / 1e6), [balanceSeries]);
  // Displayed from the exact yocto figures rather than the plotted floats.
  const growthDeltaYocto = balanceSeries.length >= 2
    ? BigInt(balanceSeries.at(-1)!.totalYocto) - BigInt(balanceSeries[0].totalYocto)
    : undefined;
  const drift = useMemo(() => target ? calculatePortfolioDrift(positions, target) : [], [positions, target]);
  const actualImpact = useMemo(() => actualPortfolioImpact(positions), [positions]);
  const targetImpact = useMemo(() => target ? diversificationImpact(target.weights) : undefined, [target]);
  // A timestamp in an unexpected unit throws rather than silently reading as
  // "healthy forever"; drop those rows instead of taking the panel down.
  const metaVoteExpiries = useMemo(() => Object.entries(metaState?.validatorVoteTimestamps ?? {})
    .flatMap(([validatorId, timestamp]) => {
      try {
        return [{ validatorId, ...voteExpiryStatus(timestamp) }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.daysRemaining - b.daysRemaining), [metaState]);

  const unreadableVoteCount = Object.keys(metaState?.validatorVoteTimestamps ?? {}).length - metaVoteExpiries.length;

  const voteDrift = useMemo(() => {
    if (!voteTarget || !metaState) return [];
    const total = Object.values(metaState.validatorVotes).reduce((sum, votes) => sum + BigInt(votes), 0n);
    return Object.entries(voteTarget.weights).map(([validatorId, targetPercent]) => {
      const current = BigInt(metaState.validatorVotes[validatorId] ?? '0');
      const actualPercent = total === 0n ? 0 : Number((current * 10_000n) / total) / 100;
      return { validatorId, targetPercent, actualPercent, votingPower: current };
    }).sort((a, b) => Math.abs(b.actualPercent - b.targetPercent) - Math.abs(a.actualPercent - a.targetPercent));
  }, [metaState, voteTarget]);
  const urgentVotes = metaVoteExpiries.filter((vote) => vote.state !== 'healthy');

  // Fetched once here and handed to both tabs: the positions panel needs the
  // same fees for its per-pool rows and the same history for its sparklines.
  const netApyByPoolId = usePoolsNetApy(poolIds);
  const historyByPoolId = usePoolsHistory(poolIds);
  const weightedNetApy = useMemo(() => {
    let sum = 0;
    let totalWeight = 0;
    for (const position of positions) {
      const weight = Number(position.stakedBalanceYocto);
      const apy = netApyByPoolId[position.poolId];
      if (weight > 0 && apy !== undefined) {
        sum += weight * apy;
        totalWeight += weight;
      }
    }
    return totalWeight > 0 ? sum / totalWeight : undefined;
  }, [netApyByPoolId, positions]);
  // Only the staked portion accrues; liquid and unbonding just sit there.
  const accruing = useAccruingBalance(totals.staked > 0n ? totals.staked : undefined, weightedNetApy);
  const growthNow = useMemo(() => {
    if (accruing.displayYocto === undefined || liquidYocto === undefined) return undefined;
    // accruing.displayYocto is the staked bucket, streaming.
    return liquidYocto + totals.unbonding + totals.withdrawable + accruing.displayYocto;
  }, [accruing.displayYocto, liquidYocto, totals.unbonding, totals.withdrawable]);

  // Realized yield, approximated from the history index: each pool's actual
  // paid rewards for the epochs it was indexed, scaled by your share of the
  // pool and shrunk by its fee. An approximation of truth, not the streamer's
  // forward-looking guess.
  const realizedYield = useMemo(() => {
    let total = 0n;
    let epochsConsidered = 0;
    for (const position of positions) {
      const myStaked = BigInt(position.stakedBalanceYocto);
      const samples = historyByPoolId[position.poolId];
      if (myStaked <= 0n || !samples?.length) continue;
      epochsConsidered = Math.max(epochsConsidered, samples.length);
      for (const sample of samples) {
        if (!sample.rewardYocto || !sample.stakeYocto || sample.feePercent === undefined) continue;
        const poolStaked = BigInt(sample.stakeYocto);
        if (poolStaked === 0n) continue;
        if (myStaked > poolStaked) continue; // share larger than the pool means stale samples, not wealth
        // All of this stays in BigInt yocto. It used to go through Number and
        // then multiply by 1e24 to "convert to yocto" — but the reward was
        // already yocto, so every figure was scaled by 10^24 a second time and
        // rendered as e.g. "158573288818925972948366 NEAR" for 0.1586 NEAR.
        // Number() also silently lost precision above 2^53 on the way.
        const feeBasisPoints = BigInt(Math.round(Math.min(100, Math.max(0, sample.feePercent)) * 100));
        const myGrossYocto = (BigInt(sample.rewardYocto) * myStaked) / poolStaked;
        total += (myGrossYocto * (10_000n - feeBasisPoints)) / 10_000n;
      }
    }
    return { total, epochsConsidered };
  }, [historyByPoolId, positions]);
  const readyPositions = positions.filter((position) => position.canWithdraw && BigInt(position.unstakedBalanceYocto) > 0n);
  const coolingPositions = positions.filter((position) => !position.canWithdraw && BigInt(position.unstakedBalanceYocto) > 0n);
  const openOperations = operations.filter((operation) => operation.status !== 'finalized' && operation.status !== 'failed');
  const stakedPoolCount = positions.filter((position) => BigInt(position.stakedBalanceYocto) > 0n).length;
  const inboxCount = readyPositions.length + coolingPositions.length + urgentVotes.length;

  const refreshVotes = async () => {
    setError('');
    setNotice('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (!metaVoteExpiries.length) return;
    setRefreshingVotes(true);
    let operationId: string | undefined;
    let outcomes: unknown[];
    try {
      const operation = beginOperation({
        kind: 'metapool-refresh',
        signerId: signedAccountId,
        summary: `Refresh ${metaVoteExpiries.length} Meta Pool validator vote timestamp${metaVoteExpiries.length === 1 ? '' : 's'}`,
        details: { voteCount: metaVoteExpiries.length, observedBefore: metaState },
        nextAction: 'Verify finality, then read the refreshed vote timestamps from Meta Pool.',
      });
      operationId = operation.operation.operationId;
      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: [{
          receiverId: META_POOL_VOTE_CONTRACT,
          actions: [Actions.functionCall('refresh_vote_timestamps', { voter_id: signedAccountId }, GAS_PER_META_VOTE, META_POOL_REFRESH_DEPOSIT)],
        }],
      });
    } catch (refreshError) {
      if (operationId) markOperationUnknown(operationId, refreshError);
      setError(`${refreshError instanceof Error ? refreshError.message : 'The wallet outcome is unknown.'} Check activity before retrying.`);
      setRefreshingVotes(false);
      return;
    }

    // Submitted. A failure while recording or reconciling must not present as a
    // failed refresh.
    recordSubmittedOperation(operationId, [{ receiverId: META_POOL_VOTE_CONTRACT, methodName: 'refresh_vote_timestamps' }], outcomes);
    setNotice('Vote refresh submitted. NearStake will keep it pending until NEAR confirms finality.');
    try {
      await reconcile();
    } finally {
      setRefreshingVotes(false);
    }
  };

  if (!signedAccountId) {
    return (
      <main className="control-center control-connect">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <section><span><Gauge size={38} /></span><p className="kicker">NearStake control center</p><h1>One place for<br /><em>every moving part.</em></h1><p>Connect the account you stake and vote with. Balances, target drift, exit clocks and transaction finality in one view — and the unstake, withdraw and rebalance actions right beside them.</p><button className="primary-action" type="button" onClick={() => void signIn()}><Wallet size={17} /> Connect NEAR wallet</button></section>
      </main>
    );
  }

  return (
    <main className="control-center">
      <header className="control-hero">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <div><p className="kicker">NearStake control center</p><h1>One place for<br /><em>every moving part.</em></h1><p>Live balances, target drift, action deadlines and transaction finality for <strong>{signedAccountId}</strong> — and the actions that resolve them.</p></div>
        <button className="control-sync" type="button" onClick={() => void reconcile()} disabled={reconciling || loading}><RefreshCw className={reconciling || loading ? 'spin' : ''} size={16} /> Reconcile everything</button>
      </header>

      {error && <div className="plan-error control-message" role="alert">{error}</div>}
      {notice && <div className="portfolio-notice control-message" role="status">{notice}</div>}

      <section className="control-metrics">
        <div>
          <span>Earning</span>
          {/* Zero is a number, not an absence: the three tiles beside this one
              render "0 N" for an empty account, so a lone em dash here read as
              "failed to load" rather than "nothing staked". */}
          {totals.staked > 0n
            ? <StreamingNear baseYocto={totals.staked} apyPercent={weightedNetApy} decimals={6} />
            : <strong>{displayNear(0n)}<NearSymbol /></strong>}
          <small>{stakedPoolCount} pool{stakedPoolCount === 1 ? '' : 's'}{weightedNetApy === undefined ? '' : ` · ≈${weightedNetApy.toFixed(2)}% net APY`}</small>
        </div>
        <div><span>Cooling down</span><strong>{displayNear(totals.unbonding)}<NearSymbol /></strong><small>Waiting four epochs</small></div>
        <div className={totals.withdrawable > 0n ? 'ready' : ''}><span>Ready</span><strong>{displayNear(totals.withdrawable)}<NearSymbol /></strong><small>Available to withdraw</small></div>
        {/* The sub-label used to read "1 open operation" directly under a
            headline of "0", which reads as a contradiction. An operation still
            settling is in flight, not something asking for a decision, so it is
            worded as such and only mentioned when there is one. */}
        <div className={inboxCount ? 'attention' : ''}>
          <span>Needs you</span>
          <strong>{inboxCount}</strong>
          <small>{openOperations.length
            ? `${openOperations.length} more still settling`
            : 'Pool exits and vote deadlines'}</small>
        </div>
      </section>

      <nav className="control-tabs" role="tablist" aria-label="Control center sections">
        <button id="control-tab-overview" type="button" role="tab" aria-selected={tab === 'overview'} aria-controls="control-panel-overview" onClick={() => onTabChange('overview')}>
          <Gauge size={15} /> Overview
        </button>
        <button id="control-tab-positions" type="button" role="tab" aria-selected={tab === 'positions'} aria-controls="control-panel-positions" onClick={() => onTabChange('positions')}>
          <Landmark size={15} /> Positions <span className="tab-count">{positions.length}</span>
        </button>
      </nav>

      {tab === 'positions' ? (
        <div id="control-panel-positions" role="tabpanel" aria-labelledby="control-tab-positions">
          <PositionsPanel
            positions={positions}
            loading={loading}
            warning={portfolio?.warning}
            netApyByPoolId={netApyByPoolId}
            historyByPoolId={historyByPoolId}
            shortlist={shortlist}
            shortlistTarget={shortlistTarget}
            onReload={loadOnChain}
            onBuildMix={onBuildMix}
            onBack={onBack}
          />
        </div>
      ) : (
        <div className="control-grid" id="control-panel-overview" role="tabpanel" aria-labelledby="control-tab-overview">
          <section className="control-panel growth-panel">
            <header><div><p className="kicker">Growth</p><h2>Your NEAR over time</h2></div><TrendingUp size={24} /></header>
            {growthSeries.length >= 2 ? (
              <div className="growth-chart">
                <Sparkline values={growthSeries} width={560} height={90} label={`Total NEAR across the last ${growthSeries.length} daily snapshots`} className="growth-sparkline" />
                <div className="growth-meta">
                  <span>{formatYoctoNear(BigInt(balanceSeries[0].totalYocto), 2)}<NearSymbol /> first snapshot</span>
                  <strong className={growthDeltaYocto !== undefined && growthDeltaYocto >= 0n ? 'up' : 'down'}>
                    {growthDeltaYocto !== undefined ? <>{growthDeltaYocto >= 0n ? '+' : '−'}{formatYoctoNear(growthDeltaYocto < 0n ? -growthDeltaYocto : growthDeltaYocto, 4)}<NearSymbol /></> : null}{' '}
                    {growthNow !== undefined ? <span className="growth-now" title={accruing.streaming ? `Streaming the estimated reward accrual at ${weightedNetApy?.toFixed(2)}% net APY — an estimate, re-anchored to your real balances on every refresh. Actual NEAR rewards post per epoch.` : undefined}>≈ {formatYoctoNear(growthNow, 8)}<NearSymbol /></span> : <>{formatYoctoNear(BigInt(balanceSeries.at(-1)!.totalYocto), 2)}<NearSymbol /></>}
                  </strong>
                  <span>{balanceSeries.length} daily snapshot{balanceSeries.length === 1 ? '' : 's'}</span>
                </div>
                {realizedYield.total > 0n && (
                  <p className="realized-yield">
                    <strong>≈ {formatYoctoNear(realizedYield.total, 4)}<NearSymbol /> earned</strong> across your pools over the last {realizedYield.epochsConsidered} indexed epochs — your share of their actually paid rewards, after fees.
                  </p>
                )}
              </div>
            ) : (
              <div className="control-empty"><p>NearStake takes one snapshot per day of your liquid + staked + unbonding total, taken when you open the control center. Staking moves NEAR between those buckets without changing the total, so the line tracks rewards landing — less whatever gas your transactions burn. The chart appears on your next visit.</p></div>
            )}
            {portfolio && !portfolio.totalsComplete && (
              <p className="growth-skipped">Today’s snapshot was skipped: some pool balances could not be read, so the total would understate what you hold.</p>
            )}
          </section>

          <section className="control-panel drift-panel">
            <header>
              <div>
                <p className="kicker">Target vs actual</p>
                <h2>Portfolio drift</h2>
                <p className="drift-spread">Spread: {targetImpact ? targetImpact.effectiveValidatorCount.toFixed(1) : '—'} target · {actualImpact.effectiveValidatorCount ? actualImpact.effectiveValidatorCount.toFixed(1) : '—'} actual effective validators · {actualImpact.largestExposurePercent.toFixed(1)}% largest exposure</p>
              </div>
              <Target size={24} />
            </header>
            {!target ? (
              <div className="control-empty"><p>No direct-stake target saved yet. Build any one-to-ten validator mix to establish one.</p><button type="button" onClick={onBuildMix} disabled={!shortlist.length}>Build a target <ArrowRight size={15} /></button></div>
            ) : !positions.length ? (
              <div className="control-empty"><p>Your {target.savedAt.slice(0, 10)} target is saved, but no active positions were found in the discovered pools.</p></div>
            ) : (
              <div className="drift-list">
                {drift.slice(0, 8).map((row) => (
                  <div key={row.poolId} className={`drift-row ${row.direction}`}>
                    <div><strong>{row.poolId}</strong><small>{row.actualPercent.toFixed(2)}% actual · {row.targetPercent}% target</small></div>
                    <span>{row.direction === 'on-target' ? 'On target' : `${row.driftPercent > 0 ? '+' : ''}${row.driftPercent.toFixed(2)} pp`}</span>
                    <em>{row.direction === 'on-target' ? 'Balanced' : <>{displayNear(BigInt(row.differenceYocto))}<NearSymbol /> to {row.direction === 'over' ? 'unbond' : 'add'}</>}</em>
                  </div>
                ))}
                <div className="staged-warning"><Clock3 size={16} /><p>Rebalance is staged: unstake excess, wait four epochs, withdraw, then add to underweight pools. NearStake never presents that as one atomic trade.</p></div>
                <button className="panel-action" type="button" onClick={() => onTabChange('positions')}>Manage rebalance stages <ArrowRight size={15} /></button>
              </div>
            )}
          </section>

          <section className="control-panel inbox-panel">
            <header><div><p className="kicker">Action inbox</p><h2>What needs you</h2></div><span className={inboxCount ? 'inbox-count' : 'inbox-count clear'}>{inboxCount}</span></header>
            <div className="inbox-list">
              {readyPositions.length > 0 && <button type="button" onClick={() => onTabChange('positions')}><span className="inbox-icon ready"><CheckCircle2 size={18} /></span><div><strong>Withdraw ready stake</strong><small>{readyPositions.length} pool{readyPositions.length === 1 ? '' : 's'} · {displayNear(totals.withdrawable)}<NearSymbol /></small></div><ArrowRight size={15} /></button>}
              {coolingPositions.length > 0 && <button type="button" onClick={() => onTabChange('positions')}><span className="inbox-icon cooling"><Clock3 size={18} /></span><div><strong>Unbonding in progress</strong><small>{coolingPositions.length} pool{coolingPositions.length === 1 ? '' : 's'} · check after four epochs</small></div><ArrowRight size={15} /></button>}
              {urgentVotes.length > 0 && <button type="button" onClick={() => void refreshVotes()} disabled={refreshingVotes}><span className="inbox-icon vote"><Vote size={18} /></span><div><strong>{urgentVotes.some((vote) => vote.state === 'expired') ? 'Meta Pool votes expired' : 'Meta Pool refresh due'}</strong><small>{urgentVotes[0].state === 'expired' ? 'Refresh to restore validator direction' : `${urgentVotes[0].daysRemaining} days until earliest expiry`} · costs 0.01<NearSymbol /></small></div>{refreshingVotes ? <LoaderCircle className="spin" size={15} /> : <RotateCw size={15} />}</button>}
              {!inboxCount && <div className="inbox-clear"><CheckCircle2 size={24} /><strong>Nothing urgent.</strong><p>Pool exits and Meta Pool vote deadlines will appear here.</p></div>}
            </div>
            {metaVoteExpiries.length > 0 && urgentVotes.length === 0 && <div className="vote-health"><Vote size={15} /><span>{metaVoteExpiries.length} validator vote{metaVoteExpiries.length === 1 ? '' : 's'} healthy · earliest expiry in {metaVoteExpiries[0].daysRemaining} days</span><button type="button" onClick={() => void refreshVotes()} disabled={refreshingVotes}>Refresh now</button></div>}
            {unreadableVoteCount > 0 && <div className="vote-health vote-health-warning"><AlertTriangle size={15} /><span>{unreadableVoteCount} vote position{unreadableVoteCount === 1 ? '' : 's'} reported a timestamp NearStake could not read, so no expiry is shown for {unreadableVoteCount === 1 ? 'it' : 'them'}.</span></div>}
          </section>

          {voteTarget && voteDrift.length > 0 && (
            <section className="control-panel vote-drift-panel">
              <header><div><p className="kicker">Meta Pool votes</p><h2>Vote target vs actual</h2></div><Vote size={24} /></header>
              <div className="drift-list">
                {voteDrift.slice(0, 8).map((row) => {
                  const rowDrift = row.actualPercent - row.targetPercent;
                  const direction = Math.abs(rowDrift) < 0.5 ? 'on-target' : rowDrift > 0 ? 'over' : 'under';
                  return (
                    <div key={row.validatorId} className={`drift-row ${direction}`}>
                      <div><strong>{row.validatorId}</strong><small>{row.actualPercent.toFixed(2)}% actual · {row.targetPercent}% target</small></div>
                      <span>{direction === 'on-target' ? 'On target' : `${rowDrift > 0 ? '+' : ''}${rowDrift.toFixed(2)} pp`}</span>
                      <em>{formatVotingPower(row.votingPower, 2)} VP</em>
                    </div>
                  );
                })}
                <div className="staged-warning"><Vote size={16} /><p>Meta Pool decides validator eligibility and applies vote-directed delegation gradually, so actual voting power can trail a target that was submitted successfully.</p></div>
                <button className="panel-action" type="button" onClick={onBuildMix} disabled={!shortlist.length}>Adjust the vote mix <ArrowRight size={15} /></button>
              </div>
            </section>
          )}

          <section className="control-panel activity-panel">
            <header><div><p className="kicker">Activity + finality</p><h2>Wallet operations</h2></div><Activity size={24} /></header>
            {!operations.length ? <div className="control-empty"><p>No NearStake wallet operations have been recorded for this account in this browser.</p></div> : (
              <div className="operation-list">
                {operations.slice(0, 10).map((operation) => (
                  <article key={operation.operationId} className={`operation-row status-${operation.status}`}>
                    <span className="operation-status">{operationIcon(operation.status)}</span>
                    <div><strong>{operation.summary}</strong><small>{new Date(operation.createdAt).toLocaleString()} · {operation.receipts.length || 'no'} receipt{operation.receipts.length === 1 ? '' : 's'}</small>{operation.nextAction && operation.status !== 'finalized' && <p>{operation.nextAction}</p>}</div>
                    <em>{statusLabels[operation.status]}</em>
                    <div className="operation-links">
                      {operation.receipts.flatMap((receipt) => receipt.hash ? [<a key={receipt.hash} href={`https://nearblocks.io/txns/${receipt.hash}`} target="_blank" rel="noreferrer" aria-label={`Open ${receipt.methodName} transaction`}><ExternalLink size={13} /></a>] : [])}
                      {(operation.status === 'unknown' || operation.status === 'failed') && (
                        <button className="operation-dismiss" type="button" onClick={() => dismiss(operation.operationId)} aria-label={`Dismiss: ${operation.summary}`} title="Remove from this ledger">
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                <button className="panel-action" type="button" onClick={() => void reconcile()} disabled={reconciling}><RefreshCw className={reconciling ? 'spin' : ''} size={14} /> Check NEAR finality</button>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
