import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNearWallet } from 'near-connect-hooks';
import { getBalanceHistory, recordBalanceSnapshot } from '@/lib/balanceHistory';
import { reconcileOperations } from '@/lib/operations';
import { fetchStakingPortfolio } from '@/lib/stakingPortfolio';
import { ControlCenter } from '@/components/ControlCenter';
import type { StakingPortfolio } from '@/lib/stakingPortfolio';
import type { ValidatorProfile } from '@/types';

vi.mock('near-connect-hooks', () => ({
  Actions: { functionCall: vi.fn(() => ({ type: 'functionCall' })) },
  useNearWallet: vi.fn(),
}));

vi.mock('@/lib/stakingPortfolio', async (importActual) => ({
  ...await importActual<typeof import('@/lib/stakingPortfolio')>(),
  fetchStakingPortfolio: vi.fn(),
}));

vi.mock('@/lib/metapool', async (importActual) => ({
  ...await importActual<typeof import('@/lib/metapool')>(),
  fetchMetaPoolVotingState: vi.fn().mockResolvedValue({ validatorVotes: {}, validatorVoteTimestamps: {} }),
}));

vi.mock('@/lib/operations', async (importActual) => ({
  ...await importActual<typeof import('@/lib/operations')>(),
  reconcileOperations: vi.fn(),
}));

vi.mock('@/lib/balanceHistory', () => ({
  getBalanceHistory: vi.fn(() => []),
  recordBalanceSnapshot: vi.fn(() => []),
}));

vi.mock('@/hooks/usePoolsNetApy', () => ({ usePoolsNetApy: () => ({ 'ready.pool.near': 9.1 }) }));
vi.mock('@/hooks/usePoolsHistory', () => ({ usePoolsHistory: () => poolsHistory }));
vi.mock('@/lib/validators', () => ({ measureCurrentEpochsPerYear: vi.fn().mockResolvedValue(730) }));

const NEAR = 10n ** 24n;
// Reassigned per-test; the usePoolsHistory mock reads it lazily.
let poolsHistory: Record<string, { rewardYocto?: string; stakeYocto?: string; feePercent?: number }[]> = {};
// The real hook's value carries a dozen wallet internals this page never
// reads; cast rather than fabricate them all.
const mockWallet = vi.mocked(useNearWallet) as unknown as ReturnType<typeof vi.fn>;

const portfolio: StakingPortfolio = {
  accountId: 'delegator.near',
  discoveryComplete: true,
  totalsComplete: true,
  positions: [
    { poolId: 'ready.pool.near', stakedBalanceYocto: (40n * NEAR).toString(), unstakedBalanceYocto: (5n * NEAR).toString(), canWithdraw: true },
  ],
};

// A stable identity: the page refetches when its shortlist changes, so a fresh
// [] on every render would re-read the account on every re-render.
const NO_SHORTLIST: ValidatorProfile[] = [];

function wallet(signedAccountId?: string) {
  mockWallet.mockReturnValue({
    signedAccountId,
    signIn: vi.fn().mockResolvedValue(undefined),
    getBalance: vi.fn().mockResolvedValue(3n * NEAR),
    signAndSendTransactions: vi.fn().mockResolvedValue([]),
  });
}

beforeEach(() => {
  poolsHistory = {};
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(fetchStakingPortfolio).mockResolvedValue(portfolio);
  vi.mocked(reconcileOperations).mockResolvedValue([]);
  vi.mocked(getBalanceHistory).mockReturnValue([]);
  vi.mocked(recordBalanceSnapshot).mockReturnValue([]);
});

function renderCenter(tab: 'overview' | 'positions', onTabChange = vi.fn()) {
  const view = render(
    <ControlCenter
      shortlist={NO_SHORTLIST}
      shortlistTarget={10}
      tab={tab}
      onTabChange={onTabChange}
      onBack={vi.fn()}
      onBuildMix={vi.fn()}
    />,
  );
  return Object.assign(view, { onTabChange });
}

