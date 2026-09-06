import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, Camera, Check, ChevronDown, ChevronUp, CircleAlert, Copy, GripVertical, ImagePlus, LoaderCircle, Plus, ShieldCheck, Trash2, Upload, Video } from 'lucide-react';
import { verifyNep413Signature } from 'near-kit';
import { useNearWallet } from 'near-connect-hooks';
import { useDisplayableMediaUrl } from '@/hooks/useDisplayableMediaUrl';
import { fetchProfileEventTotals, type ProfileEventDay, type ProfileEventTotals } from '@/lib/profileAnalytics';
import { loadPublishedProfiles, MAX_URL_LENGTH, profileServiceConfigured, publishValidatorProfile, requestProfileNonce, type ProfileNonceChallenge } from '@/lib/profileRepository';
import { isLocalMediaUrl, putLocalMedia } from '@/lib/localMedia';
import { uploadProfileMedia, validateMediaFile } from '@/lib/mediaUpload';
import { PROFILE_API_BASE_URL } from '@/config';
import { fetchPoolAccountIds, getPoolOwner, readOnlyNear } from '@/lib/validators';
import { PoolAutocomplete } from '@/components/PoolAutocomplete';
import type { ProfileMedia, SavedValidatorProfile } from '@/types';

interface OwnerStudioProps {
  onBack: () => void;
  onSaved: (profile: SavedValidatorProfile) => void;
}

const MAX_MEDIA = 6;

/**
 * Marks an internal row drag so the gallery can tell one apart from a file
 * dragged in from the desktop. Both land on the same elements and mean opposite
 * things — reorder versus upload — and `dataTransfer` will not reveal a file's
 * contents until it is dropped, but it always lists its types.
 */
const ROW_DRAG_TYPE = 'application/x-nearstake-media-row';
const DROP_AT_END = 'end';

const dragCarriesFiles = (transfer: DataTransfer | null) => Boolean(transfer && Array.from(transfer.types).includes('Files'));
const dragCarriesRow = (transfer: DataTransfer | null) => Boolean(transfer && Array.from(transfer.types).includes(ROW_DRAG_TYPE));

// Every field starts empty and prompts through its placeholder. They used to be
// pre-filled *values*, so an owner who edited the rest of the form published
// "Tell delegators what makes your pool worth a right swipe." as their public
// tagline. A blank field is not a hole: `toProfile` falls back to the generated
// copy in `data/profileCopy` for anything the owner leaves empty.
const initialFields = {
  title: '',
  tagline: '',
  bio: '',
  funFact: '',
};

/**
 * Turns an RPC failure into something a pool operator can act on. `getPoolOwner`
 * rejects with whatever the node said, which is Rust: entering your own account
 * id instead of your pool's produced "wasm execution failed with error:
 * CompilationError(CodeDoesNotExist { account_id: … })".
 */
function poolCheckMessage(error: unknown, poolId: string) {
  const raw = error instanceof Error ? error.message : '';
  if (/does not exist/i.test(raw)) return `${poolId} does not exist on mainnet. Check the spelling.`;
  if (/CodeDoesNotExist/i.test(raw)) return `${poolId} has no contract deployed, so it is not a staking pool. Enter the pool account itself, such as your-pool.poolv1.near, rather than the account that owns it.`;
  if (/MethodNotFound|MethodResolveError/i.test(raw)) return `${poolId} is a contract, but it has no get_owner_id method, so it is not a standard staking pool.`;
  if (/timed out|timeout/i.test(raw)) return `Reading ${poolId} timed out. Mainnet may be busy — try again in a moment.`;
  return `Could not read ${poolId} as a staking pool contract.`;
}

// Rows carry a stable id so switching a row between Photo and Video does not
// change its React key, remount the field and drop the user's focus mid-entry.
// `source` separates a file this owner uploaded from a URL they pasted: an
// uploaded file's address is ours, and showing `api.nearstake.date/media/<uuid>`
// in an editable field invites the owner to fix something that is not broken.
interface MediaRow extends ProfileMedia {
  id: number;
  source: 'upload' | 'url';
}

let mediaRowId = 0;
const newMediaRow = (media: ProfileMedia = { kind: 'image', url: '' }, source: MediaRow['source'] = 'url'): MediaRow => {
  mediaRowId += 1;
  return { ...media, id: mediaRowId, source };
};

/**
 * Where a URL on an already-published profile came from. Only the two schemes
 * this app issues count as uploads; anything else is the owner's own link and
 * stays editable.
 */
function mediaSourceOf(url: string): MediaRow['source'] {
  if (isLocalMediaUrl(url)) return 'upload';
  return PROFILE_API_BASE_URL && url.startsWith(`${PROFILE_API_BASE_URL}/media/`) ? 'upload' : 'url';
}

