import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { ArrowRight, BadgeCheck, CircleAlert, Gauge, Heart, LoaderCircle, RotateCcw, ShieldCheck, ShieldHalf, Shuffle, Sparkles, X } from 'lucide-react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { NearSymbol } from '@/components/NearSymbol';
import { SwipeCard } from '@/components/SwipeCard';
import { WalletButton } from '@/components/WalletButton';
import { MAX_USEFUL_FEE_PERCENT, SHORTLIST_MAX, SHORTLIST_TARGET } from '@/config';
import { isKnownPath, pathForView, mixIdFromPath, mixPath, validatorIdFromPath, validatorPath, viewFromPath } from '@/lib/navigation';
import { recordProfileEvent } from '@/lib/profileAnalytics';
import { resolveProfileMedia } from '@/lib/profileRepository';
import { formatEta, useEpochClock } from '@/hooks/useEpochClock';
import { clearSession, readSession, restoreDeckOrder, writeSession, type DiscoverySession } from '@/lib/session';
import { addToShortlist, shortlistAtCapacity } from '@/lib/shortlist';
import { fetchSharedValidator, fetchValidatorFeed, getPoolMetadata, reshuffleValidatorDeck } from '@/lib/validators';
import { dropLegacyBalanceHistory } from '@/lib/balanceHistory';
import { dropLegacyLocalHistory } from '@/lib/validatorHistory';
import type { DiscoveryView, SavedValidatorProfile, ValidatorFeed, ValidatorProfile } from '@/types';

type SwipeDirection = 'left' | 'right';

const deckCardVariants: Variants = {
  active: { opacity: 1, y: 0, scale: 1 },
  exit: (direction: SwipeDirection) => ({
    opacity: 0,
    x: direction === 'right' ? 160 : -160,
    rotate: direction === 'right' ? 8 : -8,
  }),
};

const AllocationBuilder = lazy(() => import('@/components/AllocationBuilder').then((module) => ({ default: module.AllocationBuilder })));
const ControlCenter = lazy(() => import('@/components/ControlCenter').then((module) => ({ default: module.ControlCenter })));
const FullProfile = lazy(() => import('@/components/FullProfile').then((module) => ({ default: module.FullProfile })));
const MixPage = lazy(() => import('@/components/MixPage').then((module) => ({ default: module.MixPage })));
const OwnerStudio = lazy(() => import('@/components/OwnerStudio').then((module) => ({ default: module.OwnerStudio })));

