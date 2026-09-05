import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { generateKey } from 'near-kit';
import { useNearWallet } from 'near-connect-hooks';
import { OwnerStudio } from '@/components/OwnerStudio';
import { getPoolOwner } from '@/lib/validators';
import { fetchProfileEventTotals } from '@/lib/profileAnalytics';
import { loadPublishedProfiles, publishValidatorProfile, requestProfileNonce } from '@/lib/profileRepository';
import { uploadProfileMedia } from '@/lib/mediaUpload';

const OWNER = 'owner.near';
const POOL = 'zola.poolv1.near';

// A real ed25519 key signing real NEP-413 payloads, verified by the real
// near-kit. That matters here: the bug this file exists for lived entirely in
// how near-kit was called, so a mocked verifier would have happily "passed" the
// broken version.
const keyPair = generateKey();

vi.mock('near-connect-hooks', () => ({ useNearWallet: vi.fn() }));

vi.mock('@/lib/validators', () => ({
  getPoolOwner: vi.fn(),
  readOnlyNear: { getAccessKey: vi.fn(async () => ({ permission: 'FullAccess' })) },
}));

vi.mock('@/lib/profileAnalytics', () => ({ fetchProfileEventTotals: vi.fn() }));

vi.mock('@/lib/profileRepository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/profileRepository')>()),
  profileServiceConfigured: () => true,
  requestProfileNonce: vi.fn(),
  publishValidatorProfile: vi.fn(),
  loadPublishedProfiles: vi.fn(),
}));

vi.mock('@/lib/mediaUpload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mediaUpload')>()),
  uploadProfileMedia: vi.fn(),
}));

vi.mock('@/lib/localMedia', () => ({ putLocalMedia: vi.fn(async () => 'idb://local') }));
vi.mock('@/hooks/useDisplayableMediaUrl', () => ({ useDisplayableMediaUrl: (url: string) => url }));

/**
 * What the profile service actually hands out: 32 random bytes. near-kit's
 * default nonce rule reads the first 8 of them as a big-endian millisecond
 * timestamp, so this decodes to roughly 10^19 ms — a date far in the future.
 */
const serviceNonce = () => Uint8Array.from({ length: 32 }, (_, index) => 200 + index);

const mockWallet = vi.mocked(useNearWallet) as unknown as ReturnType<typeof vi.fn>;

function connect(accountId: string | undefined = OWNER) {
  mockWallet.mockReturnValue({
    signedAccountId: accountId,
    signIn: vi.fn(),
    signNEP413Message: vi.fn((params: { message: string; recipient: string; nonce: Uint8Array }) =>
      keyPair.signNep413Message!(OWNER, params)),
  });
}

/**
 * The dialog moves focus to its close button in a `requestAnimationFrame` after
 * mount. Typing before that lands means the focus jump arrives mid-word and the
 * rest of the keystrokes go to the close button, so wait for it to settle.
 */
async function open() {
  render(<OwnerStudio open onClose={() => undefined} onSaved={() => undefined} />);
  const close = screen.getByRole('button', { name: /close owner studio/i });
  await waitFor(() => expect(close).toHaveFocus());
}

async function openAndCheck(user: ReturnType<typeof userEvent.setup>, pool = POOL) {
  await open();
  await user.type(screen.getByPlaceholderText('your-pool.poolv1.near'), pool);
  await user.click(screen.getByRole('button', { name: /check pool owner/i }));
}

beforeEach(() => {
  vi.clearAllMocks();
  connect();
  vi.mocked(getPoolOwner).mockResolvedValue(OWNER);
  vi.mocked(loadPublishedProfiles).mockResolvedValue({});
  vi.mocked(fetchProfileEventTotals).mockResolvedValue({ poolId: POOL, viewCount: 0, stakeCount: 0, daily: [] });
  vi.mocked(requestProfileNonce).mockResolvedValue({
    nonce: serviceNonce(),
    nonceBase64: 'bm9uY2U=',
    nonceId: 'nonce-1',
    recipient: 'nearstake.date',
    storage: 'remote',
  });
  vi.mocked(publishValidatorProfile).mockImplementation(async ({ profile }) =>
    ({ profile: { ...profile, publication: 'remote' as const }, storage: 'remote' as const }));
});

