import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Actions, useNearWallet } from 'near-connect-hooks';
import { ArrowLeft, BadgeCheck, CircleAlert, Copy, ExternalLink, Landmark, LoaderCircle, Plus, RotateCcw, Share2, ShieldCheck, Vote, Wallet } from 'lucide-react';
import {
  GAS_PER_META_VOTE,
  GAS_PER_STAKE,
  GAS_RESERVE_YOCTO,
  MAX_USEFUL_FEE_PERCENT,
  META_POOL_VALIDATOR_APP,
  META_POOL_VOTE_CONTRACT,
} from '@/config';
import { addAllocationWeight, buildAllocations, evenWeights, formatYoctoNear, parseNearToYocto, rebalanceWeights } from '@/lib/allocation';
import { formatNetApy, netApyPercent } from '@/lib/netApy';
import { computeMixQuests } from '@/lib/quests';
import { createMix, mixSharingConfigured } from '@/lib/mixShare';
import {
  buildMetaPoolVotePlan,
  fetchMetaPoolVotingState,
  formatVotingPower,
  parseVotingPower,
  type MetaPoolVoteAction,
  type MetaPoolVotingState,
} from '@/lib/metapool';
import { NearSymbol } from '@/components/NearSymbol';
import { beginOperation, markOperationUnknown, recordSubmittedOperation, transactionHash } from '@/lib/operations';
import { compareDistributionConcentration, diversificationImpact, savePortfolioTarget } from '@/lib/portfolioTargets';
import { verifyPoolCompatibility, getPoolMetadata } from '@/lib/validators';
import type { ValidatorProfile } from '@/types';

interface AllocationBuilderProps {
  validators: ValidatorProfile[];
  creatorValidator?: ValidatorProfile;
  maxValidators: number;
  onAddValidator: (accountId: string) => void;
  onRemoveValidator: (accountId: string) => void;
  onBack: () => void;
  onStartOver: () => void;
}

type DistributionMode = 'direct' | 'metapool';
type Receipt = { validatorId: string; hash?: string; methodName?: string };
const RANGE_ADJUSTMENT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);

function voteArguments(action: MetaPoolVoteAction) {
  const common = {
    contract_address: META_POOL_VALIDATOR_APP,
    votable_object_id: action.validatorId,
  };
  return action.methodName === 'unvote'
    ? common
    : { ...common, voting_power: action.targetVotingPower };
}

