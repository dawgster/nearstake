import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNearWallet } from 'near-connect-hooks';
import { AllocationBuilder } from '@/components/AllocationBuilder';
import type { ValidatorProfile } from '@/types';

vi.mock('near-connect-hooks', () => ({
  Actions: { functionCall: vi.fn(() => ({})) },
  useNearWallet: vi.fn(() => ({
    signedAccountId: undefined,
    signIn: vi.fn(),
    getBalance: vi.fn().mockResolvedValue(0n),
    signAndSendTransactions: vi.fn(),
  })),
}));

vi.mock('@/lib/validators', () => ({
  verifyPoolCompatibility: vi.fn().mockResolvedValue({ ownerId: 'owner.near', feePercent: 5 }),
  getPoolMetadata: vi.fn().mockResolvedValue({ ownerId: 'owner.near', feePercent: 5 }),
}));

const validator = (accountId: string, stakeSharePercent = 1): ValidatorProfile => ({
  accountId, stakeYocto: '1000000000000000000000000000', stakeSharePercent,
  stakeBand: 'emerging', rank: 20, uptime: 99.5,
  blocksProduced: 10, blocksExpected: 10, chunksProduced: 10, chunksExpected: 10, endorsementsProduced: 10, endorsementsExpected: 10,
  title: 'The steady hand', tagline: 'steady', bio: '', funFact: '', idealDelegator: '',
  accent: 'tomato', imagePosition: 0,
});

const shortlist = [validator('a.pool.near'), validator('b.pool.near'), validator('c.pool.near', 2)];

function renderBuilder(overrides: Partial<Parameters<typeof AllocationBuilder>[0]> = {}) {
  const props = {
    validators: shortlist,
    maxValidators: 11,
    onAddValidator: vi.fn(),
    onRemoveValidator: vi.fn(),
    onBack: vi.fn(),
    onStartOver: vi.fn(),
    ...overrides,
  };
  render(<AllocationBuilder {...props} />);
  return props;
}

const weightFor = (accountId: string) => screen.getByLabelText(`${accountId} allocation weight`) as HTMLInputElement;
const shownWeights = () => screen.getAllByRole('status').map((output) => output.textContent);

