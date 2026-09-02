import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNearWallet } from 'near-connect-hooks';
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

vi.mock('@/hooks/usePoolsNetApy', () => ({ usePoolsNetApy: () => ({ 'ready.pool.near': 9.1 }) }));
vi.mock('@/hooks/usePoolsHistory', () => ({ usePoolsHistory: () => ({}) }));
vi.mock('@/lib/validators', () => ({ measureCurrentEpochsPerYear: vi.fn().mockResolvedValue(730) }));

const NEAR = 10n ** 24n;
// The real hook's value carries a dozen wallet internals this page never
// reads; cast rather than fabricate them all.
const mockWallet = vi.mocked(useNearWallet) as unknown as ReturnType<typeof vi.fn>;

const portfolio: StakingPortfolio = {
  accountId: 'delegator.near',
  discoveryComplete: true,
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
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(fetchStakingPortfolio).mockResolvedValue(portfolio);
});

function renderCenter(tab: 'overview' | 'positions', onTabChange = vi.fn()) {
  render(
    <ControlCenter
      shortlist={NO_SHORTLIST}
      shortlistTarget={10}
      tab={tab}
      onTabChange={onTabChange}
      onBack={vi.fn()}
      onBuildMix={vi.fn()}
    />,
  );
  return onTabChange;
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
    const onTabChange = renderCenter('overview');

    await user.click(await screen.findByRole('button', { name: /Withdraw ready stake/i }));
    expect(onTabChange).toHaveBeenCalledWith('positions');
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
