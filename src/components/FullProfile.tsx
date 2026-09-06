import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Heart, Play, Share2, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import validatorWorlds from '@/assets/generated/validator-worlds.webp';
import { useDialog } from '@/hooks/useDialog';
import { useShareProfile } from '@/hooks/useShareProfile';
import { compactStake } from '@/lib/allocation';
import { formatFeeNote, formatFeePercent, formatNetApy, netApyPercent, rewardApyPercent as annualizeRewardApy } from '@/lib/netApy';
import { NearSymbol } from '@/components/NearSymbol';
import { Sparkline } from '@/components/Sparkline';
import { fetchValidatorTrend, validatorHistoryConfigured, type ValidatorTrend } from '@/lib/validatorHistory';
import { measureCurrentEpochsPerYear } from '@/lib/validators';
import { InstantStake } from '@/components/InstantStake';
import { useFeeChanges, isFeeChangeWorthShowing } from '@/hooks/useFeeChanges';
import type { ProfileMedia, ValidatorProfile } from '@/types';

interface FullProfileProps {
  validator?: ValidatorProfile;
  /** Opened from a shared /validator/:id link — swap swipe decisions for instant staking. */
  shared?: boolean;
  onClose: () => void;
  onDecision: (direction: 'left' | 'right') => void;
}

interface DisplayMedia extends ProfileMedia {
  position?: number;
}

/**
 * The epoch duties this validator was actually assigned, in the order the
 * protocol hands them out. A duty with nothing expected is not a zero score, it
 * is a job this validator does not have, so it is left out rather than printed
 * as "0 / 0". Every validator has at least one, since a validator with no
 * expected duties at all is not in the active set.
 */
function productionDuties(validator: ValidatorProfile) {
  return [
    { noun: 'Blocks', label: 'Blocks this epoch', produced: validator.blocksProduced, expected: validator.blocksExpected },
    { noun: 'chunks', label: 'Chunks this epoch', produced: validator.chunksProduced, expected: validator.chunksExpected },
    { noun: 'endorsements', label: 'Endorsements this epoch', produced: validator.endorsementsProduced, expected: validator.endorsementsExpected },
  ].filter((duty) => duty.expected > 0);
}

/**
 * Names the duties the percentage above actually counts. It read "Blocks +
 * chunks produced" for every validator, including the endorsement-only pools
 * that make up most of the network and have no blocks or chunks at all.
 */
function performanceCaption(validator: ValidatorProfile) {
  const nouns = productionDuties(validator).map((duty) => duty.noun);
  if (!nouns.length) return 'Assigned duties produced';
  return `${nouns[0][0].toUpperCase()}${nouns[0].slice(1)}${nouns.slice(1).map((noun) => ` + ${noun}`).join('')} produced`;
}