export function OwnerStudio({ onBack, onSaved }: OwnerStudioProps) {
  const { signedAccountId, signIn, signNEP413Message } = useNearWallet();
  const [poolId, setPoolId] = useState('');
  // Suggestions for the account field. Failure is silent by design: the field is
  // free text either way, so a list that never arrives costs nothing.
  const [poolOptions, setPoolOptions] = useState<string[]>([]);
  const [ownerId, setOwnerId] = useState('');
  // Reading the owner is not the same as being the owner. The check used to
  // report "ON-CHAIN OWNER x" on a green success panel and leave the save
  // button live no matter who was connected, so the only way to discover you
  // were on the wrong account was to fill in the whole form and have the
  // signature rejected at the very end.
  const [fields, setFields] = useState(initialFields);
  const [media, setMedia] = useState<MediaRow[]>(() => [newMediaRow()]);
  const [checking, setChecking] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [loadedExisting, setLoadedExisting] = useState(false);
  const [eventTotals, setEventTotals] = useState<ProfileEventTotals>();
  // Each of the three service reads below used to fail into a message that read
  // like a healthy empty state: "no reach numbers yet" for a service that never
  // answered, a form quietly showing defaults instead of the profile the owner
  // has already published, and an upload nonce "still loading" that never
  // arrives. Remember which ones failed so the studio can say so instead.
  const [serviceFailures, setServiceFailures] = useState({ reach: false, profile: false, nonce: false });
  // Session nonce for media uploads: issued with the ownership check, validated
  // (not consumed) by every upload, so each byte traces to a pool-bound intent.
  const [sessionNonce, setSessionNonce] = useState<ProfileNonceChallenge>();
  const [uploadingId, setUploadingId] = useState<number>();
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  // Reordering and deleting are keyboard operations as much as mouse ones, and
  // both are silent to a screen reader unless the result is announced.
  const [galleryNote, setGalleryNote] = useState('');
  const galleryRef = useRef<HTMLDivElement>(null);
  // Moving a row also moves the button that was pressed, and a row that lands at
  // either end has that button disabled out from under the focus. Naming the
  // control to focus after the list re-renders keeps the keyboard on the item it
  // is working with instead of dumping it back at the top of the page.
  const [focusAfterUpdate, setFocusAfterUpdate] = useState<string[]>();
  // Drag state. `draggingId` is the row being carried, `dropBeforeId` the row it
  // would land in front of (`END` past the last one). Both are pointer sugar on
  // top of the move buttons, which stay the keyboard path.
  const [draggingId, setDraggingId] = useState<number>();
  const [dropBeforeId, setDropBeforeId] = useState<number | typeof DROP_AT_END>();
  const [filesOver, setFilesOver] = useState(false);
  // The editor opens only after the owner signs for it. This is an affordance,
  // not a security boundary — the form is client-side either way, and the real
  // gate is the publication signature the service verifies. What it buys is
  // that the editor you land in is already yours: your published copy, your
  // gallery, ready to change, instead of a blank form that asks you to prove
  // yourself only once you have finished retyping everything.
  const [unlocked, setUnlocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const durableProfiles = profileServiceConfigured();
  const shareUrl = poolId && saved ? `${window.location.origin}/validator/${encodeURIComponent(poolId)}` : '';

  useEffect(() => {
    let cancelled = false;
    void fetchPoolAccountIds().then((ids) => {
      if (!cancelled) setPoolOptions(ids);
    });
    return () => { cancelled = true; };
  }, []);

  // A file dropped anywhere the studio does not handle would otherwise be opened
  // by the browser, replacing the page and every unsaved field on it. Swallow
  // those, but only while the studio is mounted.
  useEffect(() => {
    const swallow = (event: DragEvent) => {
      if (!dragCarriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.type === 'drop') setFilesOver(false);
    };
    window.addEventListener('dragover', swallow);
    window.addEventListener('drop', swallow);
    return () => {
      window.removeEventListener('dragover', swallow);
      window.removeEventListener('drop', swallow);
    };
  }, []);

  useEffect(() => {
    if (!focusAfterUpdate) return;
    for (const selector of focusAfterUpdate) {
      const control = galleryRef.current?.querySelector<HTMLButtonElement | HTMLInputElement>(selector);
      if (control && !control.disabled) {
        control.focus();
        break;
      }
    }
    setFocusAfterUpdate(undefined);
  }, [focusAfterUpdate, media]);

  /** Swaps a gallery item with its neighbour. Position 1 is the card's cover. */
  const moveMedia = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= media.length) return;
    const moved = media[index];
    setMedia((items) => {
      const next = [...items];
      next[index] = next[target];
      next[target] = moved;
      return next;
    });
    setGalleryNote(`Media moved from position ${index + 1} to position ${target + 1}.`);
    const wanted = delta === -1 ? 'up' : 'down';
    setFocusAfterUpdate([`[data-control="move-${wanted}-${moved.id}"]`, `[data-control="move-${wanted === 'up' ? 'down' : 'up'}-${moved.id}"]`]);
  };

  /** Drops `draggedId` in front of `beforeId`, or at the end. */
  const dropMediaBefore = (draggedId: number, beforeId: number | typeof DROP_AT_END) => {
    const from = media.findIndex((item) => item.id === draggedId);
    if (from < 0) return;
    const rest = media.filter((item) => item.id !== draggedId);
    const at = beforeId === DROP_AT_END ? rest.length : rest.findIndex((item) => item.id === beforeId);
    if (at < 0) return;
    if (at === from) return;
    setMedia([...rest.slice(0, at), media[from], ...rest.slice(at)]);
    setGalleryNote(`Media moved from position ${from + 1} to position ${at + 1}.`);
    setFocusAfterUpdate([`[data-control="move-down-${draggedId}"]`, `[data-control="move-up-${draggedId}"]`]);
  };

  const endRowDrag = () => {
    setDraggingId(undefined);
    setDropBeforeId(undefined);
  };

  const removeMedia = (index: number) => {
    const survivor = media[index + 1] ?? media[index - 1];
    setMedia((items) => items.filter((_, itemIndex) => itemIndex !== index));
    setGalleryNote(`Media ${index + 1} removed. ${media.length - 1} left.`);
    setFocusAfterUpdate([`[data-control="remove-${survivor?.id}"]`, '[data-control="add-media"]']);
  };

  const addMedia = () => {
    const row = newMediaRow();
    setMedia((items) => [...items, row]);
    setGalleryNote(`Media slot ${media.length + 1} added.`);
    setFocusAfterUpdate([`[data-control="url-${row.id}"]`]);
  };

  const copyShareLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      window.open(shareUrl, '_blank');
      return;
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 2_000);
  };

  /**
   * Uploads into a row addressed by its stable id, never by its index. An upload
   * is a network round trip, and the gallery can be reordered or have rows
   * removed while one is in flight — with an index, the finished file would land
   * on whichever row happens to sit at that position when it returns.
   */
  const handleMediaFile = async (rowId: number, file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    const writeRow = (patch: Partial<MediaRow>) =>
      setMedia((items) => items.map((entry) => (entry.id === rowId ? { ...entry, ...patch } : entry)));
    try {
      if (!ownerId || !poolId) throw new Error('Check your pool first so the upload is attached to it.');
      // Deliberately not written to the row yet. Committing the kind here meant a
      // rejected video left the row typed Video while it still held the previous
      // photo's URL, and that mismatch was publishable: the gallery then rendered
      // an empty video player where the photo should be.
      const kind = validateMediaFile(file);

      // A finished upload leaves a fresh empty slot behind it, so adding a
      // second photo does not need a trip to "Add media" first.
      const topUpGallery = () => setMedia((items) => (
        items.length < MAX_MEDIA && items.every((entry) => entry.url.trim() || entry.id === rowId)
          ? [...items, newMediaRow()]
          : items
      ));

      if (profileServiceConfigured()) {
        if (!sessionNonce?.nonceId) {
          throw new Error(serviceFailures.nonce
            ? 'The profile service did not answer, so uploads are unavailable. Check the pool again once it is back, or paste an HTTPS URL instead.'
            : 'The upload nonce is still loading — try again in a moment, or check the pool again.');
        }
        setUploadingId(rowId);
        setUploadProgress(0);
        const uploaded = await uploadProfileMedia(file, poolId, { nonceId: sessionNonce.nonceId, nonceBase64: sessionNonce.nonceBase64 }, (fraction) => setUploadProgress(fraction));
        writeRow({ url: uploaded.url, kind: uploaded.kind, source: 'upload' });
      } else {
        // No service: the media lives in this browser next to the local profile.
        const url = await putLocalMedia(file, poolId);
        writeRow({ url, kind, source: 'upload' });
      }
      topUpGallery();
      return true;
    } catch (uploadFailure) {
      setUploadError(uploadFailure instanceof Error ? uploadFailure.message : 'The upload did not complete.');
      return false;
    } finally {
      setUploadingId(undefined);
      setUploadProgress(0);
    }
  };

  /**
   * Files dropped on the gallery, or on one row. Dropping on a row replaces that
   * row; dropping on the gallery fills the first empty slots and appends the
   * rest. Uploads run one at a time — there is a single progress readout, and
   * the service rate-limits uploads per pool.
   */
  const acceptDroppedFiles = async (files: File[], targetId?: number) => {
    if (!files.length) return;
    const empties = media.filter((item) => !item.url.trim() && item.id !== targetId);
    const room = MAX_MEDIA - media.length + empties.length + (targetId === undefined ? 0 : 1);
    const accepted = files.slice(0, Math.max(0, room));
    if (!accepted.length) {
      setUploadError(`The gallery is full at ${MAX_MEDIA} items. Remove one before adding another.`);
      return;
    }

    // Reserve every destination row up front so the gallery shows where the
    // files are going while they upload, rather than growing one at a time.
    const targets: number[] = [];
    const appended: MediaRow[] = [];
    for (const [index] of accepted.entries()) {
      if (index === 0 && targetId !== undefined) targets.push(targetId);
      else if (empties.length) targets.push(empties.shift()!.id);
      else {
        const row = newMediaRow();
        appended.push(row);
        targets.push(row.id);
      }
    }
    if (appended.length) setMedia((items) => [...items, ...appended]);
    setGalleryNote(accepted.length === 1 ? 'Uploading one file.' : `Uploading ${accepted.length} files.`);

    for (const [index, file] of accepted.entries()) {
      const ok = await handleMediaFile(targets[index], file);
      if (!ok) break;
    }
    if (files.length > accepted.length) {
      setUploadError(`Only ${accepted.length} of ${files.length} files fit — the gallery holds ${MAX_MEDIA}.`);
    }
  };

  const checkOwnership = async () => {
    const normalized = poolId.trim().toLowerCase();
    setChecking(true);
    setError('');
    setUploadError('');
    setSaved(false);
    setLoadedExisting(false);
    setEventTotals(undefined);
    setSessionNonce(undefined);
    setServiceFailures({ reach: false, profile: false, nonce: false });
    // Checking a different pool means the signature that opened the editor was
    // for a pool this is no longer about.
    setUnlocked(false);
    if (!normalized.includes('.')) {
      setOwnerId('');
      setError('Enter a complete pool account, such as your-pool.poolv1.near.');
      setChecking(false);
      return;
    }
    try {
      const owner = await getPoolOwner(normalized);
      setPoolId(normalized);
      setOwnerId(owner);

      // Reach data loads alongside the profile prefill; a failure just means
      // no numbers are shown, never a broken studio.
      if (durableProfiles) {
        void fetchProfileEventTotals(normalized).then(setEventTotals)
          .catch(() => setServiceFailures((failures) => ({ ...failures, reach: true })));
        // The session nonce gates media uploads; publish requests its own fresh one.
        void requestProfileNonce(normalized, owner).then(setSessionNonce)
          .catch(() => setServiceFailures((failures) => ({ ...failures, nonce: true })));
      }

      // Pre-fill from the published profile so an update is an edit rather than
      // retyping everything, including up to six media URLs. Raw local media
      // keys stay in the form; only the preview resolves them.
      const existing = await loadPublishedProfiles({ resolveLocalMedia: false })
        .then((profiles) => profiles[normalized])
        .catch(() => {
          // Falling back to an empty form silently is the dangerous case: it
          // looks exactly like a pool that has never published, so the owner
          // retypes from scratch without knowing their live profile exists.
          setServiceFailures((failures) => ({ ...failures, profile: true }));
          return undefined;
        });
      if (existing) {
        setFields({
          title: existing.title,
          tagline: existing.tagline,
          bio: existing.bio,
          funFact: existing.funFact,
        });
        const existingMedia = existing.media?.length
          ? existing.media
          : existing.mediaUrl ? [{ url: existing.mediaUrl, kind: existing.mediaKind }] : [];
        setMedia(existingMedia.length
          ? existingMedia.map((item) => newMediaRow(item, mediaSourceOf(item.url)))
          : [newMediaRow()]);
        setLoadedExisting(true);
      }
    } catch (ownershipError) {
      setOwnerId('');
      setError(poolCheckMessage(ownershipError, normalized));
    } finally {
      setChecking(false);
    }
  };

  const ownerMismatch = Boolean(ownerId && signedAccountId && signedAccountId !== ownerId);

  /**
   * Signs for access to the editor. A separate action from the message that
   * publishes: it names a different intent, so a signature collected for one can
   * never be replayed as the other, and it costs nothing on chain either way.
   */
  const unlockEditor = async () => {
    setError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (signedAccountId !== ownerId) {
      setError(`This pool is owned by ${ownerId}. Connect that account to edit its profile.`);
      return;
    }
    setUnlocking(true);
    try {
      const challenge = await requestProfileNonce(poolId, ownerId);
      const params = {
        message: JSON.stringify({ action: 'nearstake.validator-profile.unlock.v1', poolId, ownerId }),
        recipient: challenge.recipient,
        nonce: challenge.nonce,
      };
      const signature = await signNEP413Message(params);
      if (signature.accountId !== ownerId) throw new Error('The signing account did not match the on-chain pool owner.');
      const verified = await verifyNep413Signature(signature, params, { near: readOnlyNear, nonceValidation: 'none' });
      if (!verified) throw new Error(`This signature did not verify. ${signature.publicKey} must be a full-access key on ${ownerId}.`);
      setUnlocked(true);
    } catch (unlockError) {
      setError(unlockError instanceof Error ? unlockError.message : 'The editor was not unlocked.');
    } finally {
      setUnlocking(false);
    }
  };

  const proveAndSave = async () => {
    setError('');
    // A rejected upload from earlier in the session is history by the time the
    // owner presses save. Leaving it on screen put a red failure directly above
    // the green "published" banner.
    setUploadError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (signedAccountId !== ownerId) {
      setError(`This pool is owned by ${ownerId}. Connect that account to edit its profile.`);
      return;
    }
    // Row numbers, not just "a URL": the gallery holds up to six and the owner
    // otherwise has to guess which one the message is about.
    const filled = media
      .map((item, index) => ({ kind: item.kind, url: item.url.trim(), row: index + 1 }))
      .filter((item) => item.url);
    const profileMedia: ProfileMedia[] = filled.map(({ kind, url }) => ({ kind, url }));
    // Local `idb://` media is only meaningful without a profile service; the
    // durable service needs real HTTPS URLs it can serve to everyone.
    const invalidMedia = filled.find((item) => (item.url.startsWith('idb://') ? durableProfiles : !/^https:\/\//i.test(item.url)));
    if (invalidMedia) {
      setError(durableProfiles
        ? `Media ${invalidMedia.row} must use an HTTPS URL when the profile service is connected.`
        : `Media ${invalidMedia.row}: uploaded media only works in local profile mode. Paste an HTTPS URL for the durable service.`);
      return;
    }
    // Anything longer is dropped when the profile is read back, so it would
    // publish "successfully" and then render as an empty gallery.
    const overlongMedia = filled.find((item) => item.url.length > MAX_URL_LENGTH);
    if (overlongMedia) {
      setError(`Media ${overlongMedia.row} is ${overlongMedia.url.length} characters. URLs must be ${MAX_URL_LENGTH} characters or fewer.`);
      return;
    }

    setSigning(true);
    try {
      const challenge = await requestProfileNonce(poolId, ownerId);
      const message = JSON.stringify({
        action: 'nearstake.validator-profile.claim.v1',
        poolId,
        ownerId,
        profile: { ...fields, media: profileMedia },
      });
      const params = { message, recipient: challenge.recipient, nonce: challenge.nonce };
      const signature = await signNEP413Message(params);
      if (signature.accountId !== ownerId) throw new Error('The signing account did not match the on-chain pool owner.');
      // `nonceValidation: 'none'` because the nonce is not ours to interpret.
      // near-kit's default reads the first 8 bytes as a big-endian millisecond
      // timestamp and rejects anything outside a five-minute window — a
      // convention that only holds for nonces near-kit generated itself. The
      // profile service issues its own, and a random 32-byte nonce decodes to a
      // timestamp around 10^19 ms, so this call returned false for every profile
      // ever signed here and told the owner their access keys were at fault.
      //
      // Nothing is weakened by opting out: replay and expiry are the service's
      // job and it does them (single use, bound to this pool and owner,
      // `NONCE_TTL_MS`), and the server re-verifies the whole payload anyway.
      // What still runs below is the part this check exists for — that the
      // signature is valid over these exact bytes, and that the key is a
      // full-access key on the owner account.
      const verified = await verifyNep413Signature(signature, params, { near: readOnlyNear, nonceValidation: 'none' });
      if (!verified) throw new Error(`This signature did not verify. ${signature.publicKey} must be a full-access key on ${ownerId}, and the wallet must sign the exact profile shown here.`);

      const draft: SavedValidatorProfile = {
        poolId,
        ownerId,
        ...fields,
        mediaUrl: profileMedia[0]?.url || '',
        mediaKind: profileMedia[0]?.kind || 'image',
        media: profileMedia,
        signature: signature.signature,
        publicKey: signature.publicKey,
        verifiedAt: new Date().toISOString(),
      };
      const publication = await publishValidatorProfile({
        profile: draft,
        message,
        nonceBase64: challenge.nonceBase64,
        nonceId: challenge.nonceId,
        recipient: challenge.recipient,
      });
      onSaved(publication.profile);
      setSaved(true);
    } catch (proofError) {
      setError(proofError instanceof Error ? proofError.message : 'The ownership proof was not completed.');
    } finally {
      setSigning(false);
    }
  };

  return (
    <main className="studio-page">
      <div className="studio-header">
        <button className="text-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discovery</button>
        <div>
          <p className="kicker">For validator owners</p>
          <h1>Make your pool <em>impossible to forget.</em></h1>
          <p>We read your pool’s owner from mainnet, then ask that account to sign the exact profile payload.</p>
        </div>
        <div className="safety-badge"><ShieldCheck size={20} /><span><strong>Self-custodial</strong>NEP-413 signature, no gas, no transaction</span></div>
      </div>

      <div className="studio-layout">
        <aside className="studio-rail">
          <div className="proof-flow">
            <span>1</span><p><strong>Check pool</strong>Read <code>get_owner_id</code></p>
            <span>2</span><p><strong>Sign profile</strong>NEP-413, no gas</p>
            <span>3</span><p><strong>Publish</strong>Verified badge + media</p>
          </div>
          <p className="demo-note">{durableProfiles
            ? 'Durable profile service connected. The server issues one-time nonces and decides which signed profiles and media are published.'
            : 'Local profile mode: the ownership proof is verified, but the profile only exists in this browser. Configure VITE_PROFILE_API_BASE_URL for durable nonces, moderation, and publication.'}</p>
        </aside>

            <div className="studio-form">
              <label>Staking pool account<div className="inline-field">
                <PoolAutocomplete
                  value={poolId}
                  options={poolOptions}
                  placeholder="your-pool.poolv1.near"
                  aria-label="Staking pool account"
                  onChange={(next) => { setPoolId(next); setOwnerId(''); }}
                  onSubmit={() => void checkOwnership()}
                />
                <button type="button" onClick={() => void checkOwnership()} disabled={checking} aria-label="Check pool owner" aria-busy={checking}>{checking ? <LoaderCircle className="spin" size={16} /> : 'Check'}</button>
              </div></label>

              {ownerId && (ownerMismatch ? (
                <div className="owner-result mismatch">
                  <CircleAlert size={18} />
                  <span>Not your pool<strong>Owned by {ownerId}. Connect that account to edit this profile.</strong></span>
                </div>
              ) : (
                <div className="owner-result"><BadgeCheck size={18} /><span>On-chain owner<strong>{ownerId}</strong></span></div>
              ))}
              {error && <div className="studio-error" role="alert">{error}</div>}

              {ownerId && !ownerMismatch && !unlocked && (
                <div className="studio-unlock">
                  <p><strong>Sign in to your profile.</strong> One NEP-413 signature, no gas and no transaction, and the editor opens on whatever {poolId} has published — ready to change.</p>
                  <button className="primary-action" type="button" onClick={() => void unlockEditor()} disabled={unlocking}>
                    {unlocking ? <><LoaderCircle className="spin" size={18} /> Waiting for your wallet…</> : <><ShieldCheck size={18} /> {signedAccountId ? 'Sign to open the editor' : 'Connect owner wallet'}</>}
                  </button>
                </div>
              )}

              {unlocked && durableProfiles && ownerId && (
                <div className="owner-reach">
                  <span>Shared-profile reach</span>
                  {eventTotals ? (
                    <>
                      <p><strong>{eventTotals.viewCount}</strong> link views · <strong>{eventTotals.stakeCount}</strong> instant stakes</p>
                      {eventTotals.daily.length > 0 && <ReachChart daily={eventTotals.daily} />}
                    </>
                  ) : serviceFailures.reach ? (
                    <p>Reach numbers are unavailable — the profile service did not answer. This says nothing about your traffic.</p>
                  ) : (
                    <p>No reach numbers yet — they appear once the profile service has recorded visits.</p>
                  )}
                </div>
              )}
              {unlocked && loadedExisting && <p className="studio-loaded">Loaded this pool’s published profile. Change anything below, then sign once more to replace it.</p>}
              {unlocked && !loadedExisting && <p className="studio-loaded">{poolId} has nothing published yet. Fill this in and sign to put it live.</p>}
              {unlocked && serviceFailures.profile && (
                <p className="studio-loaded warning" role="status">Could not reach the profile service, so any profile you have already published was not loaded. Anything you sign now would replace it — wait until the service answers before saving.</p>
              )}

              {unlocked && (<>
              <div className="two-fields">
                <label>Profile headline<input value={fields.title} onChange={(event) => setFields({ ...fields, title: event.target.value })} placeholder="The independent operator" maxLength={54} /></label>
                <label>Short tagline<input value={fields.tagline} onChange={(event) => setFields({ ...fields, tagline: event.target.value })} placeholder="What makes your pool worth a right swipe?" maxLength={96} /></label>
              </div>
              <label>About the operation<textarea value={fields.bio} onChange={(event) => setFields({ ...fields, bio: event.target.value })} placeholder="Team, setup, values, community…" rows={3} maxLength={280} /></label>
              <label>One fun fact<input value={fields.funFact} onChange={(event) => setFields({ ...fields, funFact: event.target.value })} placeholder="Our failover node has a better sleep schedule than we do." maxLength={120} /></label>

              <div
                className={`gallery${filesOver ? ' files-over' : ''}${draggingId === undefined ? '' : ' rows-dragging'}`}
                ref={galleryRef}
                data-testid="gallery"
                onDragEnter={(event) => { if (dragCarriesFiles(event.dataTransfer)) setFilesOver(true); }}
                onDragOver={(event) => {
                  if (!dragCarriesFiles(event.dataTransfer)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                  setFilesOver(true);
                }}
                // `dragleave` fires for every child the pointer crosses, so only
                // the one that actually leaves the gallery counts.
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFilesOver(false); }}
                onDrop={(event) => {
                  if (!dragCarriesFiles(event.dataTransfer)) return;
                  event.preventDefault();
                  setFilesOver(false);
                  void acceptDroppedFiles(Array.from(event.dataTransfer.files));
                }}
              >
              <div className="gallery-heading">
                <div><span>Profile gallery</span><small>Up to {MAX_MEDIA} swipeable photos or videos. Drop files here to upload, drag a row by its handle to reorder. Position one is the cover.</small></div>
                {media.length < MAX_MEDIA && <button type="button" data-control="add-media" onClick={addMedia}><Plus size={14} /> Add media</button>}
              </div>
              <p className="visually-hidden" role="status" aria-live="polite">{galleryNote}</p>
              {media.length === 0 && (
                <p className="media-empty"><ImagePlus size={16} /> No media yet. Drop a photo or video here, or add a slot and paste an HTTPS URL. A profile without media still publishes — it just uses the generated card art.</p>
              )}
              <ol className="media-list">
                {media.map((item, index) => (
                  <li
                    className={`media-row${draggingId === item.id ? ' dragging' : ''}${dropBeforeId === item.id ? ' drop-before' : ''}${dropBeforeId === DROP_AT_END && index === media.length - 1 ? ' drop-after' : ''}`}
                    key={item.id}
                    onDragOver={(event) => {
                      if (dragCarriesFiles(event.dataTransfer)) return;
                      if (!dragCarriesRow(event.dataTransfer) || draggingId === undefined) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                      // Past the midpoint means "after this row", which is the
                      // same as "before the next one".
                      const box = event.currentTarget.getBoundingClientRect();
                      const after = event.clientY > box.top + box.height / 2;
                      setDropBeforeId(after ? (media[index + 1]?.id ?? DROP_AT_END) : item.id);
                    }}
                    onDrop={(event) => {
                      if (dragCarriesFiles(event.dataTransfer)) {
                        event.preventDefault();
                        event.stopPropagation();
                        setFilesOver(false);
                        void acceptDroppedFiles(Array.from(event.dataTransfer.files), item.id);
                        return;
                      }
                      if (!dragCarriesRow(event.dataTransfer)) return;
                      event.preventDefault();
                      const dragged = Number(event.dataTransfer.getData(ROW_DRAG_TYPE));
                      if (dragged && dropBeforeId !== undefined) dropMediaBefore(dragged, dropBeforeId);
                      endRowDrag();
                    }}
                  >
                    <div className="media-thumb">
                      {item.url && (item.url.startsWith('https://') || item.url.startsWith('idb://'))
                        ? <MediaPreview item={item} index={index} />
                        : <span className="media-thumb-empty">{index + 1}</span>}
                    </div>
                    <div className="media-row-body">
                      <div className="media-row-head">
                        {/*
                          Only the handle is draggable. Making the whole row
                          draggable would fight the text inputs inside it —
                          selecting a URL would start a reorder instead. The drag
                          image is still the whole row, so what moves under the
                          cursor is what the owner is rearranging.
                        */}
                        <span
                          className="media-grip"
                          draggable
                          aria-hidden="true"
                          data-control={`grip-${item.id}`}
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData(ROW_DRAG_TYPE, String(item.id));
                            const row = event.currentTarget.closest('.media-row');
                            if (row) event.dataTransfer.setDragImage?.(row, 20, 20);
                            setDraggingId(item.id);
                            // A row drag is not a file drag; drop the upload
                            // highlight if one was left showing.
                            setFilesOver(false);
                          }}
                          onDragEnd={endRowDrag}
                        ><GripVertical size={15} /></span>
                        <span className="media-position">{index === 0 ? 'Cover' : `Position ${index + 1}`}</span>
                        <div className="media-order">
                          <button type="button" data-control={`move-up-${item.id}`} disabled={index === 0} onClick={() => moveMedia(index, -1)} aria-label={`Move media ${index + 1} earlier`}><ChevronUp size={15} /></button>
                          <button type="button" data-control={`move-down-${item.id}`} disabled={index === media.length - 1} onClick={() => moveMedia(index, 1)} aria-label={`Move media ${index + 1} later`}><ChevronDown size={15} /></button>
                          <button className="remove-media" type="button" data-control={`remove-${item.id}`} onClick={() => removeMedia(index)} aria-label={`Remove media ${index + 1}`}><Trash2 size={15} /></button>
                        </div>
                      </div>
                    <div className="media-kind">
                      <button className={item.kind === 'image' ? 'active' : ''} type="button" aria-pressed={item.kind === 'image'} onClick={() => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, kind: 'image' } : entry))}><Camera size={15} /> Photo</button>
                      <button className={item.kind === 'video' ? 'active' : ''} type="button" aria-pressed={item.kind === 'video'} onClick={() => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, kind: 'video' } : entry))}><Video size={15} /> Video</button>
                      {/*
                        The file input is visually hidden rather than `hidden`.
                        A `hidden` input is `display: none`, so it is not
                        focusable and neither is its label — which left the only
                        upload affordance in the studio unreachable by keyboard.
                        Off-screen but focusable keeps the native picker on Enter
                        and Space, and `aria-label` holds the name steady while
                        the visible text counts up through the upload.
                      */}
                      <label className={`media-upload${uploadingId === item.id ? ' busy' : ''}`}>
                        <input
                          type="file"
                          className="visually-hidden"
                          aria-label={`Upload media ${index + 1}`}
                          aria-busy={uploadingId === item.id}
                          accept={item.kind === 'video' ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp,image/gif'}
                          onChange={(event) => {
                            void handleMediaFile(item.id, event.target.files?.[0]);
                            event.target.value = '';
                          }}
                        />
                        {uploadingId === item.id ? <><LoaderCircle className="spin" size={13} /> {Math.round(uploadProgress * 100)}%</> : <><Upload size={13} /> Upload</>}
                      </label>
                    </div>
                      {/*
                        An uploaded file's address belongs to the service, not to
                        the owner. Printing api.nearstake.date/media/<uuid> in an
                        editable field read like something they were supposed to
                        understand, or fix. A pasted link is theirs, so it stays
                        a field they can edit.
                      */}
                      {item.source === 'upload' ? (
                        <p className="media-uploaded" title={item.url}>
                          <Check size={13} /> {item.kind === 'video' ? 'Uploaded video' : 'Uploaded photo'}
                          <small>Upload again to replace it, or remove the item to paste a link instead.</small>
                        </p>
                      ) : (
                        <input data-control={`url-${item.id}`} aria-label={`Profile media URL ${index + 1}`} maxLength={MAX_URL_LENGTH} value={item.url} onChange={(event) => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, url: event.target.value } : entry))} placeholder="https://… or upload a file" />
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              </div>
              {uploadError && <div className="studio-error" role="alert">{uploadError}</div>}

              {saved && <div className="studio-success"><BadgeCheck size={18} /> {durableProfiles ? 'Signed profile published by the profile service.' : 'Signed profile saved to this browser.'}</div>}
              {saved && (
                <div className="studio-share">
                  <span>Send delegators straight to your profile:</span>
                  <code>{shareUrl}</code>
                  <button type="button" onClick={() => void copyShareLink()}>
                    {linkCopied ? <Check size={15} /> : <Copy size={15} />} {linkCopied ? 'Copied' : 'Copy link'}
                  </button>
                </div>
              )}

              <button className="primary-action" type="button" onClick={() => void proveAndSave()} disabled={!ownerId || signing || ownerMismatch}>
                {signing ? <><LoaderCircle className="spin" size={18} /> Verifying signature…</> : <><ShieldCheck size={18} /> Sign and publish changes</>}
              </button>
              </>)}
            </div>
      </div>
    </main>
  );
}

