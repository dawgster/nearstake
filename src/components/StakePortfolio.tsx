import { useCallback, useEffect, useMemo, useState } from 'react';
import { Actions, useNearWallet } from 'near-connect-hooks';
import { ArrowLeft, ArrowRight, CircleAlert, Clock, Download, LoaderCircle, RefreshCw, ShieldCheck, Shuffle, Wallet } from 'lucide-react';
import { GAS_PER_STAKE_MANAGEMENT } from '@/config';
import { formatYoctoNear } from '@/lib/allocation';
import { beginOperation, markOperationUnknown, recordSubmittedOperation } from '@/lib/operations';
import { usePoolsNetApy } from '@/hooks/usePoolsNetApy';
import { usePoolsHistory } from '@/hooks/usePoolsHistory';
import { measureCurrentEpochsPerYear, MIN_PERFORMANCE_PERCENT } from '@/lib/validators';
import { netApyPercent, rewardApyPercent as annualizeRewardApy } from '@/lib/netApy';
import { Sparkline } from '@/components/Sparkline';
import { StreamingNear } from '@/components/StreamingNear';
import { watchPools, pushConfigured } from '@/lib/push';
import { Bell } from 'lucide-react';
import {
  buildUnstakePlan,
  fetchStakingPortfolio,
  portfolioTotals,
  readStakingPoolAccount,
  type StakingPortfolio,
  type StakingPosition,
  type UnstakePlan,
} from '@/lib/stakingPortfolio';
import type { ValidatorProfile } from '@/types';

interface StakePortfolioProps {
  shortlist: ValidatorProfile[];
  shortlistTarget: number;
  onBack: () => void;
  onBuildMix: () => void;
}

type Manager = { poolId: string; intent: 'unstake' | 'rebalance' };

function displayNear(value: bigint, decimals = 4) {
  if (value === 0n) return '0';
  const formatted = formatYoctoNear(value, decimals);
  return formatted === '0' ? `<0.${'0'.repeat(Math.max(0, decimals - 1))}1` : formatted;
}

