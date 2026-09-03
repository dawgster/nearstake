import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BadgeCheck, Camera, Check, CircleAlert, Copy, LoaderCircle, Plus, ShieldCheck, Trash2, Upload, Video, X } from 'lucide-react';
import { verifyNep413Signature } from 'near-kit';
import { useNearWallet } from 'near-connect-hooks';
import { useDialog } from '@/hooks/useDialog';
import { useDisplayableMediaUrl } from '@/hooks/useDisplayableMediaUrl';
import { fetchProfileEventTotals, type ProfileEventDay, type ProfileEventTotals } from '@/lib/profileAnalytics';
import { loadPublishedProfiles, profileServiceConfigured, publishValidatorProfile, requestProfileNonce, type ProfileNonceChallenge } from '@/lib/profileRepository';
import { putLocalMedia } from '@/lib/localMedia';
import { uploadProfileMedia, validateMediaFile } from '@/lib/mediaUpload';
import { getPoolOwner, readOnlyNear } from '@/lib/validators';
import type { ProfileMedia, SavedValidatorProfile } from '@/types';

interface OwnerStudioProps {
  open: boolean;
  onClose: () => void;
  onSaved: (profile: SavedValidatorProfile) => void;
}

const initialFields = {
  title: 'The independent operator',
  tagline: 'Tell delegators what makes your pool worth a right swipe.',
  bio: '',
  funFact: '',
};

// Rows carry a stable id so switching a row between Photo and Video does not
// change its React key, remount the field and drop the user's focus mid-entry.
interface MediaRow extends ProfileMedia {
  id: number;
}

let mediaRowId = 0;
const newMediaRow = (media: ProfileMedia = { kind: 'image', url: '' }): MediaRow => {
  mediaRowId += 1;
  return { ...media, id: mediaRowId };
};

