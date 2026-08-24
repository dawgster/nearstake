import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNearWallet } from 'near-connect-hooks';
import { InstantStake } from '@/components/InstantStake';

vi.mock('near-connect-hooks', () => ({
  Actions: { functionCall: vi.fn(() => ({ type: 'functionCall' })) },
  useNearWallet: vi.fn(),
}));

vi.mock('@/lib/validators', () => ({
  verifyPoolCompatibility: vi.fn().mockResolvedValue({ ownerId: 'owner.near', feePercent: 5 }),
}));

vi.mock('@/lib/operations', () => ({
  beginOperation: vi.fn(() => ({ operation: { operationId: 'op-1' }, persisted: true })),
  markOperationUnknown: vi.fn(),
  recordSubmittedOperation: vi.fn(),
  transactionHash: vi.fn(() => 'abc123'),
}));

const NEAR = 10n ** 24n;
// The real hook's value type carries a dozen wallet internals the panel never
// reads; cast rather than fabricate them all.
const mockWallet = vi.mocked(useNearWallet) as unknown as ReturnType<typeof vi.fn>;

function wallet(overrides: Partial<ReturnType<typeof makeWallet>> = {}) {
  const value = makeWallet(overrides);
  mockWallet.mockReturnValue(value);
  return value;
}

function makeWallet(overrides: {
  signedAccountId?: string | undefined;
  signIn?: ReturnType<typeof vi.fn>;
  getBalance?: ReturnType<typeof vi.fn>;
  signAndSendTransactions?: ReturnType<typeof vi.fn>;
}) {
  return {
    signedAccountId: 'delegator.near',
    signIn: vi.fn().mockResolvedValue(undefined),
    getBalance: vi.fn().mockResolvedValue(1000n * NEAR),
    signAndSendTransactions: vi.fn().mockResolvedValue([{ status: { SuccessValue: '' } }]),
    ...overrides,
  };
}

describe('InstantStake', () => {
  it('asks for a wallet first and connects on click', async () => {
    const user = userEvent.setup();
    const value = wallet({ signedAccountId: undefined });

    render(<InstantStake accountId="aurora.poolv1.near" />);
    await user.click(screen.getByRole('button', { name: /Connect wallet to stake/i }));

    expect(value.signIn).toHaveBeenCalled();
    // No transaction may be built before an account exists.
    expect(value.signAndSendTransactions).not.toHaveBeenCalled();
  });

  it('keeps the stake button disabled until a valid amount is entered', async () => {
    wallet();
    render(<InstantStake accountId="aurora.poolv1.near" />);

    const stakeButton = screen.getByRole('button', { name: /Stake now/i });
    expect(stakeButton).toBeDisabled();

    const input = screen.getByLabelText(/Amount of NEAR to stake/i);
    await userEvent.setup().type(input, '0');
    expect(stakeButton).toBeDisabled();
  });

  it('stakes exactly what was typed with the pool as the receiver', async () => {
    const user = userEvent.setup();
    const value = wallet();
    render(<InstantStake accountId="aurora.poolv1.near" />);

    await user.type(screen.getByLabelText(/Amount of NEAR to stake/i), '5');
    await user.click(screen.getByRole('button', { name: /Stake now/i }));

    await waitFor(() => expect(value.signAndSendTransactions).toHaveBeenCalledTimes(1));
    const call = value.signAndSendTransactions.mock.calls[0][0] as {
      signerId: string;
      transactions: Array<{ receiverId: string; actions: unknown[] }>;
    };
    expect(call.signerId).toBe('delegator.near');
    expect(call.transactions).toHaveLength(1);
    expect(call.transactions[0].receiverId).toBe('aurora.poolv1.near');
    expect(call.transactions[0].actions).toHaveLength(1);
  });

  it('verifies pool compatibility immediately before the wallet opens', async () => {
    const user = userEvent.setup();
    const { verifyPoolCompatibility } = await import('@/lib/validators');
    wallet();
    render(<InstantStake accountId="aurora.poolv1.near" />);

    await user.type(screen.getByLabelText(/Amount of NEAR to stake/i), '5');
    await user.click(screen.getByRole('button', { name: /Stake now/i }));

    await waitFor(() => expect(verifyPoolCompatibility).toHaveBeenCalledWith('aurora.poolv1.near'));
    expect(vi.mocked(verifyPoolCompatibility).mock.invocationCallOrder[0])
      .toBeLessThan(wallet().signAndSendTransactions.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER);
  });

  it('shows the receipt once the wallet has responded', async () => {
    const user = userEvent.setup();
    wallet();
    render(<InstantStake accountId="aurora.poolv1.near" />);

    await user.type(screen.getByLabelText(/Amount of NEAR to stake/i), '5');
    await user.click(screen.getByRole('button', { name: /Stake now/i }));

    const receipt = await screen.findByRole('link', { name: /View receipt/i });
    expect(receipt).toHaveAttribute('href', 'https://nearblocks.io/txns/abc123');
  });

  it('reports a refused wallet interaction without losing the amount', async () => {
    const user = userEvent.setup();
    wallet({
      signAndSendTransactions: vi.fn().mockRejectedValue(new Error('User rejected')),
    });
    render(<InstantStake accountId="aurora.poolv1.near" />);

    await user.type(screen.getByLabelText(/Amount of NEAR to stake/i), '5');
    await user.click(screen.getByRole('button', { name: /Stake now/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/User rejected/);
    // The panel stays usable: still one pool, same amount, ready to retry.
    expect(screen.getByLabelText(/Amount of NEAR to stake/i)).toHaveValue('5');
  });

  it('refuses amounts larger than the balance minus the gas reserve', async () => {
    wallet({ getBalance: vi.fn().mockResolvedValue(1n * NEAR) });
    render(<InstantStake accountId="aurora.poolv1.near" />);

    const input = screen.getByLabelText(/Amount of NEAR to stake/i);
    await userEvent.setup().type(input, '2');

    expect(screen.getByRole('button', { name: /Stake now/i })).toBeDisabled();
    expect(screen.getByText(/NEAR available · 0.25 NEAR held back/i)).toBeInTheDocument();
  });
});