/**
 * A URL that does not load rendered as a plain black tile, which is
 * indistinguishable from a dark photo — so a typo, an expired link or a host
 * that blocks hotlinking looked fine right up until the profile was published.
 */
function MediaPreview({ item, index }: { item: ProfileMedia; index: number }) {
  const url = useDisplayableMediaUrl(item.url);
  const [failed, setFailed] = useState(false);
  // A corrected URL deserves a fresh attempt rather than a stuck error tile.
  useEffect(() => setFailed(false), [url, item.kind]);

  if (failed) {
    return (
      <div className="media-preview-error">
        <CircleAlert size={16} />
        <span>Media {index + 1} did not load</span>
      </div>
    );
  }
  return item.kind === 'image'
    ? <img src={url} alt={`Profile preview ${index + 1}`} onError={() => setFailed(true)} />
    : <video src={url} controls muted onError={() => setFailed(true)} />;
}

/**
 * Daily link views (ink) with instant stakes (tomato) stacked on top, last 14
 * days. A day with nothing still shows its slot, so gaps read as quiet days
 * rather than missing data — which needs an explicit `EMPTY_SLOT_HEIGHT`,
 * because a zero-height `rect` draws nothing at all. Before that, a pool with
 * one busy day rendered as a single bar floating in an empty box.
 */
