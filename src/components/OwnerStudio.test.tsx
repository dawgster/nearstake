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

function open() {
  render(<OwnerStudio onBack={() => undefined} onSaved={() => undefined} />);
}

async function openAndCheck(user: ReturnType<typeof userEvent.setup>, pool = POOL) {
  open();
  await user.type(screen.getByPlaceholderText('your-pool.poolv1.near'), pool);
  await user.click(screen.getByRole('button', { name: /check pool owner/i }));
}

/** The gallery in document order: what the owner has actually arranged. */
const galleryUrls = () => screen.getAllByLabelText(/^Profile media URL/).map((input) => (input as HTMLInputElement).value);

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
  it('prompts for the headline and tagline instead of pre-filling them', () => {
    open();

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
  it('keeps the file input focusable', () => {
    open();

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

describe('OwnerStudio gallery ordering', () => {
  /** Fills row 1 and adds a row per extra URL, so the gallery reads top to bottom. */
  async function fillGallery(user: ReturnType<typeof userEvent.setup>, urls: string[]) {
    for (const [index, url] of urls.entries()) {
      if (index > 0) await user.click(screen.getByRole('button', { name: /add media/i }));
      await user.type(screen.getByLabelText(`Profile media URL ${index + 1}`), url);
    }
  }

  it('moves an item earlier and carries its URL with it', async () => {
    const user = userEvent.setup();
    open();
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png', 'https://c.example/3.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 3 earlier' }));

    expect(galleryUrls()).toEqual(['https://a.example/1.png', 'https://c.example/3.png', 'https://b.example/2.png']);
  });

  it('moves an item later', async () => {
    const user = userEvent.setup();
    open();
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 1 later' }));

    expect(galleryUrls()).toEqual(['https://b.example/2.png', 'https://a.example/1.png']);
  });

  it('cannot move the first item earlier or the last item later', async () => {
    const user = userEvent.setup();
    open();
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    expect(screen.getByRole('button', { name: 'Move media 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move media 2 later' })).toBeDisabled();
  });

  // Position one is the cover on the swipe card, so the order the owner arranges
  // is the order that has to reach the signed payload.
  it('publishes the gallery in the order shown', async () => {
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 2 earlier' }));
    await user.click(screen.getByRole('button', { name: /prove ownership & save/i }));

    await waitFor(() => expect(publishValidatorProfile).toHaveBeenCalledTimes(1));
    const { profile, message } = vi.mocked(publishValidatorProfile).mock.calls[0][0];
    expect(profile.media?.map((item) => item.url)).toEqual(['https://b.example/2.png', 'https://a.example/1.png']);
    expect(profile.mediaUrl).toBe('https://b.example/2.png');
    // The signature covers the payload, so the order has to be inside it too.
    expect(JSON.parse(message).profile.media[0].url).toBe('https://b.example/2.png');
  });

  // Focus used to land back at the top of the document, because the pressed
  // button either moved with the row or was disabled out from under it.
  it('keeps focus on the item that was moved', async () => {
    const user = userEvent.setup();
    open();
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 2 earlier' }));

    // The row is position 1 now, so its "earlier" button is disabled and focus
    // falls through to the one control that still applies to it.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move media 1 later' })).toHaveFocus());
  });
});

describe('OwnerStudio gallery deletion', () => {
  it('removes the row it was asked to remove', async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://a.example/1.png');
    await user.click(screen.getByRole('button', { name: /add media/i }));
    await user.type(screen.getByLabelText('Profile media URL 2'), 'https://b.example/2.png');

    await user.click(screen.getByRole('button', { name: 'Remove media 1' }));

    expect(galleryUrls()).toEqual(['https://b.example/2.png']);
  });

  // The old gallery hid the remove button on the last remaining row, so a single
  // wrong photo could be edited but never taken off the profile.
  it('removes the last remaining item and offers an empty gallery', async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://a.example/1.png');

    await user.click(screen.getByRole('button', { name: 'Remove media 1' }));

    expect(screen.queryAllByLabelText(/^Profile media URL/)).toHaveLength(0);
    expect(screen.getByText(/No media yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add media/i })).toBeEnabled();
  });

  it('stops offering new slots at six', async () => {
    const user = userEvent.setup();
    open();
    for (let added = 1; added < 6; added += 1) await user.click(screen.getByRole('button', { name: /add media/i }));

    expect(screen.getAllByLabelText(/^Profile media URL/)).toHaveLength(6);
    expect(screen.queryByRole('button', { name: /add media/i })).not.toBeInTheDocument();
  });
});

describe('OwnerStudio as a page', () => {
  it('is a page with a way back, not a dialog over the deck', async () => {
    const onBack = vi.fn();
    const user = userEvent.setup();
    render(<OwnerStudio onBack={onBack} onSaved={() => undefined} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /back to discovery/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