describe('OwnerStudio publication', () => {
  // The regression that made the studio useless in production: near-kit's
  // default nonce rule rejected every signature made against a service-issued
  // nonce, and the studio blamed the owner's full-access keys for it. Nothing
  // was ever published.
  it('publishes a profile signed against a service nonce that carries no timestamp', async () => {
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);

    await user.click(screen.getByRole('button', { name: /prove ownership & save/i }));

    await waitFor(() => expect(publishValidatorProfile).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await screen.findByText(/published by the profile service/i);
  });

  it('refuses a signature made by a key that is not on the owner account', async () => {
    const { readOnlyNear } = await import('@/lib/validators');
    vi.mocked(readOnlyNear.getAccessKey).mockResolvedValueOnce(undefined as never);
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);

    await user.click(screen.getByRole('button', { name: /prove ownership & save/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/did not verify/i);
    expect(publishValidatorProfile).not.toHaveBeenCalled();
  });

  it('names the gallery row whose URL is not HTTPS', async () => {
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);

    await user.click(screen.getByRole('button', { name: /add media/i }));
    await user.type(screen.getByLabelText('Profile media URL 2'), 'http://insecure.example/a.png');
    await user.click(screen.getByRole('button', { name: /prove ownership & save/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Media 2 must use an HTTPS URL/);
    expect(publishValidatorProfile).not.toHaveBeenCalled();
  });
});

describe('OwnerStudio form defaults', () => {
  // These used to be pre-filled values, so an owner who left them alone
  // published "Tell delegators what makes your pool worth a right swipe." as
  // their public tagline.
  it('prompts for the headline and tagline instead of pre-filling them', async () => {
    await open();

    const tagline = screen.getByPlaceholderText('What makes your pool worth a right swipe?');
    expect(tagline).toHaveValue('');
    expect(screen.getByPlaceholderText('The independent operator')).toHaveValue('');
  });
});

describe('OwnerStudio uploads', () => {
  it('leaves the row a photo when the video upload is rejected', async () => {
    vi.mocked(uploadProfileMedia).mockRejectedValue(new Error('Unsupported file type (validated by content, not by filename).'));
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);

    const url = screen.getByLabelText('Profile media URL 1');
    await user.type(url, 'https://cdn.example/photo.png');
    // Fired directly rather than through `user.upload`, which honours the
    // input's `accept` filter. A real file dialog does not: "All files" is one
    // dropdown away, which is exactly how a video reaches a Photo row.
    fireEvent.change(screen.getByLabelText('Upload media 1'), {
      target: { files: [new File([new Uint8Array(4)], 'clip.mp4', { type: 'video/mp4' })] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/validated by content/);
    // The URL is still the photo, so the row must still say Photo. Flipping it
    // to Video here published a video-typed PNG that rendered as a dead player.
    expect(screen.getByRole('button', { name: /photo/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /video/i })).toHaveAttribute('aria-pressed', 'false');
    expect(url).toHaveValue('https://cdn.example/photo.png');
  });

  // `hidden` takes the input out of the tab order, and a <label> is never
  // focusable, so the upload button could not be reached without a mouse.
  it('keeps the file input focusable', async () => {
    await open();

    const input = screen.getByLabelText('Upload media 1');
    expect(input).not.toHaveAttribute('hidden');
    input.focus();
    expect(input).toHaveFocus();
  });
});

describe('OwnerStudio when the profile service is unreachable', () => {
  it('says the reach numbers are unavailable rather than reporting no visits', async () => {
    vi.mocked(fetchProfileEventTotals).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await openAndCheck(user);

    expect(await screen.findByText(/Reach numbers are unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No reach numbers yet/)).not.toBeInTheDocument();
  });

  // The dangerous one: an unreadable profile looks exactly like a pool that has
  // never published, so the owner retypes from scratch and replaces a live
  // profile they were never shown.
  it('warns that an already-published profile could not be loaded', async () => {
    vi.mocked(loadPublishedProfiles).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await openAndCheck(user);

    expect(await screen.findByText(/was not loaded/)).toBeInTheDocument();
  });
});

describe('OwnerStudio pool check errors', () => {
  it('explains an account that has no contract instead of quoting the runtime', async () => {
    vi.mocked(getPoolOwner).mockRejectedValue(new Error(
      'Contract call failed: me.tg.get_owner_id - wasm execution failed with error: CompilationError(CodeDoesNotExist { account_id: "me.tg" })',
    ));
    const user = userEvent.setup();
    await openAndCheck(user, 'me.tg');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/has no contract deployed, so it is not a staking pool/);
    expect(alert).not.toHaveTextContent(/CompilationError/);
  });

  it('explains a contract that is not a staking pool', async () => {
    vi.mocked(getPoolOwner).mockRejectedValue(new Error(
      'Contract call failed: aurora.near.get_owner_id - wasm execution failed with error: MethodResolveError(MethodNotFound)',
    ));
    const user = userEvent.setup();
    await openAndCheck(user, 'aurora.near');

    expect(await screen.findByRole('alert')).toHaveTextContent(/no get_owner_id method/);
  });

  it('still asks for a complete account when the id has no dot', async () => {
    const user = userEvent.setup();
    await openAndCheck(user, 'zola');

    expect(await screen.findByRole('alert')).toHaveTextContent(/Enter a complete pool account/);
    expect(getPoolOwner).not.toHaveBeenCalled();
  });
});
