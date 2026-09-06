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
  // The account field's suggestions. Empty here: these tests type ids in full,
  // and the field is free text with or without a list behind it.
  fetchPoolAccountIds: vi.fn(async () => []),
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

vi.mock('@/lib/localMedia', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/localMedia')>()),
  putLocalMedia: vi.fn(async () => 'idb://local'),
}));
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

/** Check the pool, then sign for the editor — the state most tests start from. */
async function openEditor(user: ReturnType<typeof userEvent.setup>, pool = POOL) {
  await openAndCheck(user, pool);
  await screen.findByText(OWNER);
  await user.click(screen.getByRole('button', { name: /sign to open the editor/i }));
  await screen.findByText(/Profile gallery/i);
}

/**
 * The gallery in document order: what the owner has actually arranged. An
 * uploaded row shows a chip rather than an editable field, and keeps its URL in
 * the title — the same place a curious owner would find it.
 */
const galleryUrls = () => Array.from(document.querySelectorAll('.media-row')).map((row) => {
  const input = row.querySelector<HTMLInputElement>('input[aria-label^="Profile media URL"]');
  return input ? input.value : row.querySelector('.media-uploaded')?.getAttribute('title') ?? '';
});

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
  vi.mocked(uploadProfileMedia).mockImplementation(async (file) =>
    ({ url: `https://cdn.example/${file.name}`, kind: file.type.startsWith('video') ? 'video' : 'image', sizeBytes: file.size }));
});