const Home = () => {
  const restored = useRef(readSession()).current;
  const [feed, setFeed] = useState<ValidatorFeed>();
  const [loadingError, setLoadingError] = useState('');
  const [currentIndex, setCurrentIndex] = useState(restored?.currentIndex ?? 0);
  const [likedIds, setLikedIds] = useState<string[]>(restored?.likedIds ?? []);
  const [passed, setPassed] = useState(restored?.passed ?? 0);
  const [swipeDirection, setSwipeDirection] = useState<SwipeDirection>('left');
  const [view, setView] = useState<DiscoveryView>(() => (
    typeof window === 'undefined' ? 'discover' : viewFromPath(window.location.pathname)
  ));
  const [selectedProfile, setSelectedProfile] = useState<string | undefined>(() => (
    typeof window === 'undefined' ? undefined : validatorIdFromPath(window.location.pathname)
  ));
  const [mixId, setMixId] = useState<string | undefined>(() => (
    typeof window === 'undefined' ? undefined : mixIdFromPath(window.location.pathname)
  ));
  const [profileInitialized, setProfileInitialized] = useState(() => Boolean(selectedProfile));
  // Profiles opened from a share link trade the swipe decisions for an
  // instant-stake panel; profiles opened from a card keep the dating flow.
  const [sharedProfileOpen, setSharedProfileOpen] = useState(() => Boolean(selectedProfile));
  const [sharedValidators, setSharedValidators] = useState<Record<string, ValidatorProfile>>({});
  const [announcement, setAnnouncement] = useState('');
  // An unrecognised path is rewritten to "/" and the deck appears as if nothing
  // happened, so a typo or a link to a route that no longer exists looked
  // exactly like a normal visit. Captured once at boot, before the URL is
  // rewritten, and dismissable.
  const [missedPath, setMissedPath] = useState(() => (
    typeof window === 'undefined' || isKnownPath(window.location.pathname) ? '' : window.location.pathname
  ));

  const closeProfile = useCallback(() => {
    setSelectedProfile(undefined);
    setSharedProfileOpen(false);
  }, []);
  const openProfile = useCallback((accountId: string) => {
    setProfileInitialized(true);
    setSelectedProfile(accountId);
    setSharedProfileOpen(false);
  }, []);

  const loadFeed = useCallback(async (resume?: DiscoverySession) => {
    setLoadingError('');
    try {
      const nextFeed = await fetchValidatorFeed();
      // A saved deck order only describes the epoch it was captured in.
      // Replaying it across an epoch boundary deals a stale order and buries
      // whatever entered the set since.
      const resumable = Boolean(resume?.deckOrder.length) && resume?.epochStartHeight === nextFeed.epochStartHeight;
      if (resumable && resume) {
        setFeed({ ...nextFeed, validators: restoreDeckOrder(nextFeed.validators, resume.deckOrder) });
        return;
      }
      setFeed(nextFeed);
      if (resume && (resume.currentIndex > 0 || resume.passed > 0)) {
        setCurrentIndex(0);
        setPassed(0);
      }
    } catch (error) {
      setLoadingError(error instanceof Error ? error.message : 'Could not load the validator set.');
    }
  }, []);

  useEffect(() => { void loadFeed(restored); }, [loadFeed, restored]);

  // Epoch history moved to the history service; clear what earlier versions
  // accumulated in this browser. Balance snapshots from before the
  // withdrawable-bucket fix go the same way — see balanceHistory.
  useEffect(() => { dropLegacyLocalHistory(); dropLegacyBalanceHistory(); }, []);

  const validators = useMemo(() => feed?.validators ?? [], [feed]);
  const epochClock = useEpochClock(feed?.epochStartHeight);
  const targetReached = likedIds.length >= SHORTLIST_TARGET;
  const atCapacity = shortlistAtCapacity(likedIds);
  // The deck runs to the end of the eligible set. Reaching the ten-match target
  // is a prompt to go build, not a reason to stop dealing cards.
  const currentValidator = validators[currentIndex];
  const nextValidator = validators[currentIndex + 1];

  const validatorsById = useMemo(() => {
    const map = new Map(validators.map((validator) => [validator.accountId, validator]));
    if (feed?.creatorValidator) map.set(feed.creatorValidator.accountId, feed.creatorValidator);
    for (const shared of Object.values(sharedValidators)) {
      if (!map.has(shared.accountId)) map.set(shared.accountId, shared);
    }
    return map;
  }, [feed?.creatorValidator, sharedValidators, validators]);

  const matchedValidators = useMemo(
    () => likedIds.flatMap((accountId) => {
      const validator = validatorsById.get(accountId);
      return validator ? [validator] : [];
    }),
    [likedIds, validatorsById],
  );

  // Survives a reload and, more importantly, a redirect wallet round trip.
  useEffect(() => {
    if (!feed) return;
    writeSession({
      likedIds,
      currentIndex,
      passed,
      view,
      deckOrder: validators.map((validator) => validator.accountId),
      epochStartHeight: feed.epochStartHeight,
    });
  }, [currentIndex, feed, likedIds, passed, validators, view]);

  // Keep the URL and the Back button in step with the view. An open profile
  // gets its own /validator/:id path so any profile is linkable and shareable.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const desiredPath = mixId ? mixPath(mixId)
      : selectedProfile ? validatorPath(selectedProfile)
        : pathForView(view);
    if (window.location.pathname !== desiredPath) {
      window.history.pushState({ view, validator: selectedProfile, mix: mixId }, '', desiredPath);
    }
    const onPopState = () => {
      const sharedId = validatorIdFromPath(window.location.pathname);
      setView(viewFromPath(window.location.pathname));
      setSelectedProfile(sharedId);
      setSharedProfileOpen(Boolean(sharedId));
      setMixId(mixIdFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [selectedProfile, mixId, view]);

  // A share link may name a validator the deck never deals — capture-coalition
  // pools are excluded from discovery, but their owners can still share. Fetch
  // that one validator directly so the link always resolves.
  useEffect(() => {
    if (!selectedProfile || validatorsById.has(selectedProfile)) return undefined;
    let cancelled = false;
    fetchSharedValidator(selectedProfile)
      .then((profile) => {
        if (cancelled || !profile) return;
        setSharedValidators((current) => ({ ...current, [profile.accountId]: profile }));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [selectedProfile, validatorsById]);

  // Count each shared-profile visit for its owner — once per link, however the
  // visitor navigates afterwards.
  const countedShares = useRef(new Set<string>());
  useEffect(() => {
    if (!sharedProfileOpen || !selectedProfile || countedShares.current.has(selectedProfile)) return;
    countedShares.current.add(selectedProfile);
    recordProfileEvent(selectedProfile, 'view');
  }, [selectedProfile, sharedProfileOpen]);

  const addValidatorToShortlist = useCallback((accountId: string) => {
    setLikedIds((ids) => addToShortlist(ids, accountId));
  }, []);

  // Loads the visible card and the one behind it, so the fee is already there
  // by the time the next card is the one being decided on — plus whichever
  // profile is open.
  //
  // That last one is not a nicety. `fetchSharedValidator` loads metadata, but it
  // only runs for validators the deck does not already hold, so every shared
  // /validator/:id link to an in-deck pool rendered "FEE —" and "EST. NET APY —"
  // for as long as the visitor stayed on it. Those are the two numbers the link
  // exists to show, and the owner sending it had no way to tell.
  useEffect(() => {
    const openProfile = selectedProfile ? validatorsById.get(selectedProfile) : undefined;
    const pending = [currentValidator, nextValidator, openProfile].filter(
      (validator): validator is ValidatorProfile => Boolean(validator) && !validator?.ownerId,
    );
    if (!pending.length) return undefined;

    let cancelled = false;
    pending.forEach((target) => {
      void getPoolMetadata(target.accountId).then((metadata) => {
        if (cancelled) return;
        setFeed((current) => {
          if (!current) return current;
          // A pool that keeps 100% of rewards pays its delegators nothing, so
          // it is dropped from the deck rather than dealt as a card whose
          // honest headline is "0.00% APY". The fee is only known once the
          // pool's metadata resolves, which is why this cannot be part of the
          // eligibility filter that builds the deck. Removing the card at the
          // current index simply slides the next one into place, so it is
          // never counted as seen or passed — the user never had to decide.
          if (metadata.feePercent >= MAX_USEFUL_FEE_PERCENT) {
            return {
              ...current,
              validators: current.validators.filter((validator) => validator.accountId !== target.accountId),
              creatorValidator: current.creatorValidator?.accountId === target.accountId ? undefined : current.creatorValidator,
            };
          }
          // The creator pool is held in its own slot and shadows the deck entry
          // in `validatorsById`, so patching only `validators` left it without a
          // fee for the whole session — including on its own /validator/:id page.
          return {
            ...current,
            validators: current.validators.map((validator) => (
              validator.accountId === target.accountId ? { ...validator, ...metadata } : validator
            )),
            creatorValidator: current.creatorValidator?.accountId === target.accountId
              ? { ...current.creatorValidator, ...metadata }
              : current.creatorValidator,
          };
        });
      }).catch(() => undefined);
    });
    return () => { cancelled = true; };
  }, [currentValidator, nextValidator, selectedProfile, validatorsById]);

  const swipe = useCallback((direction: SwipeDirection) => {
    if (!currentValidator) return;
    setSwipeDirection(direction);
    if (direction === 'right') {
      setLikedIds((ids) => {
        const next = addToShortlist(ids, currentValidator.accountId);
        if (next.length === ids.length) {
          setAnnouncement(`Shortlist is at its ${SHORTLIST_MAX}-validator ceiling. ${currentValidator.accountId} was not added.`);
        } else {
          setAnnouncement(next.length >= SHORTLIST_TARGET
            ? `Shortlisted ${currentValidator.accountId}. ${next.length} matches, past the target of ${SHORTLIST_TARGET}.`
            : `Shortlisted ${currentValidator.accountId}. ${next.length} of ${SHORTLIST_TARGET} matches.`);
        }
        return next;
      });
    } else {
      setPassed((count) => count + 1);
      setAnnouncement(`Passed on ${currentValidator.accountId}.`);
    }
    setCurrentIndex((index) => index + 1);
  }, [currentValidator]);

  const removeFromShortlist = useCallback((accountId: string) => {
    setLikedIds((ids) => ids.filter((id) => id !== accountId));
    setAnnouncement(`Removed ${accountId} from the shortlist.`);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (selectedProfile || view !== 'discover' || !currentValidator) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'ArrowLeft') swipe('left');
      if (event.key === 'ArrowRight') swipe('right');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentValidator, selectedProfile, swipe, view]);

  // A genuinely new lap: the deck is dealt again in a different order, which is
  // what the copy has always promised.
  const restart = useCallback(() => {
    setFeed((current) => current ? { ...current, validators: reshuffleValidatorDeck(current.validators) } : current);
    setCurrentIndex(0);
    setLikedIds([]);
    setPassed(0);
    setView('discover');
    setAnnouncement('Deck reshuffled. Starting a new lap.');
    clearSession();
  }, []);

  const ownerProfileSaved = useCallback((profile: SavedValidatorProfile) => {
    // Local uploads arrive as idb:// keys; resolve them to blob URLs before
    // the profile reaches the card renderers.
    void resolveProfileMedia(profile).then((resolved) => {
      setFeed((current) => current ? {
        ...current,
        validators: current.validators.map((validator) => validator.accountId === resolved.poolId ? {
          ...validator,
          title: resolved.title,
          tagline: resolved.tagline,
          bio: resolved.bio,
          funFact: resolved.funFact,
          mediaUrl: resolved.mediaUrl || undefined,
          mediaKind: resolved.mediaKind,
          media: resolved.media,
          ownerVerified: true,
          profilePublication: resolved.publication,
        } : validator),
      } : current);
    });
  }, []);

  const topBar = (
    <TopBar onOpenStudio={() => setView('studio')} onOpenControl={() => setView('control')} />
  );

  if (view === 'studio') {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Opening the owner studio" />}>
          <ErrorBoundary label="The owner studio" onReset={() => setView('discover')}>
            <OwnerStudio onBack={() => setView('discover')} onSaved={ownerProfileSaved} />
          </ErrorBoundary>
        </Suspense>
      </div>
    );
  }

  if (mixId) {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Opening the shared mix" />}>
          <ErrorBoundary label="The shared mix" onReset={() => setMixId(undefined)}>
            <MixPage
              mixId={mixId}
              onImport={(poolIds) => {
                setLikedIds((ids) => poolIds.reduce((acc, poolId) => addToShortlist(acc, poolId), ids));
                setMixId(undefined);
                setView('plan');
              }}
              onBack={() => setMixId(undefined)}
            />
          </ErrorBoundary>
        </Suspense>
      </div>
    );
  }

  if (view === 'plan' && matchedValidators.length > 0) {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Opening your allocation builder" />}>
          <ErrorBoundary label="The allocation builder" onReset={() => setView('discover')}>
            <AllocationBuilder
              validators={matchedValidators}
              creatorValidator={feed?.creatorValidator}
              maxValidators={SHORTLIST_MAX}
              onAddValidator={addValidatorToShortlist}
              onRemoveValidator={removeFromShortlist}
              onBack={() => setView('discover')}
              onStartOver={restart}
            />
          </ErrorBoundary>
        </Suspense>
      </div>
    );
  }

  if (view === 'control' || view === 'control-positions') {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Reconciling your control center" />}>
          <ErrorBoundary label="The control center" onReset={() => setView('discover')}>
            <ControlCenter
              shortlist={matchedValidators}
              shortlistTarget={SHORTLIST_TARGET}
              tab={view === 'control-positions' ? 'positions' : 'overview'}
              onTabChange={(tab) => setView(tab === 'positions' ? 'control-positions' : 'control')}
              onBack={() => setView('discover')}
              onBuildMix={() => setView(matchedValidators.length ? 'plan' : 'discover')}
            />
          </ErrorBoundary>
        </Suspense>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {topBar}

      <p className="visually-hidden" role="status" aria-live="polite">{announcement}</p>

      {missedPath && (
        <div className="route-miss" role="status">
          <CircleAlert size={15} />
          <p>There’s nothing at <code>{missedPath}</code>. Here’s the deck instead.</p>
          <button type="button" onClick={() => setMissedPath('')} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      <main className="discover-layout">
        <section className="intro-column">
          <div className="intro-copy">
            <div className="live-label"><span className={feed?.live ? 'live' : ''} /> {!feed ? 'Connecting to mainnet' : feed.live ? 'Mainnet · live epoch' : 'Demo snapshot'}</div>
            <h1>Don’t just stake.<br /><em>Date around.</em></h1>
            <p>Meet active NEAR validators. Ten right-swipes is the suggested mix—go past it if you like. Eight of every ten cards are long-tail pools: the network doesn’t need more stake where it already sits.</p>
          </div>

          <div className="capture-card">
            <div className="capture-icon"><ShieldHalf size={22} /><span>33%</span></div>
            <div><p className="kicker">Excluded capture line · 33%</p><strong>{feed?.capture33Count ?? '…'} validators</strong><small>{feed?.capture33Count ? `The top ${feed.capture33Count} currently reach one-third of active stake, so NearStake removes them from discovery.` : 'Calculating and excluding the smallest top-validator coalition that reaches one-third of active stake.'}</small></div>
          </div>

          <div className="how-it-works">
            <p className="kicker">How NearStake works</p>
            <ol>
              <li><span>01</span><p><strong>Meet the pool</strong>Real epoch stats, actual fee, a little personality.</p></li>
              <li><span>02</span><p><strong>Aim for ten</strong>A suggestion, not a cap. Build after your first match or your fortieth.</p></li>
              <li><span>03</span><p><strong>Spread the love</strong>Tune percentages and sign direct stakes in your wallet.</p></li>
            </ol>
          </div>

          <div className="chain-note"><ShieldCheck size={18} /><p>Stats come from NEAR mainnet via <strong>NEAR Kit</strong>. NearStake never holds funds.</p></div>
        </section>

        <section className="deck-column">
          <div className="deck-heading">
            <div><Shuffle size={16} /><span>{validators.length
              ? targetReached
                ? `${likedIds.length} matches · ${currentIndex} seen`
                : `${likedIds.length} of ${SHORTLIST_TARGET} matches · ${currentIndex} seen`
              : 'Randomizing stake bands'}</span></div>
            {feed?.epochStartHeight !== undefined && epochClock.progress !== undefined && (
              <span
                className={`epoch-pulse${epochClock.rolled ? ' rolled' : ''}`}
                title={epochClock.rolled
                  ? 'The chain has moved into a new epoch — rewards are posting. Refresh to deal the new set.'
                  : `Epoch progress ${Math.round(epochClock.progress * 100)}% — estimated ${formatEta(epochClock.etaMs ?? 0)} until rewards post.`}
              >
                <span className="epoch-track"><span className="epoch-fill" style={{ transform: `scaleX(${epochClock.progress})` }} /></span>
                {epochClock.rolled ? 'rewards posting · refresh' : `rewards in ${formatEta(epochClock.etaMs ?? 0)}`}
              </span>
            )}
            <div className="progress-track"><span style={{ transform: `scaleX(${Math.min(1, likedIds.length / SHORTLIST_TARGET)})` }} /></div>
            {/* A block height, not an epoch id — NEAR epoch ids are base58
                hashes, so labelling this "epoch" invited a comparison it does
                not support. "epoch from block N" said it precisely and was two
                characters too long: it wrapped, and took the whole status row
                to two lines with it. The word that carries the correction is
                "block"; the rest belongs in the tooltip. */}
            {feed && (
              <small title={`Block height the current epoch started at (${feed.epochStartHeight.toLocaleString()})`}>
                block {feed.epochStartHeight.toLocaleString()}
              </small>
            )}
          </div>

          {!feed && !loadingError && (
            <div className="loading-card"><LoaderCircle className="spin" /><h2>Reading the room…</h2><p>Fetching the current validator set and checking compatible staking pools.</p></div>
          )}

          {loadingError && (
            <div className="loading-card error-card"><h2>We lost the signal.</h2><p>{loadingError}</p><button type="button" onClick={() => void loadFeed()}>Try again</button></div>
          )}

          <AnimatePresence mode="wait" initial={false} custom={swipeDirection}>
            {currentValidator && (
              <motion.div key={currentValidator.accountId} custom={swipeDirection} variants={deckCardVariants} initial={false} animate="active" exit="exit" transition={{ duration: .24 }}>
                <SwipeCard validator={currentValidator} nextValidator={nextValidator} onSwipe={swipe} onOpenProfile={() => openProfile(currentValidator.accountId)} />
              </motion.div>
            )}
          </AnimatePresence>

          {currentValidator && targetReached && (
            <p className="target-note" role="status">
              {atCapacity
                ? `That is the ${SHORTLIST_MAX}-validator ceiling — weights are whole percentages, so the mix cannot go further.`
                : <>You’ve passed ten. Keep going as long as you like, or <button type="button" onClick={() => setView('plan')}>build the mix</button>.</>}
            </p>
          )}

          {currentValidator && likedIds.length > 0 && (
            <button className="mobile-plan-shortcut" type="button" onClick={() => setView('plan')}>
              Build {targetReached ? '' : 'early '}with {likedIds.length} <ArrowRight size={16} />
            </button>
          )}

          {feed && !currentValidator && (
            <div className="end-card">
              <span className="end-spark"><Sparkles size={28} /></span>
              <p className="kicker">Full validator set explored</p>
              <h2>{likedIds.length === 0
                ? 'No matches yet.'
                : `${likedIds.length} made the cut.`}</h2>
              <p>{likedIds.length === 0
                ? 'You passed on every compatible pool. Take another shuffled lap and give the small ones a second look.'
                : 'You reached the end of the current compatible pool set. Take another shuffled lap to revisit the passes, or start allocating.'}</p>
              <div className="end-card-actions">
                {likedIds.length > 0 && <button className="primary-action" type="button" onClick={() => setView('plan')}>Build my {likedIds.length}-validator mix <ArrowRight size={17} /></button>}
                <button className="secondary-action" type="button" onClick={restart}><RotateCcw size={17} /> Take another lap</button>
              </div>
            </div>
          )}
        </section>

        <aside className="shortlist-column">
          <div className="shortlist-heading">
            <div><Heart size={18} fill="currentColor" /><span>Your shortlist</span></div>
            <strong>{likedIds.length.toString().padStart(2, "0")}<small> / {SHORTLIST_TARGET} target</small></strong>
          </div>

          {matchedValidators.length === 0 ? (
            <div className="empty-shortlist"><span>♡</span><p>Right-swiped validators will wait for you here.</p></div>
          ) : (
            <div className="match-list">
              <AnimatePresence initial={false}>
                {matchedValidators.map((validator, index) => (
                  <motion.div className="match-chip" key={validator.accountId} initial={{ opacity: 0, x: 15 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 15 }}>
                    <span className={`match-number accent-${validator.accent}`}>{index + 1}</span>
                    <div><strong>{validator.accountId}</strong><small>{validator.stakeSharePercent === undefined ? `${validator.uptime.toFixed(2)}% performance` : `${validator.stakeSharePercent.toFixed(2)}% stake · ${validator.uptime.toFixed(2)}% performance`}</small></div>
                    <div className="match-chip-actions">
                      {validator.ownerVerified && <BadgeCheck className="match-verified" size={16} aria-label="Verified owner" />}
                      <button type="button" onClick={() => removeFromShortlist(validator.accountId)} aria-label={`Remove ${validator.accountId} from shortlist`} title="Remove from shortlist">
                        <X size={14} />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}

          <div className="shortlist-footer">
            <div><span>Passed</span><strong>{passed}</strong></div>
            <div><span>Pool cards left</span><strong>{Math.max(0, validators.length - currentIndex)}</strong></div>
          </div>

          {likedIds.length > 0 && (
            <button className="plan-shortcut" type="button" onClick={() => setView('plan')}>
              {targetReached ? `Tune ${likedIds.length}-validator mix` : `Build early · ${likedIds.length}/${SHORTLIST_TARGET}`} <ArrowRight size={16} />
            </button>
          )}
          <p className="keyboard-hint"><kbd>←</kbd><kbd>→</kbd> works too</p>
        </aside>
      </main>

      {profileInitialized && (
        <Suspense fallback={null}>
          <ErrorBoundary label="The full profile" onReset={closeProfile}>
            <FullProfile
              validator={selectedProfile ? validatorsById.get(selectedProfile) : undefined}
              shared={sharedProfileOpen}
              onClose={closeProfile}
              onDecision={(direction) => {
                setSelectedProfile(undefined);
                swipe(direction);
              }}
            />
          </ErrorBoundary>
        </Suspense>
      )}
    </div>
  );
};

function RouteLoading({ label }: { label: string }) {
  return (
    <main className="route-loading" role="status" aria-live="polite">
      <LoaderCircle className="spin" size={26} />
      <strong>{label}…</strong>
      <span>Checking the latest on-chain state.</span>
    </main>
  );
}

function TopBar({ onOpenStudio, onOpenControl }: { onOpenStudio: () => void; onOpenControl: () => void }) {
  return (
    <header className="topbar">
      <a className="brand" href="/" aria-label="NearStake home"><span className="brand-mark"><NearSymbol /></span><span>NEAR<em>STAKE</em></span></a>
      <div className="topbar-center"><span>Sexy validators <b>NEAR</b> you</span><Sparkles size={14} /></div>
      <nav>
        <button className="control-link" type="button" aria-label="Control center" onClick={onOpenControl}><Gauge size={15} /><span>Control center</span></button>
        <button className="owner-link" type="button" onClick={onOpenStudio} aria-label="I run a validator"><BadgeCheck size={15} /><span>I run a validator</span></button>
        <WalletButton />
      </nav>
    </header>
  );
}

export default Home;