export function FullProfile({ validator, shared, onClose, onDecision }: FullProfileProps) {
  const [mediaIndex, setMediaIndex] = useState(0);
  const { byPoolId: feeChangeMap } = useFeeChanges();
  const feeChange = validator && isFeeChangeWorthShowing(feeChangeMap[validator.accountId]) ? feeChangeMap[validator.accountId] : undefined;
  const media = useMemo<DisplayMedia[]>(() => {
    if (!validator) return [];
    if (validator.media?.length) return validator.media;
    return Array.from({ length: 4 }, (_, index) => ({
      kind: 'image' as const,
      url: validatorWorlds,
      position: (validator.imagePosition + index) % 4,
    }));
  }, [validator]);

  const previousMedia = () => setMediaIndex((index) => (index - 1 + media.length) % media.length);
  const nextMedia = () => setMediaIndex((index) => (index + 1) % media.length);

  useEffect(() => {
    setMediaIndex(0);
  }, [validator?.accountId]);

  const onGalleryKey = useCallback((event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft') setMediaIndex((index) => (index - 1 + media.length) % media.length);
    if (event.key === 'ArrowRight') setMediaIndex((index) => (index + 1) % media.length);
  }, [media.length]);

  const { containerRef, initialFocusRef } = useDialog<HTMLElement>({
    open: Boolean(validator),
    onClose,
    onKeyDown: onGalleryKey,
  });

  const activeMedia = media[mediaIndex];

  const [trend, setTrend] = useState<ValidatorTrend>();
  const [trendState, setTrendState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [epochsPerYear, setEpochsPerYear] = useState<number>();
  const historyAvailable = validatorHistoryConfigured();
  const accountId = validator?.accountId;
  // The hook resets its label when the account changes.
  const { label: shareLabel, share: shareProfile } = useShareProfile(accountId);

  const netApy = validator ? netApyPercent({
    feePercent: validator.feePercent,
    performancePercent: validator.uptime,
    grossApyPercent: validator.grossApyPercent,
  }) : undefined;

  // One estimated net APY per indexed epoch — the sparkline's raw material.
  const netApySeries = useMemo(() => (trend?.samples ?? []).map((sample) => netApyPercent({
    feePercent: sample.feePercent,
    performancePercent: sample.performancePercent,
    grossApyPercent: annualizeRewardApy(sample.rewardYocto, sample.stakeYocto, epochsPerYear),
  })), [trend, epochsPerYear]);

  useEffect(() => {
    if (!accountId || !historyAvailable) {
      setTrend(undefined);
      setTrendState('idle');
      return undefined;
    }
    const controller = new AbortController();
    setTrendState('loading');
    // Measured once per session, then shared by every profile opened after it.
    void measureCurrentEpochsPerYear()
      .then((measured) => {
        if (controller.signal.aborted) return;
        setEpochsPerYear(measured);
        return measured;
      })
      .catch(() => undefined)
      .then((measured) => fetchValidatorTrend(accountId, { signal: controller.signal, epochsPerYear: measured }))
      .then((result) => {
        if (controller.signal.aborted) return;
        setTrend(result);
        setTrendState('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setTrendState('error');
      });
    return () => controller.abort();
  }, [accountId, historyAvailable]);

  return (
    <AnimatePresence>
      {validator && activeMedia && (
        <motion.div className="profile-modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.article ref={containerRef} className="full-profile" initial={{ opacity: 0, y: 28, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 18, scale: .98 }} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="full-profile-name">
            <button ref={initialFocusRef} className="profile-close" type="button" onClick={onClose} aria-label="Close full profile"><X size={21} /></button>

            <section className="profile-gallery">
              <div className="gallery-progress" aria-label={`Media ${mediaIndex + 1} of ${media.length}`}>
                {media.map((_, index) => <button key={index} className={index === mediaIndex ? 'active' : ''} type="button" onClick={() => setMediaIndex(index)} aria-label={`Show media ${index + 1}`} />)}
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  className="gallery-slide"
                  key={`${validator.accountId}-${mediaIndex}`}
                  initial={{ opacity: 0, x: 28 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -28 }}
                  drag="x"
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={.7}
                  onDragEnd={(_, info) => {
                    if (info.offset.x < -50) nextMedia();
                    if (info.offset.x > 50) previousMedia();
                  }}
                  style={activeMedia.kind === 'image' ? {
                    backgroundImage: `linear-gradient(180deg, rgba(0,0,0,.04), rgba(0,0,0,.38)), url(${activeMedia.url})`,
                    backgroundPosition: activeMedia.position === undefined ? 'center' : `${activeMedia.position * 33.333}% center`,
                  } : undefined}
                >
                  {activeMedia.kind === 'video' && <video src={activeMedia.url} autoPlay muted loop playsInline controls />}
                  {activeMedia.kind === 'video' && <span className="video-label"><Play size={13} fill="currentColor" /> Video</span>}
                </motion.div>
              </AnimatePresence>

              {media.length > 1 && (
                <div className="gallery-controls">
                  <button type="button" onClick={previousMedia} aria-label="Previous media"><ArrowLeft /></button>
                  <span>Swipe media</span>
                  <button type="button" onClick={nextMedia} aria-label="Next media"><ArrowRight /></button>
                </div>
              )}

              <div className="gallery-identity">
                <p>{validator.title}</p>
                <h2 id="full-profile-name">{validator.accountId}</h2>
                <span className={`band-label band-${validator.stakeBand}`}>{validator.stakeBand} pool · rank #{validator.rank}</span>
              </div>
            </section>

            <section className="profile-story">
              <div className="profile-story-head">
                <div>
                  <p className="kicker">The full profile</p>
                  <h3>{validator.tagline}</h3>
                </div>
                {validator.ownerVerified ? <span className="story-verified"><BadgeCheck size={17} /> {validator.profilePublication === 'remote' ? 'Published owner profile' : 'Owner proof · local'}</span> : <span className="story-verified chain"><ShieldCheck size={17} /> On-chain stats</span>}
                <button className="share-profile" type="button" onClick={() => void shareProfile()}>
                  {shareLabel === 'Copied' ? <Check size={15} /> : <Share2 size={15} />} {shareLabel} profile
                </button>
              </div>

              <div className="full-stat-grid">
                <div className="stake-stat">
                  <span>Current stake</span>
                  <strong>{compactStake(validator.stakeYocto)}<NearSymbol /></strong>
                  <div className={`network-share${validator.stakeSharePercent === undefined ? ' pending' : ''}`}>
                    {validator.stakeSharePercent === undefined ? (
                      <span>Share calculating…</span>
                    ) : (
                      <><b>{validator.stakeSharePercent.toFixed(2)}%</b><span>network share</span></>
                    )}
                  </div>
                </div>
                <div>
                  <span>Est. net APY</span>
                  <strong>{formatNetApy(netApy)}</strong>
                  {/* Both notes share one row of the stat grid's subgrid, so the
                      cell keeps the three tracks its siblings have. */}
                  <div className="stat-notes">
                    <small className="fee-note">{formatFeeNote(validator.feePercent)} · after fees</small>
                    {feeChange && (
                      <small className="fee-change-note" title={`Detected at epoch ${feeChange.epochStartHeight}.`}>
                        <TriangleAlert size={11} /> fee was {formatFeePercent(feeChange.from)} until epoch {feeChange.epochStartHeight}
                      </small>
                    )}
                  </div>
                </div>
                <div><span>Epoch performance</span><strong>{validator.uptime.toFixed(2)}%</strong><small>{performanceCaption(validator)}</small></div>
              </div>

              {/* On a shared visit the stake panel is the point of the page —
              it leads, ahead of the story sections. */}
              {shared && <InstantStake accountId={validator.accountId} />}

              <div className="story-section"><span>About</span><p>{validator.bio}</p></div>
              <div className="story-split">
                <div className="story-section"><span>Fun fact</span><p>{validator.funFact}</p></div>
                <div className="story-section"><span>Good match for</span><p>{validator.idealDelegator}</p></div>
              </div>
              {/*
                Only the duties this validator was actually assigned. A pool that
                only endorses has zero expected blocks and zero expected chunks,
                so listing them printed "0 / 0" twice and hid the 26,000
                endorsements the epoch-performance percentage came from.
              */}
              <div className="production-grid">
                {productionDuties(validator).map((duty) => (
                  <div key={duty.label}><span>{duty.label}</span><strong>{duty.produced.toLocaleString()} <em>/ {duty.expected.toLocaleString()}</em></strong></div>
                ))}
              </div>

              <div className="epoch-scorecard">
                <div className="scorecard-heading">
                  <span>Multi-epoch scorecard</span>
                  <small>{trendState === 'ready' && trend
                    ? `${trend.observedEpochs} epoch${trend.observedEpochs === 1 ? '' : 's'} indexed`
                    : 'Indexed epoch history'}</small>
                </div>
                {trendState === 'ready' && netApySeries.filter((value) => value !== undefined).length > 1 && (
                  <div className="scorecard-sparkline">
                    <Sparkline values={netApySeries} width={420} height={40} label={`Estimated net APY across ${trend?.observedEpochs ?? 0} indexed epochs`} />
                  </div>
                )}
                {!historyAvailable ? (
                  <p>Multi-epoch history is served by the validator history service, which is not configured for this deployment. The current-epoch figures above come straight from mainnet.</p>
                ) : trendState === 'loading' ? (
                  <p>Reading indexed epoch history…</p>
                ) : trendState === 'error' ? (
                  <p>The validator history service is unavailable, so no trend is shown. Nothing above it is affected.</p>
                ) : (trend?.observedEpochs ?? 0) < 2 ? (
                  <p>The index holds {trend?.observedEpochs ?? 0} epoch{trend?.observedEpochs === 1 ? '' : 's'} for this validator. Trends appear once it has recorded a second one.</p>
                ) : (
                  <div className="scorecard-stats">
                    <span><small>Stake change</small><strong>{trend?.stakeChangePercent === undefined ? '—' : `${trend.stakeChangePercent >= 0 ? '+' : ''}${trend.stakeChangePercent.toFixed(2)}%`}</strong></span>
                    <span><small>Performance</small><strong>{trend?.performanceChange === undefined ? '—' : `${trend.performanceChange >= 0 ? '+' : ''}${trend.performanceChange.toFixed(2)} pp`}</strong></span>
                    <span><small>Rank movement</small><strong>{trend?.rankChange === undefined ? '—' : trend.rankChange === 0 ? 'Flat' : `${trend.rankChange > 0 ? '↑' : '↓'} ${Math.abs(trend.rankChange)}`}</strong></span>
                  </div>
                )}
                {trendState === 'ready' && trend && trend.netApyWindows.length > 0 && (
                  <div className="scorecard-apy">
                    {trend.netApyWindows.map((entry) => (
                      <span key={entry.label}>
                        <small>Est. net APY · {entry.label}</small>
                        <strong>{entry.change === undefined ? '—' : `${entry.change >= 0 ? '+' : ''}${entry.change.toFixed(2)} pp`}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {!shared && (
                <div className="profile-decisions">
                  <button className="profile-pass" type="button" onClick={() => onDecision('left')}><X size={22} /> Pass</button>
                  <button className="profile-like" type="button" onClick={() => onDecision('right')}><Heart size={20} fill="currentColor" /> Shortlist</button>
                </div>
              )}
            </section>
          </motion.article>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