describe('OwnerStudio publication', () => {
  // The regression that made the studio useless in production: near-kit's
  // default nonce rule rejected every signature made against a service-issued
  // nonce, and the studio blamed the owner's full-access keys for it. Nothing
  // was ever published.
  it('publishes a profile signed against a service nonce that carries no timestamp', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    await user.click(screen.getByRole('button', { name: /sign and publish changes/i }));

    await waitFor(() => expect(publishValidatorProfile).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await screen.findByText(/published by the profile service/i);
  });

  it('refuses a signature made by a key that is not on the owner account', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    // Only the publishing signature is aimed at: the unlock has already used
    // this same check to open the editor.
    const { readOnlyNear } = await import('@/lib/validators');
    vi.mocked(readOnlyNear.getAccessKey).mockResolvedValueOnce(undefined as never);

    await user.click(screen.getByRole('button', { name: /sign and publish changes/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/did not verify/i);
    expect(publishValidatorProfile).not.toHaveBeenCalled();
  });

  it('names the gallery row whose URL is not HTTPS', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    await user.click(screen.getByRole('button', { name: /add media/i }));
    await user.type(screen.getByLabelText('Profile media URL 2'), 'http://insecure.example/a.png');
    await user.click(screen.getByRole('button', { name: /sign and publish changes/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Media 2 must use an HTTPS URL/);
    expect(publishValidatorProfile).not.toHaveBeenCalled();
  });
});

describe('OwnerStudio form defaults', () => {
  // These used to be pre-filled values, so an owner who left them alone
  // published "Tell delegators what makes your pool worth a right swipe." as
  // their public tagline.
  it('prompts for the headline and tagline instead of pre-filling them', async () => {
    await openEditor(userEvent.setup());

    const tagline = screen.getByPlaceholderText('What makes your pool worth a right swipe?');
    expect(tagline).toHaveValue('');
    expect(screen.getByPlaceholderText('The independent operator')).toHaveValue('');
  });
});

describe('OwnerStudio uploads', () => {
  it('leaves the row a photo when the video upload is rejected', async () => {
    vi.mocked(uploadProfileMedia).mockRejectedValue(new Error('Unsupported file type (validated by content, not by filename).'));
    const user = userEvent.setup();
    await openEditor(user);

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
    await openEditor(userEvent.setup());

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
    await openEditor(user);

    expect(await screen.findByText(/Reach numbers are unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No reach numbers yet/)).not.toBeInTheDocument();
  });

  // The dangerous one: an unreadable profile looks exactly like a pool that has
  // never published, so the owner retypes from scratch and replaces a live
  // profile they were never shown.
  it('warns that an already-published profile could not be loaded', async () => {
    vi.mocked(loadPublishedProfiles).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await openEditor(user);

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
    await openEditor(user);
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png', 'https://c.example/3.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 3 earlier' }));

    expect(galleryUrls()).toEqual(['https://a.example/1.png', 'https://c.example/3.png', 'https://b.example/2.png']);
  });

  it('moves an item later', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 1 later' }));

    expect(galleryUrls()).toEqual(['https://b.example/2.png', 'https://a.example/1.png']);
  });

  it('cannot move the first item earlier or the last item later', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    expect(screen.getByRole('button', { name: 'Move media 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move media 2 later' })).toBeDisabled();
  });

  // Position one is the cover on the swipe card, so the order the owner arranges
  // is the order that has to reach the signed payload.
  it('publishes the gallery in the order shown', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    await fillGallery(user, ['https://a.example/1.png', 'https://b.example/2.png']);

    await user.click(screen.getByRole('button', { name: 'Move media 2 earlier' }));
    await user.click(screen.getByRole('button', { name: /sign and publish changes/i }));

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
    await openEditor(user);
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
    await openEditor(user);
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
    await openEditor(user);
    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://a.example/1.png');

    await user.click(screen.getByRole('button', { name: 'Remove media 1' }));

    expect(screen.queryAllByLabelText(/^Profile media URL/)).toHaveLength(0);
    expect(screen.getByText(/No media yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add media/i })).toBeEnabled();
  });

  it('stops offering new slots at six', async () => {
    const user = userEvent.setup();
    await openEditor(user);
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

/**
 * jsdom has no DataTransfer, and the studio reads `types` to tell a file drag
 * from a row drag. This is the smallest thing that behaves like one.
 */
function dataTransfer({ files = [] as File[], row }: { files?: File[]; row?: number } = {}) {
  const data = new Map<string, string>();
  if (row !== undefined) data.set('application/x-nearstake-media-row', String(row));
  return {
    files,
    // A getter, not a snapshot: `dragstart` calls `setData`, and every handler
    // after it decides what the drag is by reading `types`.
    get types() { return [...(files.length ? ['Files'] : []), ...data.keys()]; },
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => { data.set(type, value); },
    setDragImage: () => undefined,
    dropEffect: 'none',
    effectAllowed: 'none',
  } as unknown as DataTransfer;
}

const png = (name: string) => new File([new Uint8Array(8)], name, { type: 'image/png' });
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('.media-row'));

/**
 * `fireEvent.dragOver` builds a plain Event in jsdom, which drops `clientY` —
 * and the pointer's height inside the row is what decides whether the drop lands
 * before it or after. A MouseEvent carries the coordinate properly.
 */
function dragOverAt(row: HTMLElement, transfer: DataTransfer, clientY: number) {
  const event = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  fireEvent(row, event);
}

/** jsdom measures everything as zero, so give the rows a real box to aim at. */
function stubRowBoxes() {
  rows().forEach((row, index) => {
    row.getBoundingClientRect = () => ({
      top: index * 100, bottom: index * 100 + 100, height: 100,
      left: 0, right: 0, width: 0, x: 0, y: index * 100, toJSON: () => undefined,
    }) as DOMRect;
  });
}

describe('OwnerStudio drag and drop uploads', () => {
  it('uploads files dropped on the gallery', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    fireEvent.drop(screen.getByTestId('gallery'), { dataTransfer: dataTransfer({ files: [png('one.png'), png('two.png')] }) });

    // Trailing empty slot: the gallery tops itself up after an upload.
    await waitFor(() => expect(galleryUrls()).toEqual(['https://cdn.example/one.png', 'https://cdn.example/two.png', '']));
  });

  // The first file lands in the empty starting row rather than pushing it down.
  it('fills empty slots before appending new ones', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://kept.example/a.png');
    await user.click(screen.getByRole('button', { name: /add media/i }));

    fireEvent.drop(screen.getByTestId('gallery'), { dataTransfer: dataTransfer({ files: [png('dropped.png')] }) });

    await waitFor(() => expect(galleryUrls()).toEqual(['https://kept.example/a.png', 'https://cdn.example/dropped.png', '']));
  });

  it('replaces the row a file is dropped on', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://old.example/a.png');
    await user.click(screen.getByRole('button', { name: /add media/i }));
    await user.type(screen.getByLabelText('Profile media URL 2'), 'https://kept.example/b.png');

    fireEvent.drop(rows()[0], { dataTransfer: dataTransfer({ files: [png('new.png')] }) });

    await waitFor(() => expect(galleryUrls()).toEqual(['https://cdn.example/new.png', 'https://kept.example/b.png', '']));
  });

  it('takes what fits and says how many were left out', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    fireEvent.drop(screen.getByTestId('gallery'), {
      dataTransfer: dataTransfer({ files: Array.from({ length: 8 }, (_, index) => png(`f${index}.png`)) }),
    });

    await waitFor(() => expect(galleryUrls()).toHaveLength(6));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Only 6 of 8 files fit/);
  });
});