export function OwnerStudio({ open, onClose, onSaved }: OwnerStudioProps) {  const { signedAccountId, signIn, signNEP413Message } = useNearWallet();
  const [poolId, setPoolId] = useState('');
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
  // Session nonce for media uploads: issued with the ownership check, validated
  // (not consumed) by every upload, so each byte traces to a pool-bound intent.
  const [sessionNonce, setSessionNonce] = useState<ProfileNonceChallenge>();
  const [uploadingIndex, setUploadingIndex] = useState<number>();
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const durableProfiles = profileServiceConfigured();
  const { containerRef, initialFocusRef } = useDialog<HTMLElement>({ open, onClose });
  const shareUrl = poolId && saved ? `${window.location.origin}/validator/${encodeURIComponent(poolId)}` : '';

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

  const handleMediaFile = async (index: number, file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    try {
      if (!ownerId || !poolId) throw new Error('Check your pool first so the upload is attached to it.');
      const kind = validateMediaFile(file);
      setMedia((items) => items.map((entry, itemIndex) => (itemIndex === index ? { ...entry, kind } : entry)));

      if (profileServiceConfigured()) {
        if (!sessionNonce?.nonceId) throw new Error('The upload nonce is still loading — try again in a moment, or check the pool again.');
        setUploadingIndex(index);
        setUploadProgress(0);
        const uploaded = await uploadProfileMedia(file, poolId, { nonceId: sessionNonce.nonceId, nonceBase64: sessionNonce.nonceBase64 }, (fraction) => setUploadProgress(fraction));
        setMedia((items) => items.map((entry, itemIndex) => (itemIndex === index ? { ...entry, url: uploaded.url, kind: uploaded.kind } : entry)));
      } else {
        // No service: the media lives in this browser next to the local profile.
        const url = await putLocalMedia(file, poolId);
        setMedia((items) => items.map((entry, itemIndex) => (itemIndex === index ? { ...entry, url } : entry)));
      }
    } catch (uploadFailure) {
      setUploadError(uploadFailure instanceof Error ? uploadFailure.message : 'The upload did not complete.');
    } finally {
      setUploadingIndex(undefined);
      setUploadProgress(0);
    }
  };

  const checkOwnership = async () => {
    setChecking(true);
    setError('');
    setSaved(false);
    setLoadedExisting(false);
    setEventTotals(undefined);
    setSessionNonce(undefined);
    try {
      const normalized = poolId.trim().toLowerCase();
      if (!normalized.includes('.')) throw new Error('Enter a complete pool account, such as your-pool.poolv1.near.');
      const owner = await getPoolOwner(normalized);
      setPoolId(normalized);
      setOwnerId(owner);

      // Reach data loads alongside the profile prefill; a failure just means
      // no numbers are shown, never a broken studio.
      if (durableProfiles) {
        void fetchProfileEventTotals(normalized).then(setEventTotals).catch(() => undefined);
        // The session nonce gates media uploads; publish requests its own fresh one.
        void requestProfileNonce(normalized, owner).then(setSessionNonce).catch(() => undefined);
      }

      // Pre-fill from the published profile so an update is an edit rather than
      // retyping everything, including up to six media URLs. Raw local media
      // keys stay in the form; only the preview resolves them.
      const existing = await loadPublishedProfiles({ resolveLocalMedia: false }).then((profiles) => profiles[normalized]).catch(() => undefined);
      if (existing) {
        setFields({
          title: existing.title || initialFields.title,
          tagline: existing.tagline || initialFields.tagline,
          bio: existing.bio,
          funFact: existing.funFact,
        });
        const existingMedia = existing.media?.length
          ? existing.media
          : existing.mediaUrl ? [{ url: existing.mediaUrl, kind: existing.mediaKind }] : [];
        setMedia(existingMedia.length ? existingMedia.map((item) => newMediaRow(item)) : [newMediaRow()]);
        setLoadedExisting(true);
      }
    } catch (ownershipError) {
      setOwnerId('');
      setError(ownershipError instanceof Error ? ownershipError.message : 'Could not read this pool contract.');
    } finally {
      setChecking(false);
    }
  };

  const ownerMismatch = Boolean(ownerId && signedAccountId && signedAccountId !== ownerId);

  const proveAndSave = async () => {
    setError('');
    if (!signedAccountId) {
      await signIn();
      return;
    }
    if (signedAccountId !== ownerId) {
      setError(`This pool is owned by ${ownerId}. Connect that account to edit its profile.`);
      return;
    }
    const profileMedia: ProfileMedia[] = media
      .filter((item) => item.url.trim())
      .map((item) => ({ kind: item.kind, url: item.url.trim() }));
    // Local `idb://` media is only meaningful without a profile service; the
    // durable service needs real HTTPS URLs it can serve to everyone.
    const invalidMedia = profileMedia.find((item) => (item.url.startsWith('idb://') ? durableProfiles : !/^https:\/\//i.test(item.url)));
    if (invalidMedia) {
      setError(durableProfiles
        ? 'Every media URL must use HTTPS when the profile service is connected.'
        : 'Uploaded media only works in local profile mode. Paste an HTTPS URL for the durable service.');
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
      const verified = await verifyNep413Signature(signature, params, { near: readOnlyNear });
      if (!verified) throw new Error('NEAR Kit could not verify this signature against the account’s full-access keys.');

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
    <AnimatePresence>
      {open && (
        <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.section ref={containerRef} className="owner-studio" initial={{ opacity: 0, y: 35, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 25, scale: .98 }} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="studio-title">
            <button ref={initialFocusRef} className="modal-close" type="button" onClick={onClose} aria-label="Close owner studio"><X /></button>
            <div className="studio-intro">
              <p className="kicker">For validator owners</p>
              <h2 id="studio-title">Make your pool<br />impossible to forget.</h2>
              <p>We read your pool’s owner from mainnet, then ask that account to sign the exact profile payload.</p>
              <div className="proof-flow">
                <span>1</span><p><strong>Check pool</strong>Read <code>get_owner_id</code></p>
                <span>2</span><p><strong>Sign profile</strong>NEP-413, no gas</p>
                <span>3</span><p><strong>Publish</strong>Verified badge + media</p>
              </div>
              <p className="demo-note">{durableProfiles
                ? 'Durable profile service connected. The server issues one-time nonces and decides which signed profiles and media are published.'
                : 'Local profile mode: the ownership proof is verified, but the profile only exists in this browser. Configure VITE_PROFILE_API_BASE_URL for durable nonces, moderation, and publication.'}</p>
            </div>

            <div className="studio-form">
              <label>Staking pool account<div className="inline-field"><input value={poolId} onChange={(event) => { setPoolId(event.target.value); setOwnerId(''); }} placeholder="your-pool.poolv1.near" /><button type="button" onClick={() => void checkOwnership()} disabled={checking}>{checking ? <LoaderCircle className="spin" size={16} /> : 'Check'}</button></div></label>

              {ownerId && (ownerMismatch ? (
                <div className="owner-result mismatch">
                  <CircleAlert size={18} />
                  <span>Not your pool<strong>Owned by {ownerId}. Connect that account to edit this profile.</strong></span>
                </div>
              ) : (
                <div className="owner-result"><BadgeCheck size={18} /><span>On-chain owner<strong>{ownerId}</strong></span></div>
              ))}
              {durableProfiles && ownerId && (
                <div className="owner-reach">
                  <span>Shared-profile reach</span>
                  {eventTotals ? (
                    <>
                      <p><strong>{eventTotals.viewCount}</strong> link views · <strong>{eventTotals.stakeCount}</strong> instant stakes</p>
                      {eventTotals.daily.length > 0 && <ReachChart daily={eventTotals.daily} />}
                    </>
                  ) : (
                    <p>No reach numbers yet — they appear once the profile service has recorded visits.</p>
                  )}
                </div>
              )}
              {loadedExisting && <p className="studio-loaded">Loaded this pool’s published profile. Edit anything below, then sign again to replace it.</p>}

              <div className="two-fields">
                <label>Profile headline<input value={fields.title} onChange={(event) => setFields({ ...fields, title: event.target.value })} maxLength={54} /></label>
                <label>Short tagline<input value={fields.tagline} onChange={(event) => setFields({ ...fields, tagline: event.target.value })} maxLength={96} /></label>
              </div>
              <label>About the operation<textarea value={fields.bio} onChange={(event) => setFields({ ...fields, bio: event.target.value })} placeholder="Team, setup, values, community…" rows={3} maxLength={280} /></label>
              <label>One fun fact<input value={fields.funFact} onChange={(event) => setFields({ ...fields, funFact: event.target.value })} placeholder="Our failover node has a better sleep schedule than we do." maxLength={120} /></label>

              <div className="gallery-heading">
                <div><span>Profile gallery</span><small>Up to 6 swipeable photos or videos — upload a file or paste an HTTPS URL</small></div>
                {media.length < 6 && <button type="button" onClick={() => setMedia((items) => [...items, newMediaRow()])}><Plus size={14} /> Add media</button>}
              </div>
              <div className="media-list">
                {media.map((item, index) => (
                  <div className="media-field" key={item.id}>
                    <div className="media-kind">
                      <button className={item.kind === 'image' ? 'active' : ''} type="button" onClick={() => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, kind: 'image' } : entry))}><Camera size={15} /> Photo</button>
                      <button className={item.kind === 'video' ? 'active' : ''} type="button" onClick={() => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, kind: 'video' } : entry))}><Video size={15} /> Video</button>
                      <label className={`media-upload${uploadingIndex === index ? ' busy' : ''}`}>
                        <input
                          type="file"
                          hidden
                          accept={item.kind === 'video' ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp,image/gif'}
                          onChange={(event) => {
                            void handleMediaFile(index, event.target.files?.[0]);
                            event.target.value = '';
                          }}
                        />
                        {uploadingIndex === index ? <><LoaderCircle className="spin" size={13} /> {Math.round(uploadProgress * 100)}%</> : <><Upload size={13} /> Upload</>}
                      </label>
                    </div>
                    <input aria-label={`Profile media URL ${index + 1}`} value={item.url} onChange={(event) => setMedia((items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, url: event.target.value } : entry))} placeholder="https://… or upload a file" />
                    {media.length > 1 && <button className="remove-media" type="button" onClick={() => setMedia((items) => items.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove media ${index + 1}`}><Trash2 size={15} /></button>}
                  </div>
                ))}
              </div>
              {uploadError && <div className="studio-error" role="alert">{uploadError}</div>}

              {media.some((item) => item.url && (item.url.startsWith('https://') || item.url.startsWith('idb://'))) && (
                <div className="media-previews">
                  {media.filter((item) => item.url && (item.url.startsWith('https://') || item.url.startsWith('idb://'))).map((item, index) => (
                    <div className="media-preview" key={`${item.url}-${index}`}>
                      <MediaPreview item={item} index={index} />
                    </div>
                  ))}
                </div>
              )}

              {error && <div className="studio-error" role="alert">{error}</div>}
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
                {signing ? <><LoaderCircle className="spin" size={18} /> Verifying signature…</> : <><ShieldCheck size={18} /> {signedAccountId ? 'Prove ownership & save' : 'Connect owner wallet'}</>}
              </button>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function MediaPreview({ item, index }: { item: ProfileMedia; index: number }) {
  const url = useDisplayableMediaUrl(item.url);
  return item.kind === 'image'
    ? <img src={url} alt={`Profile preview ${index + 1}`} />
    : <video src={url} controls muted />;
}

/**
 * Daily link views (ink) with instant stakes (tomato) stacked on top, last 14
 * days. Zero-effort bars: a day with nothing still shows its slot, so gaps
 * read as quiet days rather than missing data.
 */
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
