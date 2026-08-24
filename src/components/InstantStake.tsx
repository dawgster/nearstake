import { useEffect, useState } from 'react';
import { Actions, useNearWallet } from 'near-connect-hooks';
import { BadgeCheck, CircleAlert, ExternalLink, LoaderCircle, ShieldCheck, Wallet } from 'lucide-react';
import { GAS_PER_STAKE, GAS_RESERVE_YOCTO } from '@/config';
import { formatYoctoNear, parseNearToYocto } from '@/lib/allocation';
import { beginOperation, markOperationUnknown, recordSubmittedOperation, transactionHash } from '@/lib/operations';
import { recordProfileEvent } from '@/lib/profileAnalytics';
import { verifyPoolCompatibility } from '@/lib/validators';

interface InstantStakeProps {
  accountId: string;
}

/**
 * The shared-profile staking panel. One pool, one amount, one wallet prompt:
 * `deposit_and_stake` straight to the pool contract. Compatibility is
 * re-verified against the network immediately before the wallet opens.
 */
export function InstantStake({ accountId }: InstantStakeProps) {
  const { signedAccountId, signIn, getBalance, signAndSendTransactions } = useNearWallet();
  const [amount, setAmount] = useState('');
  const [availableBalance, setAvailableBalance] = useState<bigint>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [receiptHash, setReceiptHash] = useState<string>();

  useEffect(() => {
    if (!signedAccountId) {
      setAvailableBalance(undefined);
      return;
    }
    void getBalance(signedAccountId).then(setAvailableBalance).catch(() => setAvailableBalance(undefined));
  }, [getBalance, signedAccountId]);

  let parsedAmount = 0n;
  try {
    parsedAmount = parseNearToYocto(amount);
  } catch {
    parsedAmount = 0n;
  }
  const tooMuch = availableBalance !== undefined && parsedAmount + GAS_RESERVE_YOCTO > availableBalance;
  const invalidAmount = parsedAmount <= 0n;

  const stakeNow = async () => {
    setError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (invalidAmount || tooMuch || pending) return;

    setPending(true);
    let operationId: string | undefined;
    let outcomes: unknown[];
    try {
      // Deliberately uncached: compatibility is re-checked against the network
      // immediately before the wallet opens.
      await verifyPoolCompatibility(accountId);
      const intent = beginOperation({
        kind: 'direct-stake',
        signerId: signedAccountId,
        summary: `Stake ${amount} NEAR with ${accountId}`,
        details: { asset: 'NEAR', totalNear: amount, allocations: [{ validatorId: accountId, amountYocto: parsedAmount.toString() }] },
      });
      operationId = intent.operation.operationId;
      outcomes = await signAndSendTransactions({
        signerId: signedAccountId,
        transactions: [{
          receiverId: accountId,
          actions: [Actions.functionCall('deposit_and_stake', {}, GAS_PER_STAKE, parsedAmount.toString())],
        }],
      });
    } catch (stakeError) {
      if (operationId) markOperationUnknown(operationId, stakeError);
      setError(stakeError instanceof Error ? stakeError.message : 'The wallet did not complete the staking request.');
      setPending(false);
      return;
    }

    // The wallet has responded. Bookkeeping past this point must never be
    // reported as a wallet failure or downgrade a submitted operation.
    setReceiptHash(transactionHash(outcomes[0]));
    recordProfileEvent(accountId, 'stake');
    try {
      recordSubmittedOperation(operationId, [{ receiverId: accountId, methodName: 'deposit_and_stake' }], outcomes);
    } catch (bookkeepingError) {
      console.error('[nearstake] could not record the submitted stake locally', bookkeepingError);
    }
    void getBalance(signedAccountId).then(setAvailableBalance).catch(() => setAvailableBalance(undefined));
    setPending(false);
  };

  if (receiptHash) {
    return (
      <div className="instant-stake success">
        <span className="instant-success-icon"><BadgeCheck size={26} /></span>
        <p className="kicker">You’re staked</p>
        <h3>Your NEAR is working with {accountId}.</h3>
        <a href={`https://nearblocks.io/txns/${receiptHash}`} target="_blank" rel="noreferrer">View receipt <ExternalLink size={13} /></a>
      </div>
    );
  }

  return (
    <div className="instant-stake">
      <div className="instant-stake-heading">
        <p className="kicker">Instant stake</p>
        <h3>Stake with this pool right now</h3>
      </div>
      <div className="instant-stake-row">
        <label className="visually-hidden" htmlFor="instant-stake-amount">Amount of NEAR to stake with {accountId}</label>
        <div className="amount-input">
          <input id="instant-stake-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(event) => { setAmount(event.target.value); setError(''); }} />
          <span>NEAR</span>
        </div>
        <button
          className="primary-action"
          type="button"
          disabled={pending || Boolean(signedAccountId && (invalidAmount || tooMuch))}
          onClick={() => void stakeNow()}
        >
          {pending ? <><LoaderCircle className="spin" size={17} /> Waiting for wallet…</>
            : signedAccountId ? <><ShieldCheck size={17} /> Stake now</> : <><Wallet size={17} /> Connect wallet to stake</>}
        </button>
      </div>
      <p className="instant-balance-note">
        {!signedAccountId
          ? 'Your wallet signs the stake directly — NearStake never holds funds.'
          : availableBalance === undefined
            ? 'Reading your spendable balance…'
            : `${formatYoctoNear(availableBalance, 2)} NEAR available · 0.25 NEAR held back for gas`}
      </p>
      <div className="lock-note"><CircleAlert size={18} /><p><strong>Direct staking locks funds.</strong> Unstaking normally requires a four-epoch waiting period before withdrawal. Rewards and validator performance are not guaranteed.</p></div>
      {error && <div className="plan-error" role="alert">{error}</div>}
    </div>
  );
}
