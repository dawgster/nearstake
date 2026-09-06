import { useRef } from 'react';
import { motion, useMotionValue, useTransform } from 'motion/react';
import { BadgeCheck, Check, Heart, Info, MoveLeft, Share2, TriangleAlert, X } from 'lucide-react';
import validatorWorlds from '@/assets/generated/validator-worlds.webp';
import { NearSymbol } from '@/components/NearSymbol';
import { useFeeChanges, isFeeChangeWorthShowing } from '@/hooks/useFeeChanges';
import { useShareProfile } from '@/hooks/useShareProfile';
import { compactStake } from '@/lib/allocation';
import { formatFeeNote, formatFeePercent, formatNetApy, netApyPercent } from '@/lib/netApy';
import type { ValidatorProfile } from '@/types';

interface SwipeCardProps {
  validator: ValidatorProfile;
  nextValidator?: ValidatorProfile;
  onSwipe: (direction: 'left' | 'right') => void;
  onOpenProfile: () => void;
}

export function SwipeCard({ validator, nextValidator, onSwipe, onOpenProfile }: SwipeCardProps) {
  const dragged = useRef(false);
  const { label: shareLabel, share } = useShareProfile(validator.accountId);
  const { byPoolId: feeChanges } = useFeeChanges();
  const feeChange = isFeeChangeWorthShowing(feeChanges[validator.accountId]) ? feeChanges[validator.accountId] : undefined;
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-240, 0, 240], [-11, 0, 11]);
  const likeOpacity = useTransform(x, [40, 130], [0, 1]);
  const passOpacity = useTransform(x, [-130, -40], [1, 0]);
  const position = `${validator.imagePosition * 33.333}% center`;

  const commitSwipe = (direction: 'left' | 'right') => {
    onSwipe(direction);
    x.set(0);
  };

  return (
    <div className="deck-shell">
      {nextValidator && (
        <div className={`profile-card card-behind accent-${nextValidator.accent}`} aria-hidden="true">
          <div className="card-media" style={{ backgroundImage: `url(${validatorWorlds})`, backgroundPosition: `${nextValidator.imagePosition * 33.333}% center` }} />
        </div>
      )}

      <motion.article
        className={`profile-card accent-${validator.accent}`}
        style={{ x, rotate }}
        drag="x"
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.92}
        onClick={(event) => {
          if (!dragged.current && !(event.target as HTMLElement).closest('button')) onOpenProfile();
        }}
        onDragStart={() => { dragged.current = true; }}
        whileTap={{ cursor: 'grabbing' }}
        onDragEnd={(_, info) => {
          if (info.offset.x > 105) commitSwipe('right');
          else if (info.offset.x < -105) commitSwipe('left');
          window.setTimeout(() => { dragged.current = false; }, 0);
        }}
      >
        {/* Drag affordances, not content. They are always in the DOM and only
            fade in under the pointer, so without aria-hidden a screen reader
            read "SHORTLIST PASS" ahead of the validator on every single card.
            The same two decisions are already exposed as real buttons below. */}
        <motion.div className="swipe-stamp stamp-like" aria-hidden="true" style={{ opacity: likeOpacity }}>SHORTLIST</motion.div>
        <motion.div className="swipe-stamp stamp-pass" aria-hidden="true" style={{ opacity: passOpacity }}>PASS</motion.div>

        <div className="card-media" style={validator.mediaKind !== 'video' ? {
          backgroundImage: `linear-gradient(180deg, transparent 45%, rgba(12, 12, 10, .86) 100%), url(${validator.mediaUrl || validatorWorlds})`,
          backgroundPosition: validator.mediaUrl ? 'center' : position,
        } : undefined}>
          {validator.mediaKind === 'video' && validator.mediaUrl && (
            <video src={validator.mediaUrl} autoPlay muted loop playsInline aria-label={`${validator.accountId} profile video`} />
          )}
          <div className="card-topline">
            <span className="rank-pill">{validator.stakeBand} · rank #{validator.rank}</span>
            {feeChange && (
              <span className="fee-change-pill" title={`This pool changed its fee from ${formatFeePercent(feeChange.from)} to ${formatFeePercent(feeChange.to)} at epoch ${feeChange.epochStartHeight}.`}>
                <TriangleAlert size={12} /> fee {formatFeePercent(feeChange.from)} → {formatFeePercent(feeChange.to)}
              </span>
            )}
            {validator.ownerVerified ? (
              <span className="verified-pill"><BadgeCheck size={14} /> Owner verified</span>
            ) : (
              <span className="chain-pill">Live on-chain stats</span>
            )}
          </div>
          <div className="identity-block">
            <p className="profile-eyebrow">{validator.title}</p>
            <h2>{validator.accountId}</h2>
            <p>{validator.tagline}</p>
          </div>
        </div>

        <div className="card-body">
          <div className="stat-row">
            <div>
              <span>Est. net APY</span>
              <strong>{formatNetApy(netApyPercent({ feePercent: validator.feePercent, performancePercent: validator.uptime, grossApyPercent: validator.grossApyPercent }))}</strong>
              <small className="fee-note">{formatFeeNote(validator.feePercent)}</small>
            </div>
            <div><span>Performance</span><strong>{validator.uptime.toFixed(2)}%</strong></div>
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
          </div>

          <div className="profile-details">
            <p>{validator.bio}</p>
          </div>

          <div className="card-actions">
            <button className="details-toggle" type="button" onClick={onOpenProfile}>
              <Info size={15} /> Open full profile
            </button>
            <button className="details-toggle share-toggle" type="button" onClick={() => void share()}>
              {shareLabel === 'Copied' ? <Check size={15} /> : <Share2 size={15} />} {shareLabel}
            </button>
          </div>
        </div>
      </motion.article>

      <div className="swipe-actions">
        <button className="swipe-button pass" type="button" onClick={() => commitSwipe('left')} aria-label={`Pass on ${validator.accountId}`}>
          <X size={27} strokeWidth={2.5} />
        </button>
        <p><MoveLeft size={14} /> drag <span>or</span> tap</p>
        <button className="swipe-button like" type="button" onClick={() => commitSwipe('right')} aria-label={`Shortlist ${validator.accountId}`}>
          <Heart size={25} fill="currentColor" />
        </button>
      </div>
    </div>
  );
}