const EMPTY_SLOT_HEIGHT = 2;
function ReachChart({ daily }: { daily: ProfileEventDay[] }) {
  const days = 14;
  const byDate = new Map(daily.map((day) => [day.date, day]));
  const series = Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.now() - (days - 1 - index) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return { date, view: byDate.get(date)?.view ?? 0, stake: byDate.get(date)?.stake ?? 0 };
  });
  const max = Math.max(1, ...series.map((day) => day.view + day.stake));
  const width = 232;
  const height = 46;
  const slot = width / days;
  const barWidth = Math.max(4, slot - 4);

  return (
    <svg role="img" aria-label={`Daily link views and stakes over the last ${days} days`} className="reach-chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {series.map((day, index) => {
        const x = index * slot + (slot - barWidth) / 2;
        const stakeHeight = (day.stake / max) * (height - 6);
        const viewHeight = (day.view / max) * (height - 6);
        if (day.view + day.stake === 0) {
          return (
            <rect key={day.date} x={x} y={height - EMPTY_SLOT_HEIGHT} width={barWidth} height={EMPTY_SLOT_HEIGHT} fill="var(--line)" rx={1}>
              <title>{`${day.date}: no visits`}</title>
            </rect>
          );
        }
        return (
          <g key={day.date}>
            <rect x={x} y={height - viewHeight} width={barWidth} height={viewHeight} fill="var(--ink)" rx={1.5}>
              <title>{`${day.date}: ${day.view} views`}</title>
            </rect>
            {day.stake > 0 && (
              <rect x={x} y={height - viewHeight - stakeHeight} width={barWidth} height={stakeHeight} fill="var(--tomato)" rx={1.5}>
                <title>{`${day.date}: ${day.stake} stakes`}</title>
              </rect>
            )}
          </g>
        );
      })}
    </svg>
  );
}