export function StakePortfolio({ shortlist, shortlistTarget, onBack, onBuildMix }: StakePortfolioProps) {
  const { signedAccountId, signIn, signAndSendTransactions } = useNearWallet();
  const [portfolio, setPortfolio] = useState<StakingPortfolio>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manager, setManager] = useState<Manager>();
  const [amountNear, setAmountNear] = useState('');
  const [pendingKey, setPendingKey] = useState('');
  const extraPoolIds = useMemo(() => shortlist.map((validator) => validator.accountId), [shortlist]);

  const loadPortfolio = useCallback(async () => {
    if (!signedAccountId) {
      setPortfolio(undefined);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setPortfolio(await fetchStakingPortfolio(signedAccountId, extraPoolIds));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not read your staking positions.');
    } finally {
      setLoading(false);
    }
  }, [extraPoolIds, signedAccountId]);

  useEffect(() => { void loadPortfolio(); }, [loadPortfolio]);

  const totals = useMemo(() => portfolioTotals(portfolio?.positions ?? []), [portfolio]);
  const netApyByPoolId = usePoolsNetApy((portfolio?.positions ?? []).map((position) => position.poolId));
  const historyByPoolId = usePoolsHistory((portfolio?.positions ?? []).map((position) => position.poolId));
  const [epochsPerYear, setEpochsPerYear] = useState<number>();
  useEffect(() => { void measureCurrentEpochsPerYear().then(setEpochsPerYear).catch(() => undefined); }, []);

  // Per-pool estimated net APY series from the history index, for sparklines.
  const apySeriesByPoolId = useMemo(() => {
    const series: Record<string, Array<number | undefined>> = {};
    for (const [poolId, samples] of Object.entries(historyByPoolId)) {
      series[poolId] = samples.map((sample) => netApyPercent({
        feePercent: sample.feePercent,
        performancePercent: sample.performancePercent,
        rewardApyPercent: annualizeRewardApy(sample.rewardYocto, sample.stakeYocto, epochsPerYear),
      }));
    }
    return series;
  }, [historyByPoolId, epochsPerYear]);

  // Staked-weighted net APY across the whole portfolio.
  const weightedNetApy = useMemo(() => {
    let sum = 0;
    let totalWeight = 0;
    for (const position of portfolio?.positions ?? []) {
      const weight = Number(position.stakedBalanceYocto);
      const apy = netApyByPoolId[position.poolId];
      if (weight > 0 && apy !== undefined) {
        sum += weight * apy;
        totalWeight += weight;
      }
    }
    return totalWeight > 0 ? sum / totalWeight : undefined;
  }, [portfolio, netApyByPoolId]);
  const mixReady = shortlist.length > 0;
  const readyPositions = useMemo(() => (portfolio?.positions ?? []).filter(
    (position) => position.canWithdraw && BigInt(position.unstakedBalanceYocto) > 0n,
  ), [portfolio]);

  const openManager = (position: StakingPosition, intent: Manager['intent']) => {
    setManager({ poolId: position.poolId, intent });
    setAmountNear(formatYoctoNear(BigInt(position.stakedBalanceYocto), 8));
    setError('');
    setNotice('');
  };

  const submitUnstake = async (position: StakingPosition, unstakeAll: boolean) => {
    setError('');
    setNotice('');
    if (!signedAccountId) {
      await signIn();
      return;
    }

    const intent = manager?.intent ?? 'unstake';
    setPendingKey(`${position.poolId}:unstake`);
    let operationId: string | undefined;
    let locallyRecorded = true;
    let methodName: UnstakePlan['methodName'];
    let outcomes: unknown[];
    try {
      const fresh = await readStakingPoolAccount(position.poolId, signedAccountId);
      if (BigInt(fresh.unstakedBalanceYocto) > 0n) {
        throw new Error(fresh.canWithdraw
          ? 'Withdraw the ready balance from this pool before starting another unstake.'
          : 'This pool already has an unbonding balance. Wait and withdraw it before starting another unstake, so its timer is not extended.');
      }
      const plan = buildUnstakePlan(fresh, amountNear, unstakeAll);
      methodName = plan.methodName;
      const operation = beginOperation({
        kind: intent === 'rebalance' ? 'rebalance-unstake' : 'unstake',
        signerId: signedAccountId,
        summary: `${intent === 'rebalance' ? 'Rebalance' : 'Unstake'} ${displayNear(BigInt(plan.amountYocto), 6)} NEAR from ${position.poolId}`,
        details: { poolId: position.poolId, observedBefore: fresh, requestedAmountYocto: plan.amountYocto },
        nextAction: 'Wait four epochs, then withdraw from the same pool.',
      });
      operationId = operation.operation.operationId;
      locallyRecorded = operation.persisted;
      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: [{
          receiverId: position.poolId,
          actions: [Actions.functionCall(plan.methodName, plan.args, GAS_PER_STAKE_MANAGEMENT, '0')],
        }],
      });
    } catch (actionError) {
      if (operationId) markOperationUnknown(operationId, actionError);
      setError(`${actionError instanceof Error ? actionError.message : 'The wallet did not complete the unstake request.'} The pool will be checked again before any retry.`);
      void loadPortfolio();
      setPendingKey('');
      return;
    }

    // Submitted. Refreshing the portfolio below must not be able to report this
    // as a failed unstake.
    recordSubmittedOperation(operationId, [{ receiverId: position.poolId, methodName }], outcomes);
    setManager(undefined);
    const successNotice = intent === 'rebalance'
      ? 'Rebalance started. This stake is entering the four-epoch unbonding stage; withdraw it when ready, then open your shortlist mix.'
      : 'Unstake submitted. The balance must finish its four-epoch unbonding stage before withdrawal.';
    setNotice(`${successNotice}${locallyRecorded ? '' : ' This browser could not save a local receipt; refresh to verify the on-chain state.'}`);
    await loadPortfolio();
    setPendingKey('');
  };

  const withdraw = async (requestedPositions: StakingPosition[]) => {
    setError('');
    setNotice('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    setPendingKey('withdraw');
    let operationId: string | undefined;
    let locallyRecorded = true;
    let withdrawnFrom: StakingPosition[];
    let outcomes: unknown[];
    try {
      const freshResults = await Promise.all(requestedPositions.map((position) => readStakingPoolAccount(position.poolId, signedAccountId)));
      const eligible = freshResults.filter((position) => position.canWithdraw && BigInt(position.unstakedBalanceYocto) > 0n);
      if (eligible.length === 0) throw new Error('No requested pool currently has a withdrawable balance.');
      withdrawnFrom = eligible;

      const operation = beginOperation({
        kind: 'withdraw',
        signerId: signedAccountId,
        summary: `Withdraw ready stake from ${eligible.length} pool${eligible.length === 1 ? '' : 's'}`,
        details: { positions: eligible },
      });
      operationId = operation.operation.operationId;
      locallyRecorded = operation.persisted;

      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: eligible.map((position) => ({
          receiverId: position.poolId,
          actions: [Actions.functionCall('withdraw_all', {}, GAS_PER_STAKE_MANAGEMENT, '0')],
        })),
      });
    } catch (actionError) {
      if (operationId) markOperationUnknown(operationId, actionError);
      setError(`${actionError instanceof Error ? actionError.message : 'The wallet did not complete the withdrawal request.'} Current pool balances will be checked before any retry.`);
      void loadPortfolio();
      setPendingKey('');
      return;
    }

    recordSubmittedOperation(operationId, withdrawnFrom.map((position) => ({ receiverId: position.poolId, methodName: 'withdraw_all' })), outcomes);
    setNotice(`Withdrawal submitted from ${withdrawnFrom.length} pool${withdrawnFrom.length === 1 ? '' : 's'}. The returned NEAR will appear in your wallet after the transactions finalize.${locallyRecorded ? '' : ' This browser could not save a local receipt; refresh to verify the on-chain state.'}`);
    await loadPortfolio();
    setPendingKey('');
  };

  const [watchState, setWatchState] = useState<'idle' | 'watching' | 'watched'>('idle');
  const [watchError, setWatchError] = useState('');

  const watch = async () => {
    setWatchError('');
    setWatchState('watching');
    try {
      await watchPools(portfolio?.positions.map((position) => position.poolId) ?? []);
      setWatchState('watched');
    } catch (watchFailure) {
      setWatchError(watchFailure instanceof Error ? watchFailure.message : 'Watching could not be set up.');
      setWatchState('idle');
    }
  };

  // Nothing on this page can say anything without an account, so the whole
  // page becomes the ask — the same shape the control room uses.
  if (!signedAccountId) {
    return (
      <main id="main-content" className="portfolio-page connect-screen">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <section>
          <span><Wallet size={34} /></span><p className="kicker">Your staking portfolio</p><h1>Let’s find<br /><em>your stake.</em></h1>
          <p>Connect the NEAR account that delegated to staking pools. NearStake only reads public contract balances until you choose an action.</p>
          <button className="primary-action" type="button" onClick={() => void signIn()}><Wallet size={17} /> Connect NEAR wallet</button>
        </section>
      </main>
    );
  }

  return (
    <main id="main-content" className="portfolio-page">
      <section className="portfolio-hero">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <div><p className="kicker">Your staking portfolio</p><h1>Your stake,<br /><em>in the open.</em></h1><p>See every pool relationship, manage the exit clock, and route withdrawn NEAR into a more diversified shortlist.</p></div>
        <button className="portfolio-refresh" type="button" onClick={() => void loadPortfolio()} disabled={loading}><RefreshCw className={loading ? 'spin' : ''} size={16} /> Refresh on-chain</button>
      </section>

      {loading && !portfolio ? (
        <section className="portfolio-connect-card"><LoaderCircle className="spin" size={34} /><p className="kicker">Scanning pool relationships</p><h2>Following the trail…</h2><p>Discovering pools, then verifying every balance directly on-chain.</p></section>
      ) : (
        <div className="portfolio-layout">
          <section className="portfolio-main">
            <div className="portfolio-summary">
              <div><span>Earning</span><StreamingNear baseYocto={totals.staked} apyPercent={weightedNetApy} decimals={6} /><small>{weightedNetApy === undefined ? 'Currently staked' : `Currently staked · streaming ≈${weightedNetApy.toFixed(2)}% APY`}</small></div>
              <div><span>Cooling down</span><strong>{displayNear(totals.unbonding)} Ⓝ</strong><small>Waiting four epochs</small></div>
              <div className={totals.withdrawable > 0n ? 'ready' : ''}><span>Ready</span><strong>{displayNear(totals.withdrawable)} Ⓝ</strong><small>Available to withdraw</small></div>
              <div><span>Est. net APY</span><strong>{weightedNetApy === undefined ? '—' : `${weightedNetApy.toFixed(2)}%`}</strong><small>Staked-weighted estimate</small></div>
            </div>

            {weightedNetApy !== undefined && totals.staked > 0n && (
              /* Visible rather than tooltip-only: on touch there is no hover,
                 and "this number is an estimate" is not optional detail. */
              <p className="estimate-note">Earning streams an <strong>estimate</strong> at {weightedNetApy.toFixed(2)}% net APY and is re-anchored to your real balances on every refresh. Actual NEAR rewards post once per epoch.</p>
            )}
            <div className="portfolio-source"><ShieldCheck size={16} /><p>Pool relationships via <a href="https://fastnear.com" target="_blank" rel="noreferrer">FastNEAR</a>; balances and availability verified directly against each staking-pool contract.</p></div>
            {portfolio?.warning && <div className="portfolio-warning"><CircleAlert size={16} /><p>{portfolio.warning}</p></div>}
            {error && <div className="plan-error" role="alert">{error}</div>}
            {notice && <div className="portfolio-notice" role="status">{notice}</div>}

            <div className="positions-heading">
              <div><p className="kicker">Live positions</p><h2>{portfolio?.positions.length ?? 0} staking pool{portfolio?.positions.length === 1 ? '' : 's'}</h2></div>
              {readyPositions.length > 1 && <button type="button" onClick={() => void withdraw(readyPositions)} disabled={pendingKey === 'withdraw'}><Download size={15} /> Withdraw all ready</button>}
            </div>

            {!portfolio?.positions.length ? (
              <div className="no-positions"><span>0 Ⓝ</span><h3>No active pool balances found.</h3><p>This account has no staked, unbonding, or withdrawable balances in the discovered staking pools.</p><button className="primary-action" type="button" onClick={onBack}>Discover validators <ArrowRight size={16} /></button></div>
            ) : (
              <div className="position-list">
                {portfolio.positions.map((position, index) => {
                  const staked = BigInt(position.stakedBalanceYocto);
                  const unstaked = BigInt(position.unstakedBalanceYocto);
                  const isManaged = manager?.poolId === position.poolId;
                  const isPending = pendingKey === `${position.poolId}:unstake`;
                  return (
                    <article className="position-card" key={position.poolId}>
                      <header><span>{(index + 1).toString().padStart(2, '0')}</span><div><h3>{position.poolId}</h3><p>Standard NEAR staking pool</p></div><div className="position-statuses">{staked > 0n && <em className="earning">Earning</em>}{unstaked > 0n && <em className={position.canWithdraw ? 'ready' : 'cooling'}>{position.canWithdraw ? 'Ready' : 'Cooling down'}</em>}</div></header>
                      <div className="position-balances">
                        <div><span>Staked</span><strong>{displayNear(staked, 6)} Ⓝ</strong></div>
                        <div><span>Unstaked</span><strong>{displayNear(unstaked, 6)} Ⓝ</strong></div>
                        <div><span>Withdrawal</span><strong>{unstaked === 0n ? '—' : position.canWithdraw ? 'Available now' : 'After 4 epochs'}</strong></div>
                        <div><span>Est. net APY</span><strong>{netApyByPoolId[position.poolId] === undefined ? '—' : `${netApyByPoolId[position.poolId].toFixed(2)}%`}</strong>
                          {(apySeriesByPoolId[position.poolId]?.filter((value) => value !== undefined).length ?? 0) > 1 && (
                            <Sparkline values={apySeriesByPoolId[position.poolId]} width={110} height={26} label={`${position.poolId} estimated net APY trend`} className="position-sparkline" />
                          )}
                        </div>
                      </div>

                      {isManaged ? (
                        <div className="unstake-editor">
                          <div><p className="kicker">{manager.intent === 'rebalance' ? 'Stage 1 of rebalance' : 'Unstake amount'}</p><strong>{manager.intent === 'rebalance' ? 'Choose how much to free up' : 'Start the exit clock'}</strong></div>
                          <label><input inputMode="decimal" value={amountNear} onChange={(event) => setAmountNear(event.target.value)} /><span>NEAR</span></label>
                          <p>{manager.intent === 'rebalance' ? 'After four epochs, withdraw this balance and send it into your saved shortlist mix.' : 'The selected amount stops earning rewards once the unstake is processed.'}</p>
                          <div><button type="button" onClick={() => setManager(undefined)}>Cancel</button><button type="button" onClick={() => void submitUnstake(position, false)} disabled={isPending}>{isPending ? <LoaderCircle className="spin" size={14} /> : null} Unstake amount</button><button className="all" type="button" onClick={() => void submitUnstake(position, true)} disabled={isPending}>Unstake all</button></div>
                        </div>
                      ) : (
                        <div className="position-actions">
                          {unstaked > 0n ? (
                            position.canWithdraw
                              ? <button className="withdraw-action" type="button" onClick={() => void withdraw([position])} disabled={pendingKey === 'withdraw'}><Download size={15} /> Withdraw ready balance</button>
                              : <span className="cooldown-note"><Clock size={15} /> Unbonding in progress—check back after four epochs.</span>
                          ) : staked > 0n ? (
                            <><button type="button" onClick={() => openManager(position, 'unstake')}>Unstake</button><button className="rebalance-action" type="button" onClick={() => openManager(position, 'rebalance')}><Shuffle size={15} /> Rebalance elsewhere</button></>
                          ) : null}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="rebalance-rail">
            <p className="kicker">The rebalance route</p><h2>A move,<br />not a teleport.</h2>
            <ol><li><span>1</span><p><strong>Unstake</strong>Choose the amount to move out of a pool.</p></li><li><span>2</span><p><strong>Wait four epochs</strong>The protocol unbonds before funds can move.</p></li><li><span>3</span><p><strong>Withdraw + remix</strong>Return NEAR to your wallet, then stake into your shortlist.</p></li></ol>
            <div className="rail-shortlist"><span>Saved shortlist</span><strong>{shortlist.length.toString().padStart(2, '0')}</strong></div>
            {shortlist.length ? <div className="rail-matches">{shortlist.slice(0, 4).map((validator, index) => <span className={`accent-${validator.accent}`} key={validator.accountId}>{index + 1}</span>)}<p>{shortlist.length} validator match{shortlist.length === 1 ? '' : 'es'} waiting.</p></div> : <p className="rail-empty">Swipe right on a few validators to create the destination mix.</p>}
            <button className="primary-action" type="button" onClick={mixReady ? onBuildMix : onBack}>{mixReady ? <>Open {shortlist.length}-validator mix <ArrowRight size={16} /></> : <>Start swiping · {shortlist.length}/{shortlistTarget} <ArrowRight size={16} /></>}</button>
            {pushConfigured() && (portfolio?.positions.length ?? 0) > 0 && (
              <div className="watch-block">
                {watchState === 'watched' ? (
                  <p className="watch-done"><Bell size={14} /> Watching {portfolio?.positions.length} pools — you’ll hear when one of them changes.</p>
                ) : (
                  <>
                    <button type="button" onClick={() => void watch()} disabled={watchState === 'watching'}>
                      <Bell size={14} /> {watchState === 'watching' ? 'Setting up…' : 'Watch these pools'}
                    </button>
                    <p className="watch-note">Get notified once per epoch if one of your pools changes its fee, leaves the active validator set, is slashed, drops below {MIN_PERFORMANCE_PERCENT}% performance, or grows into the coalition holding a third of all stake.</p>
                    {watchError && <p className="watch-error" role="alert">{watchError}</p>}
                  </>
                )}
              </div>
            )}
            <p className="rail-fine-print">Rebalancing is deliberately staged. NearStake never assumes an unstake or withdrawal succeeded; it refreshes the pool before the next action.</p>
          </aside>
        </div>
      )}
    </main>
  );
}