describe('OwnerStudio drag and drop ordering', () => {
  async function threeRows(user: ReturnType<typeof userEvent.setup>) {
    await openEditor(user);
    for (const [index, url] of ['https://a.example/1.png', 'https://b.example/2.png', 'https://c.example/3.png'].entries()) {
      if (index > 0) await user.click(screen.getByRole('button', { name: /add media/i }));
      await user.type(screen.getByLabelText(`Profile media URL ${index + 1}`), url);
    }
    stubRowBoxes();
  }

  it('drops a row in front of the one it is released on', async () => {
    const user = userEvent.setup();
    await threeRows(user);
    const transfer = dataTransfer();

    fireEvent.dragStart(rows()[2].querySelector('.media-grip')!, { dataTransfer: transfer });
    // Above the first row's midpoint: insert before it.
    dragOverAt(rows()[0], transfer, 20);
    fireEvent.drop(rows()[0], { dataTransfer: transfer });

    expect(galleryUrls()).toEqual(['https://c.example/3.png', 'https://a.example/1.png', 'https://b.example/2.png']);
  });

  it('drops a row after the one it is released on when released past its middle', async () => {
    const user = userEvent.setup();
    await threeRows(user);
    const transfer = dataTransfer();

    fireEvent.dragStart(rows()[0].querySelector('.media-grip')!, { dataTransfer: transfer });
    // Row 3 spans 200-300, so 280 is past its midpoint: land at the end.
    dragOverAt(rows()[2], transfer, 280);
    fireEvent.drop(rows()[2], { dataTransfer: transfer });

    expect(galleryUrls()).toEqual(['https://b.example/2.png', 'https://c.example/3.png', 'https://a.example/1.png']);
  });

  it('leaves the order alone when a row is dropped back where it started', async () => {
    const user = userEvent.setup();
    await threeRows(user);
    const transfer = dataTransfer();

    fireEvent.dragStart(rows()[1].querySelector('.media-grip')!, { dataTransfer: transfer });
    dragOverAt(rows()[1], transfer, 120);
    fireEvent.drop(rows()[1], { dataTransfer: transfer });

    expect(galleryUrls()).toEqual(['https://a.example/1.png', 'https://b.example/2.png', 'https://c.example/3.png']);
  });

  it('shows where the row would land while it is being dragged', async () => {
    const user = userEvent.setup();
    await threeRows(user);
    const transfer = dataTransfer();

    fireEvent.dragStart(rows()[2].querySelector('.media-grip')!, { dataTransfer: transfer });
    expect(rows()[2]).toHaveClass('dragging');

    dragOverAt(rows()[0], transfer, 20);
    expect(rows()[0]).toHaveClass('drop-before');

    // Past the last row's midpoint the marker moves to its trailing edge.
    dragOverAt(rows()[2], transfer, 280);
    expect(rows()[2]).toHaveClass('drop-after');

    fireEvent.dragEnd(rows()[2].querySelector('.media-grip')!, { dataTransfer: transfer });
    expect(document.querySelectorAll('.media-row.dragging, .media-row.drop-before, .media-row.drop-after')).toHaveLength(0);
  });

  // Both gestures land on the same elements and mean opposite things.
  it('does not reorder when the drag is carrying files', async () => {
    const user = userEvent.setup();
    await threeRows(user);

    dragOverAt(rows()[0], dataTransfer({ files: [png('x.png')] }), 20);

    expect(document.querySelectorAll('.media-row.drop-before')).toHaveLength(0);
    expect(galleryUrls()).toEqual(['https://a.example/1.png', 'https://b.example/2.png', 'https://c.example/3.png']);
  });
});

