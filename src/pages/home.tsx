import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { Activity, ArrowRight, BadgeCheck, Heart, Landmark, LoaderCircle, RotateCcw, ShieldCheck, ShieldHalf, Shuffle, Sparkles, X } from 'lucide-react';
import { SwipeCard } from '@/components/SwipeCard';
import { WalletButton } from '@/components/WalletButton';
import { CREATOR_SHORTLIST_LIMIT } from '@/config';
import { addToShortlist, shortlistLimit } from '@/lib/shortlist';
import { fetchValidatorFeed, getPoolMetadata } from '@/lib/validators';
import { updateCurrentEpochValidator } from '@/lib/validatorHistory';
import type { SavedValidatorProfile, ValidatorFeed } from '@/types';

type View = 'discover' | 'plan' | 'portfolio' | 'control';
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
const OwnerStudio = lazy(() => import('@/components/OwnerStudio').then((module) => ({ default: module.OwnerStudio })));
const StakePortfolio = lazy(() => import('@/components/StakePortfolio').then((module) => ({ default: module.StakePortfolio })));

const Home = () => {
  const [feed, setFeed] = useState<ValidatorFeed>();
  const [loadingError, setLoadingError] = useState('');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [passed, setPassed] = useState(0);
  const [swipeDirection, setSwipeDirection] = useState<SwipeDirection>('left');
  const [view, setView] = useState<View>('discover');
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioInitialized, setStudioInitialized] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<string>();
  const [profileInitialized, setProfileInitialized] = useState(false);

  const closeStudio = useCallback(() => setStudioOpen(false), []);
  const closeProfile = useCallback(() => setSelectedProfile(undefined), []);
  const openStudio = useCallback(() => {
    setStudioInitialized(true);
    setStudioOpen(true);
  }, []);
  const openProfile = useCallback((accountId: string) => {
    setProfileInitialized(true);
    setSelectedProfile(accountId);
  }, []);

  const loadFeed = useCallback(async () => {
    setLoadingError('');
    try {
      setFeed(await fetchValidatorFeed());
    } catch (error) {
      setLoadingError(error instanceof Error ? error.message : 'Could not load the validator set.');
    }
  }, []);

  useEffect(() => { void loadFeed(); }, [loadFeed]);

  const validators = useMemo(() => feed?.validators ?? [], [feed]);
  const activeShortlistLimit = shortlistLimit(likedIds);
  const shortlistComplete = likedIds.length >= activeShortlistLimit;
  const currentValidator = shortlistComplete ? undefined : validators[currentIndex];
  const matchedValidators = useMemo(
    () => {
      const validatorsById = new Map(validators.map((validator) => [validator.accountId, validator]));
      if (feed?.creatorValidator) validatorsById.set(feed.creatorValidator.accountId, feed.creatorValidator);
      return likedIds.flatMap((accountId) => {
        const validator = validatorsById.get(accountId);
        return validator ? [validator] : [];
      });
    },
    [feed?.creatorValidator, likedIds, validators],
  );

  const addValidatorToShortlist = useCallback((accountId: string) => {
    setLikedIds((ids) => addToShortlist(ids, accountId));
  }, []);

  useEffect(() => {
    if (!currentValidator || currentValidator.ownerId) return;
    let cancelled = false;
    void getPoolMetadata(currentValidator.accountId).then((metadata) => {
      if (cancelled) return;
      setFeed((current) => current ? {
        ...current,
        validators: current.validators.map((validator) => {
          if (validator.accountId !== currentValidator.accountId) return validator;
          const updated = { ...validator, ...metadata };
          updateCurrentEpochValidator(updated, current.epochStartHeight);
          return updated;
        }),
      } : current);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [currentValidator]);

  const swipe = useCallback((direction: 'left' | 'right') => {
    if (!currentValidator) return;
    setSwipeDirection(direction);
    if (direction === 'right') {
      setLikedIds((ids) => addToShortlist(ids, currentValidator.accountId));
    } else {
      setPassed((count) => count + 1);
    }
    setCurrentIndex((index) => index + 1);
  }, [currentValidator]);

  const removeFromShortlist = useCallback((accountId: string) => {
    setLikedIds((ids) => ids.filter((id) => id !== accountId));
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (studioOpen || selectedProfile || view !== 'discover' || !currentValidator) return;
      if (event.key === 'ArrowLeft') swipe('left');
      if (event.key === 'ArrowRight') swipe('right');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentValidator, selectedProfile, studioOpen, swipe, view]);

  const restart = () => {
    setCurrentIndex(0);
    setLikedIds([]);
    setPassed(0);
    setView('discover');
  };

  const ownerProfileSaved = (profile: SavedValidatorProfile) => {
    setFeed((current) => current ? {
      ...current,
      validators: current.validators.map((validator) => validator.accountId === profile.poolId ? {
        ...validator,
        title: profile.title,
        tagline: profile.tagline,
        bio: profile.bio,
        funFact: profile.funFact,
        mediaUrl: profile.mediaUrl || undefined,
        mediaKind: profile.mediaKind,
        media: profile.media,
        ownerVerified: true,
        profilePublication: profile.publication,
      } : validator),
    } : current);
  };

  if (view === 'plan' && matchedValidators.length > 0) {
    return (
      <div className="app-shell">
        <TopBar onOpenStudio={openStudio} onOpenPortfolio={() => setView('portfolio')} onOpenControl={() => setView('control')} />
        <Suspense fallback={<RouteLoading label="Opening your allocation builder" />}><AllocationBuilder validators={matchedValidators} creatorValidator={feed?.creatorValidator} maxValidators={CREATOR_SHORTLIST_LIMIT} onAddValidator={addValidatorToShortlist} onBack={() => setView('discover')} onStartOver={restart} /></Suspense>
        {studioInitialized && <Suspense fallback={null}><OwnerStudio open={studioOpen} onClose={closeStudio} onSaved={ownerProfileSaved} /></Suspense>}
      </div>
    );
  }

  if (view === 'portfolio') {
    return (
      <div className="app-shell">
        <TopBar onOpenStudio={openStudio} onOpenPortfolio={() => setView('portfolio')} onOpenControl={() => setView('control')} />
        <Suspense fallback={<RouteLoading label="Reading your staking portfolio" />}><StakePortfolio shortlist={matchedValidators} shortlistTarget={activeShortlistLimit} onBack={() => setView('discover')} onBuildMix={() => setView(matchedValidators.length ? 'plan' : 'discover')} /></Suspense>
        {studioInitialized && <Suspense fallback={null}><OwnerStudio open={studioOpen} onClose={closeStudio} onSaved={ownerProfileSaved} /></Suspense>}
      </div>
    );
  }

  if (view === 'control') {
    return (
      <div className="app-shell">
        <TopBar onOpenStudio={openStudio} onOpenPortfolio={() => setView('portfolio')} onOpenControl={() => setView('control')} />
        <Suspense fallback={<RouteLoading label="Reconciling the control room" />}><ControlRoom shortlist={matchedValidators} onBack={() => setView('discover')} onOpenPortfolio={() => setView('portfolio')} onBuildMix={() => setView(matchedValidators.length ? 'plan' : 'discover')} /></Suspense>
        {studioInitialized && <Suspense fallback={null}><OwnerStudio open={studioOpen} onClose={closeStudio} onSaved={ownerProfileSaved} /></Suspense>}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TopBar onOpenStudio={openStudio} onOpenPortfolio={() => setView('portfolio')} onOpenControl={() => setView('control')} />

      <main className="discover-layout">
        <section className="intro-column">
          <div className="intro-copy">
            <div className="live-label"><span className={feed?.live ? 'live' : ''} /> {!feed ? 'Connecting to mainnet' : feed.live ? 'Mainnet · live epoch' : 'Demo snapshot'}</div>
            <h1>Don’t just stake.<br /><em>Date around.</em></h1>
            <p>Meet active NEAR validators and aim for ten right-swipes—or turn it up to eleven with the creator pool.</p>
          </div>

          <div className="capture-card">
            <div className="capture-icon"><ShieldHalf size={22} /><span>33%</span></div>
            <div><p className="kicker">Excluded capture line · 33%</p><strong>{feed?.capture33Count ?? '…'} validators</strong><small>{feed?.capture33Count ? `The top ${feed.capture33Count} currently reach one-third of active stake, so Poolside removes them from discovery.` : 'Calculating and excluding the smallest top-validator coalition that reaches one-third of active stake.'}</small></div>
          </div>

          <div className="how-it-works">
            <p className="kicker">How Poolside works</p>
            <ol>
              <li><span>01</span><p><strong>Meet the pool</strong>Real epoch stats, actual fee, a little personality.</p></li>
              <li><span>02</span><p><strong>Find up to ten</strong>Keep swiping, or build early after your first match.</p></li>
              <li><span>03</span><p><strong>Spread the love</strong>Tune percentages and sign direct stakes in your wallet.</p></li>
            </ol>
          </div>

          <div className="chain-note"><ShieldCheck size={18} /><p>Stats come from NEAR mainnet via <strong>NEAR Kit</strong>. Poolside never holds funds.</p></div>
        </section>

        <section className="deck-column" aria-live="polite">
          <div className="deck-heading">
            <div><Shuffle size={16} /><span>{validators.length ? `${likedIds.length} of ${activeShortlistLimit} matches · ${currentIndex} seen` : 'Randomizing stake bands'}</span></div>
            <div className="progress-track"><span style={{ transform: `scaleX(${Math.min(1, likedIds.length / activeShortlistLimit)})` }} /></div>
            {feed && <small>epoch {feed.epochStartHeight.toLocaleString()}</small>}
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
                <SwipeCard validator={currentValidator} nextValidator={validators[currentIndex + 1]} onSwipe={swipe} onOpenProfile={() => openProfile(currentValidator.accountId)} />
              </motion.div>
            )}
          </AnimatePresence>

          {currentValidator && likedIds.length > 0 && (
            <button className="mobile-plan-shortcut" type="button" onClick={() => setView('plan')}>
              Build early with {likedIds.length} <ArrowRight size={16} />
            </button>
          )}

          {feed && !currentValidator && (
            <div className="end-card">
              <span className="end-spark"><Sparkles size={28} /></span>
              <p className="kicker">{shortlistComplete ? `Shortlist complete · ${likedIds.length}/${activeShortlistLimit}` : 'Full validator set explored'}</p>
              <h2>{shortlistComplete ? likedIds.length === CREATOR_SHORTLIST_LIMIT ? 'Eleven matches. One louder mix.' : 'Ten matches. One diversified plan.' : `${likedIds.length} of ${activeShortlistLimit} made the cut.`}</h2>
              <p>{shortlistComplete ? 'Now choose how much of your stake each validator gets.' : 'You reached the end of the current compatible pool set. Take another shuffled lap to revisit the passes.'}</p>
              {shortlistComplete ? (
                <button className="primary-action" type="button" onClick={() => setView('plan')}>Build my {likedIds.length}-validator mix <ArrowRight size={17} /></button>
              ) : (
                <div className="end-card-actions">
                  {likedIds.length > 0 && <button className="primary-action" type="button" onClick={() => setView('plan')}>Build with {likedIds.length} <ArrowRight size={17} /></button>}
                  <button className="secondary-action" type="button" onClick={restart}><RotateCcw size={17} /> Take another lap</button>
                </div>
              )}
            </div>
          )}
        </section>

        <aside className="shortlist-column">
          <div className="shortlist-heading">
            <div><Heart size={18} fill="currentColor" /><span>Your shortlist</span></div>
            <strong>{likedIds.length.toString().padStart(2, '0')}<small> / {activeShortlistLimit}</small></strong>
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
              {shortlistComplete ? `Tune ${likedIds.length}-validator mix` : `Build early · ${likedIds.length}/${activeShortlistLimit}`} <ArrowRight size={16} />
            </button>
          )}
          <p className="keyboard-hint"><kbd>←</kbd><kbd>→</kbd> works too</p>
        </aside>
      </main>

      {studioInitialized && <Suspense fallback={null}><OwnerStudio open={studioOpen} onClose={closeStudio} onSaved={ownerProfileSaved} /></Suspense>}
      {profileInitialized && (
        <Suspense fallback={null}>
          <FullProfile
            validator={validators.find((validator) => validator.accountId === selectedProfile)}
            onClose={closeProfile}
            onDecision={(direction) => {
              setSelectedProfile(undefined);
              swipe(direction);
            }}
          />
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

function TopBar({ onOpenStudio, onOpenPortfolio, onOpenControl }: { onOpenStudio: () => void; onOpenPortfolio: () => void; onOpenControl: () => void }) {
  return (
    <header className="topbar">
      <a className="brand" href="/" aria-label="Poolside home"><span className="brand-mark">P</span><span>POOL<em>SIDE</em></span></a>
      <div className="topbar-center"><span>Swipe right on decentralization</span><Sparkles size={14} /></div>
      <nav>
        <button className="control-link" type="button" onClick={onOpenControl}><Activity size={15} /><span>Control room</span></button>
        <button className="portfolio-link" type="button" onClick={onOpenPortfolio}><Landmark size={15} /><span>My stake</span></button>
        <button className="owner-link" type="button" onClick={onOpenStudio} aria-label="I run a validator"><BadgeCheck size={15} /><span>I run a validator</span></button>
        <WalletButton />
      </nav>
    </header>
  );
}

export default Home;