describe('AllocationBuilder', () => {
  it('splits the shortlist evenly and totals exactly 100%', () => {
    renderBuilder();
    expect(shownWeights()).toEqual(['34%', '33%', '33%']);
  });

  it('reports a removal to the shortlist owner, not just to its own weights', async () => {
    // The regression this guards: removing here used to change local weights
    // only, so leaving and re-entering the builder brought the pool back.
    const user = userEvent.setup();
    const { onRemoveValidator } = renderBuilder();

    await user.click(screen.getByRole('button', { name: 'Remove b.pool.near' }));

    expect(onRemoveValidator).toHaveBeenCalledWith('b.pool.near');
  });

  it('re-splits the remaining validators to 100% after a removal', async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole('button', { name: 'Remove b.pool.near' }));

    // b is gone from the props' point of view only once the parent re-renders;
    // the builder still has to leave a valid 100% split behind.
    const total = shownWeights().reduce((sum, label) => sum + Number.parseInt(label ?? '0', 10), 0);
    expect(total).toBe(100);
  });

  it('keeps the total at 100% while a weight is dragged', () => {
    renderBuilder();
    fireEvent.change(weightFor('a.pool.near'), { target: { value: '80' } });

    const total = shownWeights().reduce((sum, label) => sum + Number.parseInt(label ?? '0', 10), 0);
    expect(total).toBe(100);
    expect(weightFor('a.pool.near').value).toBe('80');
  });

  it('rebalances from the value the drag started at, not from each intermediate step', () => {
    renderBuilder();
    const slider = weightFor('a.pool.near');

    fireEvent.pointerDown(slider, { pointerId: 1 });
    fireEvent.change(slider, { target: { value: '60' } });
    fireEvent.change(slider, { target: { value: '40' } });
    fireEvent.change(slider, { target: { value: '34' } });
    fireEvent.pointerUp(slider, { pointerId: 1 });

    // Returning to the starting value must return the whole split to where it
    // began, which only holds if each step rebalances from the drag baseline.
    expect(shownWeights()).toEqual(['34%', '33%', '33%']);
  });

  it('restores an even split on demand', () => {
    renderBuilder();
    fireEvent.change(weightFor('a.pool.near'), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Even split' }));
    expect(shownWeights()).toEqual(['34%', '33%', '33%']);
  });

  it('still totals exactly 100% for a shortlist well past the ten-match target', () => {
    // Ten is a suggestion now, so the builder has to cope with far more.
    const many = Array.from({ length: 37 }, (_, index) => validator(`pool-${index}.near`));
    renderBuilder({ validators: many });

    const weights = shownWeights().map((label) => Number.parseInt(label ?? '0', 10));
    expect(weights).toHaveLength(37);
    expect(weights.reduce((sum, weight) => sum + weight, 0)).toBe(100);
    // Nobody may be rounded down to nothing, or they vanish from the plan.
    expect(Math.min(...weights)).toBeGreaterThan(0);
  });

  it('will not offer a remove control for the last remaining validator', () => {
    renderBuilder({ validators: [validator('only.pool.near')] });
    expect(screen.queryByRole('button', { name: 'Remove only.pool.near' })).not.toBeInTheDocument();
  });

  it('asks for a wallet before it offers to stake', () => {
    renderBuilder();
    expect(screen.getByRole('button', { name: /Connect wallet to stake/i })).toBeEnabled();
  });

  it('shows the creator pool as optional and never preselected', () => {
    renderBuilder({ creatorValidator: validator('zolanear.pool.near') });
    const suggestion = screen.getByText(/never preselected/i);
    expect(suggestion).toBeInTheDocument();
    expect(screen.queryByLabelText('zolanear.pool.near allocation weight')).not.toBeInTheDocument();
  });

  it('compares the proposed mix against current network stake weighting', () => {
    renderBuilder();
    const comparison = screen.getByLabelText(/Concentration comparison/i);
    // One row for the proposed mix, one for the current stake weighting.
    expect(within(comparison).getByText(/Your proposed mix/i)).toBeInTheDocument();
    expect(within(comparison).getByText(/Current stake weighting/i)).toBeInTheDocument();
    expect(within(comparison).getAllByText(/\d+\.\d effective validators/i)).toHaveLength(2);
  });
});

describe('pools that keep every reward', () => {
  it('refuses to build a plan that includes a 100% fee pool', () => {
    // Observed on mainnet during QA: svrn_bitwise.poolv1.near charges a 100%
    // reward fee and was dealt as the second card, shortlisted, and given 34%
    // of the stake. The only signal anywhere was a quiet "EST. NET APY 0.00%".
    const worthless = { ...validator('greedy.pool.near'), feePercent: 100 };
    renderBuilder({ validators: [validator('a.pool.near'), worthless] });

    expect(screen.getByText(/greedy\.pool\.near keeps 100% of staking rewards/i)).toBeInTheDocument();
  });

  it('leaves an ordinary shortlist alone', () => {
    renderBuilder();
    expect(screen.queryByText(/keeps 100% of staking rewards/i)).not.toBeInTheDocument();
  });
});

describe('a balance below the gas reserve', () => {
  it('does not prefill zero, and says why staking is unavailable', async () => {
    // Observed on production with an account holding 0.09 NEAR: the amount
    // clamped to 0, so the button read "Review & stake 0" beneath the error
    // "That amount plus the gas reserve exceeds your available balance" —
    // true of zero, and nonsense to read.
    vi.mocked(useNearWallet).mockReturnValue({
      signedAccountId: 'delegator.near',
      signIn: vi.fn(),
      getBalance: vi.fn().mockResolvedValue(92_872_036_817_505_610_000_000n),
      signAndSendTransactions: vi.fn(),
    } as unknown as ReturnType<typeof useNearWallet>);
    renderBuilder();

    expect(await screen.findByText(/is not enough to stake/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/total to stake/i)).not.toHaveValue('0');
  });
});