describe('OwnerStudio editor access', () => {
  // The editor used to be open to anyone who typed a pool id, and the proof came
  // only at the very end — after the whole form had been retyped from scratch.
  it('keeps the editor shut until the owner signs for it', async () => {
    const user = userEvent.setup();
    await openAndCheck(user);
    await screen.findByText(OWNER);

    expect(screen.queryByText(/Profile gallery/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign and publish changes/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /sign to open the editor/i }));

    expect(await screen.findByText(/Profile gallery/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign and publish changes/i })).toBeInTheDocument();
  });

  it('opens on the published profile, ready to change', async () => {
    vi.mocked(loadPublishedProfiles).mockResolvedValue({
      [POOL]: {
        poolId: POOL, ownerId: OWNER, title: 'Zola runs the node', tagline: 'No drama.', bio: 'A bio', funFact: 'A fact',
        mediaUrl: 'https://cdn.example/a.png', mediaKind: 'image',
        media: [{ kind: 'image', url: 'https://cdn.example/a.png' }],
        signature: 's', publicKey: 'k', verifiedAt: '', publication: 'remote',
      },
    });
    const user = userEvent.setup();
    await openEditor(user);

    expect(screen.getByPlaceholderText('The independent operator')).toHaveValue('Zola runs the node');
    expect(galleryUrls()).toEqual(['https://cdn.example/a.png']);
    expect(screen.getByText(/Change anything below/)).toBeInTheDocument();
  });

  // Two distinct intents, so neither signature can stand in for the other.
  it('signs a different message to open the editor than to publish', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    const wallet = mockWallet.mock.results[0].value;

    await user.click(screen.getByRole('button', { name: /sign and publish changes/i }));
    await waitFor(() => expect(publishValidatorProfile).toHaveBeenCalled());

    const actions = wallet.signNEP413Message.mock.calls.map((call: [{ message: string }]) => JSON.parse(call[0].message).action);
    expect(actions).toEqual(['nearstake.validator-profile.unlock.v1', 'nearstake.validator-profile.claim.v1']);
  });

  it('locks again when a different pool is checked', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    await user.clear(screen.getByPlaceholderText('your-pool.poolv1.near'));
    await user.type(screen.getByPlaceholderText('your-pool.poolv1.near'), 'other.poolv1.near');
    await user.click(screen.getByRole('button', { name: /check pool owner/i }));

    expect(await screen.findByRole('button', { name: /sign to open the editor/i })).toBeInTheDocument();
    expect(screen.queryByText(/Profile gallery/i)).not.toBeInTheDocument();
  });
});

describe('OwnerStudio uploaded media', () => {
  // api.nearstake.date/media/<uuid> is the service's address, not the owner's.
  it('names an uploaded file instead of showing the service URL', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    fireEvent.drop(screen.getByTestId('gallery'), { dataTransfer: dataTransfer({ files: [png('holiday.png')] }) });

    await screen.findByText('Uploaded photo');
    expect(screen.queryByDisplayValue('https://cdn.example/holiday.png')).not.toBeInTheDocument();
    // Still reachable for anyone who wants it, just not presented as a field.
    expect(screen.getByTitle('https://cdn.example/holiday.png')).toBeInTheDocument();
  });

  it('leaves a pasted link editable', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    await user.type(screen.getByLabelText('Profile media URL 1'), 'https://mine.example/a.png');

    expect(screen.getByLabelText('Profile media URL 1')).toHaveValue('https://mine.example/a.png');
    expect(screen.queryByText('Uploaded photo')).not.toBeInTheDocument();
  });

  it('leaves an empty slot ready after an upload', async () => {
    const user = userEvent.setup();
    await openEditor(user);
    expect(galleryUrls()).toHaveLength(1);

    fireEvent.drop(screen.getByTestId('gallery'), { dataTransfer: dataTransfer({ files: [png('one.png')] }) });

    await waitFor(() => expect(galleryUrls()).toEqual(['https://cdn.example/one.png', '']));
  });

  it('does not add a slot past the six-item ceiling', async () => {
    const user = userEvent.setup();
    await openEditor(user);

    fireEvent.drop(screen.getByTestId('gallery'), {
      dataTransfer: dataTransfer({ files: Array.from({ length: 6 }, (_, index) => png(`f${index}.png`)) }),
    });

    await waitFor(() => expect(galleryUrls()).toHaveLength(6));
    expect(galleryUrls().every((url) => url)).toBe(true);
  });
});