describe('ControlCenter', () => {
  it('asks for a wallet before showing anything, with no tabs to pick from', () => {
    wallet(undefined);
    renderCenter('overview');

    expect(screen.getByRole('button', { name: /Connect NEAR wallet/i })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('switches tab instead of navigating away when the inbox says stake is ready', async () => {
    // The regression this guards: the inbox used to be on its own page whose
    // only move was to send you to a second page to act.
    const user = userEvent.setup();
    wallet('delegator.near');
    const { onTabChange } = renderCenter('overview');

    await user.click(await screen.findByRole('button', { name: /Withdraw ready stake/i }));
    expect(onTabChange).toHaveBeenCalledWith('positions');
  });

  it('loads positions even when reconciliation never settles', async () => {
    // The regression this guards, observed in production: NEAR drops transaction
    // status a few epochs after the fact, so an old receipt can never be
    // answered. reconcileOperations awaited that request forever, and because
    // reconcile() only called loadOnChain() *after* it, the portfolio was never
    // fetched at all — a funded account was told it had "0 pools", with no
    // error and no warning, on every single load.
    localStorage.setItem('nearstake:operations:v2', JSON.stringify([{
      version: 2,
      operationId: 'stuck-1',
      kind: 'rebalance-unstake',
      signerId: 'delegator.near',
      summary: 'Rebalance 0.000059 NEAR from ready.pool.near',
      status: 'submitted',
      createdAt: '2026-08-08T20:32:59.112Z',
      updatedAt: '2026-08-08T20:32:59.112Z',
      receipts: [{ receiverId: 'ready.pool.near', methodName: 'unstake_all', hash: 'aStaleHashNoLongerOnChain', status: 'submitted' }],
    }]));
    vi.mocked(reconcileOperations).mockReturnValue(new Promise(() => {}));
    wallet('delegator.near');
    renderCenter('positions');

    expect(await screen.findByText(/ready\.pool\.near/)).toBeInTheDocument();
    expect(screen.queryByText(/No active pool balances found/i)).not.toBeInTheDocument();
  });

  it('records a daily snapshot when every balance was verified', async () => {
    wallet('delegator.near');
    renderCenter('overview');

    await waitFor(() => expect(vi.mocked(recordBalanceSnapshot)).toHaveBeenCalledTimes(1));
    // 40 staked + 5 withdrawable + 3 liquid. The withdrawable bucket is the
    // regression: stake that finishes unbonding moves into it, and leaving it
    // out reported a maturing position as a 5 NEAR loss.
    expect(vi.mocked(recordBalanceSnapshot).mock.calls[0][1]).toBe((48n * NEAR).toString());
  });

  it('refuses to record a snapshot built from an incomplete read', async () => {
    // The regression this guards: a FastNEAR timeout or a failed pool call
    // drops positions silently, and the undercounted sum was being written
    // into the permanent history — a cliff in the chart, and an upsert that
    // overwrote a good reading taken earlier the same day.
    wallet('delegator.near');
    vi.mocked(fetchStakingPortfolio).mockResolvedValue({
      ...portfolio,
      totalsComplete: false,
      positions: [],
      warning: '2 discovered pool balances could not be verified.',
    });
    renderCenter('overview');

    await screen.findByText(/snapshot was skipped/i);
    expect(vi.mocked(recordBalanceSnapshot)).not.toHaveBeenCalled();
  });

  it('shows the change since the first snapshot in NEAR, not milli-NEAR', async () => {
    // 1200 -> 1200.5 is +0.5 NEAR. The series feeding the sparkline was
    // divided down to milli-NEAR while the delta beside it was labelled NEAR,
    // so this rendered as "+500.000".
    wallet('delegator.near');
    vi.mocked(getBalanceHistory).mockReturnValue([
      { date: '2026-08-01', totalYocto: (1200n * NEAR).toString() },
      { date: '2026-09-01', totalYocto: (12005n * NEAR / 10n).toString() },
    ]);
    renderCenter('overview');

    // The mark splits the delta across nodes, so read the whole line.
    const delta = await screen.findByText(/first snapshot/i);
    const meta = delta.closest('.growth-meta')!;
    expect(meta.querySelector('strong')!.textContent).toContain('+0.5');
    expect(meta.querySelector('strong')!.textContent).not.toContain('500');
  });

  it('renders both tabs off a single portfolio read', async () => {
    wallet('delegator.near');
    const { rerender } = render(
      <ControlCenter shortlist={NO_SHORTLIST} shortlistTarget={10} tab="overview" onTabChange={vi.fn()} onBack={vi.fn()} onBuildMix={vi.fn()} />,
    );
    await screen.findByRole('button', { name: /Withdraw ready stake/i });

    rerender(
      <ControlCenter shortlist={NO_SHORTLIST} shortlistTarget={10} tab="positions" onTabChange={vi.fn()} onBack={vi.fn()} onBuildMix={vi.fn()} />,
    );
    expect(await screen.findByRole('heading', { name: /1 staking pool/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Withdraw ready balance/i })).toBeInTheDocument();

    // Two pages meant two reads of the same account. One page means one.
    await waitFor(() => expect(vi.mocked(fetchStakingPortfolio)).toHaveBeenCalledTimes(1));
  });
});

describe('realized yield', () => {
  it('reports a NEAR figure, not raw yoctoNEAR', async () => {
    // The regression this guards: the reward is already in yocto, but it was
    // run through Number() and then multiplied by 1e24 "to convert to yocto",
    // scaling every figure by 10^24 twice. Production rendered
    // "≈ 158573288818925972948366.2266 NEAR" for what was really 0.1586 NEAR.
    const series = [
      { date: '2026-09-02', totalYocto: (100n * NEAR).toString() },
      { date: '2026-09-03', totalYocto: (101n * NEAR).toString() },
    ];
    vi.mocked(getBalanceHistory).mockReturnValue(series);
    // The page re-seeds its series from recordBalanceSnapshot once the balance
    // lands; returning [] there would blank the panel mid-assertion.
    vi.mocked(recordBalanceSnapshot).mockReturnValue(series);
    // The account holds 40 of the pool's 400 NEAR — a 10% share. The pool was
    // paid 10 NEAR and keeps a 5% fee, so the account earned 0.95 NEAR.
    poolsHistory = {
      'ready.pool.near': [{ rewardYocto: (10n * NEAR).toString(), stakeYocto: (400n * NEAR).toString(), feePercent: 5 }],
    };
    wallet('delegator.near');
    const { container } = renderCenter('overview');

    await waitFor(() => expect(container.querySelector('.realized-yield')).not.toBeNull());
    const text = container.querySelector('.realized-yield')!.textContent ?? '';
    expect(text).toMatch(/0\.95/);
    // 10^24 too large would put a 20+ digit run on screen.
    expect(text).not.toMatch(/\d{12}/);
  });
});
