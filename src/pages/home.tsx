import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { Activity, ArrowRight, BadgeCheck, Heart, Landmark, LoaderCircle, RotateCcw, ShieldCheck, ShieldHalf, Shuffle, Sparkles, X } from 'lucide-react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { SwipeCard } from '@/components/SwipeCard';
import { WalletButton } from '@/components/WalletButton';
import { SHORTLIST_MAX, SHORTLIST_TARGET } from '@/config';
import { pathForView, mixIdFromPath, mixPath, validatorIdFromPath, validatorPath, viewFromPath } from '@/lib/navigation';
import { recordProfileEvent } from '@/lib/profileAnalytics';
import { resolveProfileMedia } from '@/lib/profileRepository';
import { formatEta, useEpochClock } from '@/hooks/useEpochClock';
import { clearSession, readSession, restoreDeckOrder, writeSession, type DiscoverySession } from '@/lib/session';
import { addToShortlist, shortlistAtCapacity } from '@/lib/shortlist';
import { fetchSharedValidator, fetchValidatorFeed, getPoolMetadata, MIN_PERFORMANCE_PERCENT, reshuffleValidatorDeck } from '@/lib/validators';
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
const ControlRoom = lazy(() => import('@/components/ControlRoom').then((module) => ({ default: module.ControlRoom })));
const FullProfile = lazy(() => import('@/components/FullProfile').then((module) => ({ default: module.FullProfile })));
const MixPage = lazy(() => import('@/components/MixPage').then((module) => ({ default: module.MixPage })));
const OwnerStudio = lazy(() => import('@/components/OwnerStudio').then((module) => ({ default: module.OwnerStudio })));
const StakePortfolio = lazy(() => import('@/components/StakePortfolio').then((module) => ({ default: module.StakePortfolio })));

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
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioInitialized, setStudioInitialized] = useState(false);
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

  const closeStudio = useCallback(() => setStudioOpen(false), []);
  const closeProfile = useCallback(() => {
    setSelectedProfile(undefined);
    setSharedProfileOpen(false);
  }, []);
  const openStudio = useCallback(() => {
    setStudioInitialized(true);
    setStudioOpen(true);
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
  // accumulated in this browser.
  useEffect(() => { dropLegacyLocalHistory(); }, []);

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
  // by the time the next card is the one being decided on.
  useEffect(() => {
    const pending = [currentValidator, nextValidator].filter(
      (validator): validator is ValidatorProfile => Boolean(validator) && !validator?.ownerId,
    );
    if (!pending.length) return undefined;

    let cancelled = false;
    pending.forEach((target) => {
      void getPoolMetadata(target.accountId).then((metadata) => {
        if (cancelled) return;
        setFeed((current) => current ? {
          ...current,
          validators: current.validators.map((validator) => (
            validator.accountId === target.accountId ? { ...validator, ...metadata } : validator
          )),
        } : current);
      }).catch(() => undefined);
    });
    return () => { cancelled = true; };
  }, [currentValidator, nextValidator]);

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
      if (studioOpen || selectedProfile || view !== 'discover' || !currentValidator) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'ArrowLeft') swipe('left');
      if (event.key === 'ArrowRight') swipe('right');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentValidator, selectedProfile, studioOpen, swipe, view]);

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

  const studio = studioInitialized && (
    <Suspense fallback={null}>
      <ErrorBoundary label="The owner studio">
        <OwnerStudio open={studioOpen} onClose={closeStudio} onSaved={ownerProfileSaved} />
      </ErrorBoundary>
    </Suspense>
  );

  const topBar = (
    <TopBar
      // A shared mix is not one of the nav destinations, so nothing is current.
      active={mixId ? undefined : view}
      onOpenStudio={openStudio}
      onOpenPortfolio={() => setView('portfolio')}
      onOpenControl={() => setView('control')}
    />
  );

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
        {studio}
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
        {studio}
      </div>
    );
  }

  if (view === 'portfolio') {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Reading your staking portfolio" />}>
          <ErrorBoundary label="Your staking portfolio" onReset={() => setView('discover')}>
            <StakePortfolio shortlist={matchedValidators} shortlistTarget={SHORTLIST_TARGET} onBack={() => setView('discover')} onBuildMix={() => setView(matchedValidators.length ? 'plan' : 'discover')} />
          </ErrorBoundary>
        </Suspense>
        {studio}
      </div>
    );
  }

  if (view === 'control') {
    return (
      <div className="app-shell">
        {topBar}
        <Suspense fallback={<RouteLoading label="Reconciling the control room" />}>
          <ErrorBoundary label="The control room" onReset={() => setView('discover')}>
            <ControlRoom shortlist={matchedValidators} onBack={() => setView('discover')} onOpenPortfolio={() => setView('portfolio')} onBuildMix={() => setView(matchedValidators.length ? 'plan' : 'discover')} />
          </ErrorBoundary>
        </Suspense>
        {studio}
      </div>
    );
  }

  return (
    <div className="app-shell">
      {topBar}

      <p className="visually-hidden" role="status" aria-live="polite">{announcement}</p>

      <main id="main-content" className="discover-layout">
        <section className="intro-column">
          <div className="intro-copy">
            <div className="live-label"><span className={feed ? 'live' : ''} /> {feed ? 'Mainnet · live epoch' : loadingError ? 'Mainnet unreachable' : 'Connecting to mainnet'}</div>
            <h1>Don’t just stake.<br /><em>Date around.</em></h1>
            <p>Meet active NEAR validators. Ten right-swipes is the suggested mix—go past it if you like. Eight of every ten cards are long-tail pools: the network doesn’t need more stake where it already sits.</p>
          </div>

          <div className="capture-card">
            <div className="capture-icon"><ShieldHalf size={22} /><span>33%</span></div>
            {/* Until the count is in there is no number to headline, so the
                slot holds its shape rather than printing an ellipsis as if it
                were the figure. */}
            <div><p className="kicker">Excluded capture line · 33%</p>{feed?.capture33Count
              ? <strong>{feed.capture33Count} validator{feed.capture33Count === 1 ? '' : 's'}</strong>
              : loadingError
                ? <strong className="value-unavailable">Unavailable</strong>
                : <strong className="value-pending"><span className="value-skeleton" /></strong>}<small>{feed?.capture33Count
              ? `The top ${feed.capture33Count} currently reach${feed.capture33Count === 1 ? 'es' : ''} one-third of active stake, so NearStake removes ${feed.capture33Count === 1 ? 'it' : 'them'} from discovery.`
              : loadingError
                ? 'The coalition is measured from the live validator set, which could not be read.'
                : 'Calculating and excluding the smallest top-validator coalition that reaches one-third of active stake.'}</small></div>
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
              : loadingError ? 'No deck to shuffle' : 'Randomizing stake bands'}</span></div>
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
            {feed && <small>epoch {feed.epochStartHeight.toLocaleString()}</small>}
          </div>

          {!feed && !loadingError && (
            <div className="loading-card"><LoaderCircle className="spin" /><h2>Reading the room…</h2><p>Fetching the current validator set and checking compatible staking pools.</p></div>
          )}

          {loadingError && (
            <div className="loading-card error-card" role="alert"><h2>We lost the signal.</h2><p>{loadingError}</p><button type="button" onClick={() => void loadFeed()}>Try again</button></div>
          )}

          {feed && validators.length === 0 && (
            <div className="loading-card empty-set-card" role="status">
              <h2>No pools to deal.</h2>
              <p>Mainnet answered for epoch {feed.epochStartHeight.toLocaleString()}, but none of its validators are eligible right now: a compatible staking pool, outside the capture coalition, at {MIN_PERFORMANCE_PERCENT}% performance or better.</p>
              <button type="button" onClick={() => void loadFeed()}>Check again</button>
            </div>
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

          {/* Lives with the deck rather than the shortlist rail: the rail is
              hidden below 1100px, but the arrow keys still work there. */}
          {currentValidator && <p className="keyboard-hint"><kbd>←</kbd><kbd>→</kbd> works too</p>}

          {feed && validators.length > 0 && !currentValidator && (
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
        </aside>
      </main>

      {studio}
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
    <main id="main-content" className="route-loading" role="status" aria-live="polite">
      <LoaderCircle className="spin" size={26} />
      <strong>{label}…</strong>
      <span>Checking the latest on-chain state.</span>
    </main>
  );
}

// The destination labels collapse to icons below 760px, so each one carries an
// aria-label matching its visible text: without it the button is announced as
// an unnamed control on exactly the viewport where the text is gone.
function TopBar({ active, onOpenStudio, onOpenPortfolio, onOpenControl }: { active?: DiscoveryView; onOpenStudio: () => void; onOpenPortfolio: () => void; onOpenControl: () => void }) {
  return (
    <header className="topbar">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <a className="brand" href="/" aria-label="NearStake home"><span className="brand-mark">N</span><span>NEAR<em>STAKE</em></span></a>
      <div className="topbar-center"><span>Sexy validators <b>NEAR</b> you</span><Sparkles size={14} /></div>
      <nav>
        <button className="control-link" type="button" onClick={onOpenControl} aria-label="Control room" title="Control room" aria-current={active === 'control' ? 'page' : undefined}><Activity size={15} /><span>Control room</span></button>
        <button className="portfolio-link" type="button" onClick={onOpenPortfolio} aria-label="My stake" title="My stake" aria-current={active === 'portfolio' ? 'page' : undefined}><Landmark size={15} /><span>My stake</span></button>
        <button className="owner-link" type="button" onClick={onOpenStudio} aria-label="I run a validator" title="I run a validator"><BadgeCheck size={15} /><span>I run a validator</span></button>
        <WalletButton />
      </nav>
    </header>
  );
}

export default Home;