export function AllocationBuilder({ validators, creatorValidator, maxValidators, onAddValidator, onRemoveValidator, onBack, onStartOver }: AllocationBuilderProps) {
  const { signedAccountId, signIn, getBalance, signAndSendTransactions } = useNearWallet();
  const [mode, setMode] = useState<DistributionMode>('direct');
  const [totalNear, setTotalNear] = useState('100');
  // 100 is a placeholder for "some round number", not a claim about this
  // account. Left alone it invited an account holding 0.09 NEAR to stare at a
  // disabled button under a prefilled 100. Once the real balance lands, an
  // untouched default is clamped to what is actually spendable.
  const amountTouched = useRef(false);
  const [totalVotingPower, setTotalVotingPower] = useState('');
  const [weights, setWeights] = useState(() => evenWeights(validators.map((validator) => validator.accountId)));
  const [availableBalance, setAvailableBalance] = useState<bigint>();
  const [metaState, setMetaState] = useState<MetaPoolVotingState>();
  const [metaStateLoading, setMetaStateLoading] = useState(false);
  const [metaStateError, setMetaStateError] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [creatorSuggestionStatus, setCreatorSuggestionStatus] = useState<'idle' | 'checking' | 'error'>('idle');
  const [shareState, setShareState] = useState<'idle' | 'sharing' | 'shared'>('idle');
  const [shareUrl, setShareUrl] = useState('');
  const [shareError, setShareError] = useState('');
  const weightAdjustmentRef = useRef<{ validatorId: string; baseline: Record<string, number> } | null>(null);

  // The deck prefetches fees lazily for the visible card, so a fast-swiped
  // shortlist arrives with fee-less validators and dash-for-APY rows. The
  // builder fetches what is missing itself (shared cache, so it is instant
  // for anything the deck already priced).
  const [feeOverrides, setFeeOverrides] = useState<Record<string, number>>({});
  useEffect(() => {
    validators.filter((validator) => validator.feePercent === undefined).forEach((validator) => {
      void getPoolMetadata(validator.accountId)
        .then((metadata) => setFeeOverrides((current) => ({ ...current, [validator.accountId]: metadata.feePercent })))
        .catch(() => undefined);
    });
  }, [validators]);
  const feeFor = useCallback((validator: ValidatorProfile) => validator.feePercent ?? feeOverrides[validator.accountId], [feeOverrides]);

  // A pool that keeps 100% of the rewards pays its delegator nothing. The deck
  // drops these before dealing them, but one can still reach the builder
  // through a session saved before that rule existed, a shared mix, or a direct
  // link — so the path that actually moves money refuses them too, rather than
  // letting "0.00% APY" sit quietly in a row and get signed.
  const worthlessPools = useMemo(
    () => validators.filter((validator) => (weights[validator.accountId] ?? 0) > 0
      && (feeFor(validator) ?? 0) >= MAX_USEFUL_FEE_PERCENT),
    [feeFor, validators, weights],
  );

  useEffect(() => {
    if (!signedAccountId) {
      setAvailableBalance(undefined);
      return;
    }
    void getBalance(signedAccountId).then((balance) => {
      setAvailableBalance(balance);
      if (amountTouched.current) return;
      // An account that cannot even cover the gas reserve has nothing to clamp
      // to. Setting the field to 0 produced "Review & stake 0" under an error
      // reading "That amount plus the gas reserve exceeds your available
      // balance" — true of zero, and nonsense to read. Leave the placeholder
      // alone and let the balance line say what is wrong.
      if (balance <= GAS_RESERVE_YOCTO) return;
      const spendable = balance - GAS_RESERVE_YOCTO;
      setTotalNear((current) => {
        try {
          if (parseNearToYocto(current) <= spendable) return current;
        } catch {
          return current;
        }
        return formatYoctoNear(spendable, 4);
      });
    }).catch(() => setAvailableBalance(undefined));
  }, [getBalance, signedAccountId]);

  // Read through a ref rather than a dependency: adding the creator pool changes
  // the `validators` prop identity, and re-running this effect would overwrite
  // whatever voting power the user had already typed.
  const selectedIdsRef = useRef<string[]>([]);
  selectedIdsRef.current = Object.keys(weights);

  useEffect(() => {
    if (mode !== 'metapool' || !signedAccountId) {
      setMetaState(undefined);
      setMetaStateError('');
      setTotalVotingPower('');
      return;
    }

    let cancelled = false;
    setMetaStateLoading(true);
    setMetaStateError('');
    void fetchMetaPoolVotingState(signedAccountId)
      .then((nextState) => {
        if (cancelled) return;
        setMetaState(nextState);
        const selectedExisting = selectedIdsRef.current.reduce(
          (sum, accountId) => sum + BigInt(nextState.validatorVotes[accountId] ?? '0'),
          0n,
        );
        setTotalVotingPower(formatVotingPower(BigInt(nextState.availableVotingPower) + selectedExisting, 4));
      })
      .catch((stateError) => {
        if (!cancelled) setMetaStateError(stateError instanceof Error ? stateError.message : 'Could not read Meta Pool voting power.');
      })
      .finally(() => {
        if (!cancelled) setMetaStateLoading(false);
      });
    return () => { cancelled = true; };
  }, [mode, signedAccountId]);

  const directPlan = useMemo(() => {
    try {
      return { allocations: buildAllocations(totalNear, weights), error: '' };
    } catch (planError) {
      return { allocations: [], error: planError instanceof Error ? planError.message : 'Invalid allocation.' };
    }
  }, [totalNear, weights]);

  const metaPlan = useMemo(() => {
    if (!metaState || !totalVotingPower) return { targets: [], actions: [], redistributableVotingPower: '0', error: '' };
    try {
      return {
        ...buildMetaPoolVotePlan(totalVotingPower, weights, metaState.validatorVotes, metaState.availableVotingPower),
        error: '',
      };
    } catch (planError) {
      return {
        targets: [],
        actions: [],
        redistributableVotingPower: '0',
        error: planError instanceof Error ? planError.message : 'Invalid Meta Pool vote allocation.',
      };
    }
  }, [metaState, totalVotingPower, weights]);

  const tooMuch = useMemo(() => {
    try {
      return availableBalance !== undefined && parseNearToYocto(totalNear) + GAS_RESERVE_YOCTO > availableBalance;
    } catch {
      return false;
    }
  }, [availableBalance, totalNear]);

  const selectedCurrentVotingPower = useMemo(() => Object.keys(weights).reduce(
    (sum, validatorId) => sum + BigInt(metaState?.validatorVotes[validatorId] ?? '0'),
    0n,
  ), [metaState, weights]);

  // Weighted by allocation weight, so the review panel shows what this mix
  // would actually earn rather than a flat average across names.
  const weightedNetApy = useMemo(() => {
    let sum = 0;
    let totalWeight = 0;
    for (const validator of validators) {
      const weight = weights[validator.accountId] ?? 0;
      const apy = netApyPercent({
        feePercent: feeFor(validator),
        performancePercent: validator.uptime,
        grossApyPercent: validator.grossApyPercent,
      });
      if (weight > 0 && apy !== undefined) {
        sum += weight * apy;
        totalWeight += weight;
      }
    }
    return totalWeight > 0 ? sum / totalWeight : undefined;
  }, [feeFor, validators, weights]);
  const impact = useMemo(() => diversificationImpact(weights), [weights]);
  const distributionComparison = useMemo(() => compareDistributionConcentration(
    weights,
    Object.fromEntries(validators.map((validator) => [validator.accountId, validator.stakeSharePercent])),
  ), [validators, weights]);

  const comparisonLabel = useMemo(() => {
    if (!distributionComparison) return '';
    const change = distributionComparison.concentrationReductionPercent;
    if (Math.abs(change) < 0.5) return 'About the same concentration';
    return `${Math.round(Math.abs(change))}% ${change > 0 ? 'less' : 'more'} concentrated`;
  }, [distributionComparison]);

  // The headline number: how many times more decentralized your mix is than
  // spreading the same stake across the network in proportion to existing stake.
  const decentralizationMultiple = useMemo(() => {
    if (!distributionComparison || distributionComparison.networkWeighted.effectiveValidatorCount <= 0) return undefined;
    return distributionComparison.proposed.effectiveValidatorCount / distributionComparison.networkWeighted.effectiveValidatorCount;
  }, [distributionComparison]);

  const removeValidator = (validatorId: string) => {
    const nextIds = Object.keys(weights).filter((id) => id !== validatorId);
    setWeights(evenWeights(nextIds));
    // Also drop it from the shortlist itself, or leaving and re-entering the
    // builder re-seeds the weights from a list that still contains it.
    onRemoveValidator(validatorId);
    if (mode === 'metapool' && metaState) {
      const nextCapacity = BigInt(metaState.availableVotingPower) + nextIds.reduce(
        (sum, id) => sum + BigInt(metaState.validatorVotes[id] ?? '0'),
        0n,
      );
      try {
        if (parseVotingPower(totalVotingPower) > nextCapacity) setTotalVotingPower(formatVotingPower(nextCapacity, 4));
      } catch {
        setTotalVotingPower(formatVotingPower(nextCapacity, 4));
      }
    }
  };

  const beginWeightAdjustment = (validatorId: string, force = false) => {
    if (force || weightAdjustmentRef.current?.validatorId !== validatorId) {
      weightAdjustmentRef.current = { validatorId, baseline: { ...weights } };
    }
  };

  const finishWeightAdjustment = (validatorId: string) => {
    if (weightAdjustmentRef.current?.validatorId === validatorId) weightAdjustmentRef.current = null;
  };

  const adjustWeight = (validatorId: string, requested: number) => {
    setWeights((current) => {
      const adjustment = weightAdjustmentRef.current;
      const baseline = adjustment?.validatorId === validatorId ? adjustment.baseline : current;
      return rebalanceWeights(baseline, validatorId, requested);
    });
  };

  const addCreatorPool = async () => {
    if (!creatorValidator || validators.some((validator) => validator.accountId === creatorValidator.accountId) || Object.keys(weights).length >= maxValidators) return;
    setCreatorSuggestionStatus('checking');
    try {
      await verifyPoolCompatibility(creatorValidator.accountId);
      setWeights((current) => addAllocationWeight(current, creatorValidator.accountId));
      onAddValidator(creatorValidator.accountId);
      setCreatorSuggestionStatus('idle');
    } catch {
      setCreatorSuggestionStatus('error');
    }
  };

  const stakeDirectly = async () => {
    setError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (directPlan.error || tooMuch || directPlan.allocations.length === 0) return;

    setPending(true);
    let operationId: string | undefined;
    let outcomes: unknown[];
    try {
      // Deliberately uncached: compatibility is re-checked against the network
      // immediately before the wallet opens.
      await Promise.all(directPlan.allocations.map((allocation) => verifyPoolCompatibility(allocation.validatorId)));
      const intent = beginOperation({
        kind: 'direct-stake',
        signerId: signedAccountId,
        summary: `Stake ${totalNear} NEAR across ${directPlan.allocations.length} validator${directPlan.allocations.length === 1 ? '' : 's'}`,
        details: { asset: 'NEAR', totalNear, allocations: directPlan.allocations },
      });
      operationId = intent.operation.operationId;
      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: directPlan.allocations.map((allocation) => ({
          receiverId: allocation.validatorId,
          actions: [Actions.functionCall('deposit_and_stake', {}, GAS_PER_STAKE, allocation.amountYocto)],
        })),
      });
    } catch (stakeError) {
      if (operationId) markOperationUnknown(operationId, stakeError);
      setError(stakeError instanceof Error ? stakeError.message : 'The wallet did not complete the staking request.');
      setPending(false);
      return;
    }

    // The wallet has responded. Bookkeeping past this point must never be
    // reported as a wallet failure or downgrade a submitted operation.
    setReceipts(directPlan.allocations.map((allocation, index) => ({
      validatorId: allocation.validatorId,
      hash: transactionHash(outcomes[index]),
      methodName: 'deposit_and_stake',
    })));
    try {
      recordSubmittedOperation(operationId, directPlan.allocations.map((allocation) => ({ receiverId: allocation.validatorId, methodName: 'deposit_and_stake' })), outcomes);
      savePortfolioTarget({ signerId: signedAccountId, mode: 'direct', weights, sourceOperationId: operationId });
    } catch (bookkeepingError) {
      console.error('[nearstake] could not record the submitted stake locally', bookkeepingError);
    }
    void getBalance(signedAccountId).then(setAvailableBalance).catch(() => setAvailableBalance(undefined));
    setPending(false);
  };

  const distributeMetaPoolVotes = async () => {
    setError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (!totalVotingPower || metaPlan.error || metaStateLoading) return;

    setPending(true);
    let operationId: string | undefined;
    let actions: MetaPoolVoteAction[];
    let outcomes: unknown[];
    try {
      const freshState = await fetchMetaPoolVotingState(signedAccountId);
      const freshPlan = buildMetaPoolVotePlan(totalVotingPower, weights, freshState.validatorVotes, freshState.availableVotingPower);
      setMetaState(freshState);
      if (freshPlan.actions.length === 0) {
        setError('These Meta Pool vote positions already match your target mix.');
        setPending(false);
        return;
      }

      const intent = beginOperation({
        kind: 'metapool-vote',
        signerId: signedAccountId,
        summary: `Update ${freshPlan.actions.length} Meta Pool validator vote${freshPlan.actions.length === 1 ? '' : 's'}`,
        details: {
          asset: 'META_POOL_VOTING_POWER',
          contractId: META_POOL_VOTE_CONTRACT,
          applicationId: META_POOL_VALIDATOR_APP,
          before: freshState,
          targets: freshPlan.targets,
          actions: freshPlan.actions,
        },
      });
      operationId = intent.operation.operationId;
      actions = freshPlan.actions;

      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: freshPlan.actions.map((action) => ({
          receiverId: META_POOL_VOTE_CONTRACT,
          actions: [Actions.functionCall(action.methodName, voteArguments(action), GAS_PER_META_VOTE, '0')],
        })),
      });
    } catch (voteError) {
      if (operationId) markOperationUnknown(operationId, voteError);
      setError(`${voteError instanceof Error ? voteError.message : 'The wallet did not complete the Meta Pool vote request.'} Your latest positions will be checked again before any retry.`);
      void fetchMetaPoolVotingState(signedAccountId).then(setMetaState).catch(() => undefined);
      setPending(false);
      return;
    }

    setReceipts(actions.map((action, index) => ({
      validatorId: action.validatorId,
      hash: transactionHash(outcomes[index]),
      methodName: action.methodName,
    })));
    try {
      recordSubmittedOperation(operationId, actions.map((action) => ({ receiverId: META_POOL_VOTE_CONTRACT, methodName: action.methodName })), outcomes);
      savePortfolioTarget({ signerId: signedAccountId, mode: 'metapool', weights, sourceOperationId: operationId });
    } catch (bookkeepingError) {
      console.error('[nearstake] could not record the submitted vote locally', bookkeepingError);
    }
    void fetchMetaPoolVotingState(signedAccountId).then(setMetaState).catch(() => undefined);
    setPending(false);
  };

  const selectMode = (nextMode: DistributionMode) => {
    setMode(nextMode);
    setError('');
  };

  const shareMix = async () => {
    setShareError('');
    setShareState('sharing');
    try {
      const activeWeights = Object.fromEntries(
        Object.entries(weights).filter(([, weight]) => weight > 0),
      );
      const { url } = await createMix(activeWeights);
      setShareUrl(url);
      setShareState('shared');
    } catch (shareFailure) {
      setShareError(shareFailure instanceof Error ? shareFailure.message : 'The mix could not be shared.');
      setShareState('idle');
    }
  };

  const shareQuests = useMemo(() => computeMixQuests({
    weights,
    feeByPool: Object.fromEntries(validators.map((validator) => [validator.accountId, feeFor(validator)])),
    bandByPool: Object.fromEntries(validators.map((validator) => [validator.accountId, validator.stakeBand])),
  }), [feeFor, validators, weights]);

  if (receipts.length > 0) {
    const metaSuccess = mode === 'metapool';
    return (
      <main className="plan-page success-page">
        <section className="success-card">
          <span className={`success-icon${metaSuccess ? ' meta-success' : ''}`}>{metaSuccess ? <Vote size={38} /> : <BadgeCheck size={38} />}</span>
          <p className="kicker">{metaSuccess ? 'Votes are in' : 'It’s a match'}</p>
          <h1>{metaSuccess ? <>Your shortlist has<br />voting power.</> : <>Your stake is meeting<br />new people.</>}</h1>
          <p className="success-lede">{metaSuccess
            ? `The wallet submitted ${receipts.length} Meta Pool validator-vote update${receipts.length === 1 ? '' : 's'}. Meta Pool applies eligible vote-directed delegation gradually.`
            : `The wallet submitted ${receipts.length} direct staking transactions. Keep the receipts below for your records.`}</p>
          <div className="receipt-list">
            {receipts.map((receipt) => (
              <div key={`${receipt.validatorId}-${receipt.methodName}`}>
                <span>{receipt.validatorId}<small>{receipt.methodName?.replaceAll('_', ' ')}</small></span>
                {receipt.hash ? (
                  <a href={`https://nearblocks.io/txns/${receipt.hash}`} target="_blank" rel="noreferrer">Receipt <ExternalLink size={13} /></a>
                ) : <em>Submitted</em>}
              </div>
            ))}
          </div>
          {metaSuccess && <a className="meta-pool-link" href="https://main.metapool.app/en/vote" target="_blank" rel="noreferrer">Open Meta Pool governance <ExternalLink size={13} /></a>}
          <button className="primary-action" type="button" onClick={onStartOver}><RotateCcw size={17} /> Meet more validators</button>
        </section>
      </main>
    );
  }

  const worthlessPoolError = worthlessPools.length
    ? `${worthlessPools.map((validator) => validator.accountId).join(', ')} keep${worthlessPools.length === 1 ? 's' : ''} 100% of staking rewards, so staking there earns you nothing. Remove ${worthlessPools.length === 1 ? 'it' : 'them'} to continue.`
    : '';
  // Below the reserve there is no amount that would work, so say that rather
  // than describing the amount the user has not chosen.
  const belowGasReserve = availableBalance !== undefined && availableBalance <= GAS_RESERVE_YOCTO;
  const balanceError = belowGasReserve
    ? `${formatYoctoNear(availableBalance, 2)} NEAR is not enough to stake: ${formatYoctoNear(GAS_RESERVE_YOCTO, 2)} NEAR is held back for gas.`
    : tooMuch ? 'That amount plus the gas reserve exceeds your available balance.' : '';
  const activeError = mode === 'direct'
    ? error || worthlessPoolError || balanceError || directPlan.error
    : error || metaStateError || metaPlan.error;
  const metaActionCount = metaPlan.actions.length;
  const activeButtonDisabled = pending || Boolean(signedAccountId && (
    mode === 'direct'
      ? Boolean(directPlan.error) || tooMuch || belowGasReserve || directPlan.allocations.length === 0 || worthlessPools.length > 0
      : metaStateLoading || Boolean(metaStateError) || Boolean(metaPlan.error) || metaActionCount === 0
  ));

  return (
    <main className={`plan-page mode-${mode}`}>
      <div className="plan-header">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to matches</button>
        <div>
          <p className="kicker">{mode === 'direct' ? 'The allocation date' : 'The governance date'}</p>
          <h1>{mode === 'direct' ? 'Make it official.' : 'Make it count.'}</h1>
          <p>{mode === 'direct' ? 'Choose an amount, tune the chemistry, then review everything in your wallet.' : 'Turn the same shortlist into a weighted Meta Pool validator vote.'}</p>
        </div>
        <div className="safety-badge"><ShieldCheck size={20} /><span><strong>Self-custodial</strong>{mode === 'direct' ? 'Your wallet signs every stake' : 'Your wallet signs every vote'}</span></div>
      </div>

      <section className="distribution-mode" aria-label="Stake distribution mode">
        <button className={mode === 'direct' ? 'active' : ''} type="button" onClick={() => selectMode('direct')} aria-pressed={mode === 'direct'}>
          <span><Landmark size={20} /></span><div><strong>Direct NEAR</strong><small>Stake your NEAR with each pool</small></div>
        </button>
        <button className={mode === 'metapool' ? 'active' : ''} type="button" onClick={() => selectMode('metapool')} aria-pressed={mode === 'metapool'}>
          <span><Vote size={20} /></span><div><strong>Meta Pool votes</strong><small>Allocate locked mpDAO voting power</small></div><em>New mode</em>
        </button>
      </section>

      <div className="plan-grid">
        <section className="allocation-panel">
          {mode === 'direct' ? (
            <div className="amount-card">
              <label htmlFor="stake-amount">Total to stake</label>
              <div className="amount-input"><input id="stake-amount" inputMode="decimal" value={totalNear} onChange={(event) => { amountTouched.current = true; setTotalNear(event.target.value); }} /><span>NEAR</span></div>
              <p>{availableBalance === undefined ? 'Connect a wallet to check your spendable balance.' : `${formatYoctoNear(availableBalance, 2)} NEAR available · 0.25 NEAR held back for gas`}</p>
            </div>
          ) : (
            <div className="amount-card meta-amount-card">
              <label htmlFor="voting-power">Voting power to distribute</label>
              <div className="amount-input"><input id="voting-power" inputMode="decimal" value={totalVotingPower} placeholder={metaStateLoading ? 'Reading…' : '0'} onChange={(event) => setTotalVotingPower(event.target.value)} disabled={metaStateLoading || !signedAccountId} /><span>VP</span></div>
              <p>{!signedAccountId
                ? 'Connect your NEAR wallet to read locked mpDAO voting power.'
                : metaStateLoading
                  ? 'Reading unused voting power and current validator positions from mpdao-vote.near…'
                  : metaState
                    ? `${formatVotingPower(BigInt(metaState.availableVotingPower), 2)} VP unused · ${formatVotingPower(selectedCurrentVotingPower, 2)} VP already on this shortlist`
                    : 'Meta Pool voting-power state is unavailable.'}</p>
            </div>
          )}

          <div className="weight-heading">
            <div><p className="kicker">Your shortlist</p><h2>Adjust the weightings</h2></div>
            <button type="button" onClick={() => setWeights(evenWeights(Object.keys(weights)))}>Even split</button>
          </div>

          {/* Above the rows, not under them: at the foot of the list it read as
              a footnote to the mix rather than something you can add to it. */}
          {creatorValidator && !validators.some((validator) => validator.accountId === creatorValidator.accountId) && (
            <div className="creator-suggestion">
              <div>
                <small>A little louder? This one is ours.</small>
                <p>Let’s turn the mix up to 11 with <strong>{creatorValidator.accountId}</strong>.</p>
                <em>NearStake’s creator pool · optional and never preselected.</em>
              </div>
              <button type="button" onClick={() => void addCreatorPool()} disabled={creatorSuggestionStatus === 'checking' || Object.keys(weights).length >= maxValidators}>
                <span>{creatorSuggestionStatus === 'checking' ? <LoaderCircle className="spin" size={16} /> : <Plus size={17} />}</span>
                {Object.keys(weights).length >= maxValidators ? 'Mix is at capacity' : creatorSuggestionStatus === 'checking' ? 'Checking pool…' : 'Turn it up to 11'}
              </button>
              {Object.keys(weights).length >= maxValidators && <p className="creator-suggestion-note">The mix holds {maxValidators} validators, the most that whole-percentage weights allow. Remove one to add this pool.</p>}
              {creatorSuggestionStatus === 'error' && <p className="creator-suggestion-error" role="alert">Pool compatibility could not be verified. Nothing was added.</p>}
            </div>
          )}

          <div className="weight-list">
            {validators.filter((validator) => weights[validator.accountId] !== undefined).map((validator, index) => {
              const directAllocation = directPlan.allocations.find((item) => item.validatorId === validator.accountId);
              const voteTarget = metaPlan.targets.find((item) => item.validatorId === validator.accountId);
              return (
                <div className="weight-row" key={validator.accountId}>
                  <span className={`mini-avatar accent-${validator.accent}`}>{index + 1}</span>
                  <div className="weight-main">
                    <div><strong>{validator.accountId}</strong><span>{mode === 'direct'
                      ? directAllocation ? <>{formatYoctoNear(BigInt(directAllocation.amountYocto), 4)}<NearSymbol /></> : '—'
                      : voteTarget ? `${formatVotingPower(BigInt(voteTarget.votingPower), 2)} VP` : '—'}</span></div>
                    <p className="weight-apy"><span>Est. net APY</span>{formatNetApy(netApyPercent({
                      feePercent: feeFor(validator),
                      performancePercent: validator.uptime,
                      grossApyPercent: validator.grossApyPercent,
                    }))}</p>
                    <input
                      aria-label={`${validator.accountId} allocation weight`}
                      type="range"
                      min="0"
                      max="100"
                      value={weights[validator.accountId]}
                      onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        beginWeightAdjustment(validator.accountId, true);
                      }}
                      onPointerUp={() => finishWeightAdjustment(validator.accountId)}
                      onPointerCancel={() => finishWeightAdjustment(validator.accountId)}
                      onLostPointerCapture={() => finishWeightAdjustment(validator.accountId)}
                      onKeyDown={(event) => {
                        if (RANGE_ADJUSTMENT_KEYS.has(event.key)) beginWeightAdjustment(validator.accountId);
                      }}
                      onBlur={() => finishWeightAdjustment(validator.accountId)}
                      onChange={(event) => adjustWeight(validator.accountId, Number(event.target.value))}
                    />
                  </div>
                  <output>{weights[validator.accountId]}%</output>
                  {Object.keys(weights).length > 1 && <button className="remove-weight" type="button" onClick={() => removeValidator(validator.accountId)} aria-label={`Remove ${validator.accountId}`}>×</button>}
                </div>
              );
            })}
          </div>
        </section>

        <aside className="review-panel">
          <p className="kicker">Wallet review</p>
          <h2>{mode === 'direct'
            ? `${directPlan.allocations.length} staking transaction${directPlan.allocations.length === 1 ? '' : 's'}`
            : metaStateLoading ? 'Reading your votes…' : `${metaActionCount} vote update${metaActionCount === 1 ? '' : 's'}`}</h2>
          <div className="review-lines">
            <div><span>Network</span><strong>NEAR mainnet</strong></div>
            {mode === 'direct' ? (
              <>
                <div><span>Method</span><strong>deposit_and_stake</strong></div>
                <div><span>Pool contracts</span><strong>{directPlan.allocations.length}</strong></div>
                <div><span>Total</span><strong>{totalNear || '0'}<NearSymbol /></strong></div>
                {weightedNetApy !== undefined && <div><span>Est. net APY</span><strong>{weightedNetApy.toFixed(2)}%</strong></div>}
              </>
            ) : (
              <>
                <div><span>Methods</span><strong>vote · rebalance · unvote</strong></div>
                <div><span>Contract</span><strong>{META_POOL_VOTE_CONTRACT}</strong></div>
                <div><span>Validator app</span><strong>{META_POOL_VALIDATOR_APP}</strong></div>
                <div><span>Target total</span><strong>{totalVotingPower || '0'} VP</strong></div>
              </>
            )}
          </div>

          {Object.values(weights).filter((weight) => weight > 0).length > 1 && (
            <section className="distribution-comparison" aria-labelledby="distribution-comparison-title">
              <div className="distribution-comparison-heading">
                <span id="distribution-comparison-title">Concentration comparison</span>
                {distributionComparison && (
                  <strong aria-live="polite" className={distributionComparison.concentrationReductionPercent > .5 ? 'is-improved' : distributionComparison.concentrationReductionPercent < -.5 ? 'is-worse' : ''}>
                    {comparisonLabel}
                  </strong>
                )}
              </div>

              {decentralizationMultiple !== undefined && decentralizationMultiple >= 1.05 && (
                <div className="decentralization-badge" aria-live="polite">
                  <span className="badge-multiple">{decentralizationMultiple.toFixed(1)}×</span>
                  <p><strong>more decentralized</strong> than staking the same amount the way the network already is. Every point of effective spread moves stake away from the capture line.</p>
                </div>
              )}

              {distributionComparison ? (
                <>
                  <p>Compared with putting the same amount into these validators in proportion to their current share of total active stake.</p>
                  <p className="concentration-guidance"><strong>Why it can dip:</strong> raising an underweight validator can move the whole mix closer to balance. After it passes the balance point, concentration rises.</p>
                  <div className="distribution-rows">
                    <div>
                      <header><span>Your proposed mix</span><strong>{distributionComparison.proposed.effectiveValidatorCount.toFixed(1)} effective validators</strong></header>
                      <div className="distribution-bar" role="img" aria-label={`Your proposed distribution has ${distributionComparison.proposed.effectiveValidatorCount.toFixed(1)} effective validators`}>
                        {validators.filter((validator) => (weights[validator.accountId] ?? 0) > 0).map((validator) => (
                          <span className={`distribution-segment accent-${validator.accent}`} style={{ width: `${weights[validator.accountId]}%` }} title={`${validator.accountId}: ${weights[validator.accountId]}%`} key={validator.accountId} />
                        ))}
                      </div>
                    </div>
                    <div>
                      <header><span>Current stake weighting</span><strong>{distributionComparison.networkWeighted.effectiveValidatorCount.toFixed(1)} effective validators</strong></header>
                      <div className="distribution-bar" role="img" aria-label={`Current network-weighted distribution has ${distributionComparison.networkWeighted.effectiveValidatorCount.toFixed(1)} effective validators`}>
                        {validators.filter((validator) => (distributionComparison.networkWeightedWeights[validator.accountId] ?? 0) > 0).map((validator) => (
                          <span className={`distribution-segment accent-${validator.accent}`} style={{ width: `${distributionComparison.networkWeightedWeights[validator.accountId]}%` }} title={`${validator.accountId}: ${distributionComparison.networkWeightedWeights[validator.accountId].toFixed(1)}%`} key={validator.accountId} />
                        ))}
                      </div>
                    </div>
                  </div>
                  <details>
                    <summary>How this is calculated</summary>
                    <p>We compare Herfindahl–Hirschman concentration scores (the sum of squared allocation shares). Lower concentration means a broader spread. “Effective validators” is the inverse of that score: 10.0 is equivalent to ten equally weighted validators.</p>
                    <p>The score uses the whole percentages shown in the allocation list. At adjacent steps, the deterministic 1% rounding remainder may move between validators, causing a small one-step variation.</p>
                  </details>
                </>
              ) : (
                <p className="comparison-unavailable">Live stake shares are unavailable, so NearStake won’t estimate a comparison.</p>
              )}
            </section>
          )}

          <div className="impact-preview">
            <div><span>Largest exposure</span><strong>{impact.largestExposurePercent}%</strong></div>
            <div><span>Effective spread</span><strong>{impact.effectiveValidatorCount.toFixed(1)}</strong><small>equal-sized validators</small></div>
            <div><span>Active matches</span><strong>{impact.validatorCount}</strong></div>
          </div>

          {mode === 'direct' && (
            <div className="mix-share">
              <div className="mix-share-heading">
                <div><p className="kicker">Show it off</p><h2>Share this mix</h2></div>
                <div className="quest-pills">
                  {shareQuests.map((quest) => (
                    <span key={quest.id} className={`quest-pill${quest.earned ? ' earned' : ''}`} title={quest.earned ? 'Earned by this mix' : 'Not earned yet — adjust the mix'}>
                      {quest.label}
                    </span>
                  ))}
                </div>
              </div>
              <p>Get a short link with an OG card: your pools, weights, and est. net APY — ready to post.</p>
              {shareState === 'shared' ? (
                <div className="mix-share-result">
                  <code>{shareUrl}</code>
                  <button type="button" onClick={() => void navigator.clipboard.writeText(shareUrl).then(() => setShareState('shared')).catch(() => window.open(shareUrl, '_blank'))}>
                    <Copy size={14} /> Copy
                  </button>
                  <a href={shareUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open</a>
                </div>
              ) : (
                <button className="panel-action" type="button" onClick={() => void shareMix()} disabled={shareState === 'sharing' || !mixSharingConfigured() || directPlan.allocations.length === 0}>
                  {shareState === 'sharing' ? <><LoaderCircle className="spin" size={14} /> Sharing…</> : <><Share2 size={15} /> Share my mix</>}
                </button>
              )}
              {!mixSharingConfigured() && <p className="mix-share-note">Sharing needs the profile service, which is not configured for this deployment.</p>}
              {shareError && <div className="plan-error" role="alert">{shareError}</div>}
            </div>
          )}

          {mode === 'direct' ? (
            <div className="lock-note"><CircleAlert size={18} /><p><strong>Direct staking locks funds.</strong> Unstaking normally requires a four-epoch waiting period before withdrawal. Rewards and validator performance are not guaranteed.</p></div>
          ) : (
            <div className="lock-note meta-vote-note"><Vote size={18} /><p><strong>This changes voting positions, not your NEAR balance.</strong> Meta Pool decides validator eligibility and applies vote-directed delegation gradually. Votes remain until changed or expired under Meta Pool rules.</p></div>
          )}

          {activeError && <div className="plan-error" role="alert">{activeError}</div>}
          {mode === 'metapool' && signedAccountId && metaState && BigInt(metaState.availableVotingPower) + selectedCurrentVotingPower === 0n && (
            <a className="get-voting-power" href="https://main.metapool.app/en/vote" target="_blank" rel="noreferrer">Lock mpDAO to get voting power <ExternalLink size={13} /></a>
          )}

          <button className="primary-action stake-action" type="button" onClick={() => void (mode === 'direct' ? stakeDirectly() : distributeMetaPoolVotes())} disabled={activeButtonDisabled}>
            {pending ? <><LoaderCircle className="spin" size={18} /> Waiting for wallet…</>
              : mode === 'direct'
                ? signedAccountId ? <><ShieldCheck size={18} /> Review &amp; stake {totalNear || '0'}<NearSymbol /></> : <><Wallet size={18} /> Connect wallet to stake</>
                : signedAccountId ? <><Vote size={18} /> Review {metaActionCount} vote update{metaActionCount === 1 ? '' : 's'}</> : <><Wallet size={18} /> Connect wallet to vote</>}
          </button>
          <p className="fine-print">{mode === 'direct' ? 'NearStake never receives custody. This is a diversification tool, not investment advice.' : 'NearStake reads current positions again before submission and never moves mpDAO or NEAR.'}</p>
        </aside>
      </div>
    </main>
  );
}
