import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FullProfile } from '@/components/FullProfile';
import type { ValidatorProfile } from '@/types';

// The profile pulls a history trend, a fee-change radar and an instant-stake
// panel, none of which this file is about. Stub them so the assertions are
// about the production stats and nothing else.
vi.mock('@/lib/validatorHistory', () => ({
  fetchValidatorTrend: vi.fn(async () => undefined),
  validatorHistoryConfigured: () => false,
}));
vi.mock('@/hooks/useFeeChanges', () => ({ useFeeChanges: () => ({ byPoolId: {} }), isFeeChangeRecent: () => false, isFeeChangeWorthShowing: () => false }));
vi.mock('@/components/InstantStake', () => ({ InstantStake: () => null }));
vi.mock('@/lib/validators', () => ({ measureCurrentEpochsPerYear: vi.fn(async () => 1_200) }));
vi.mock('@/hooks/useShareProfile', () => ({ useShareProfile: () => ({ share: vi.fn(), shared: false }) }));

const profile = (overrides: Partial<ValidatorProfile> = {}): ValidatorProfile => ({
  accountId: 'pool.poolv1.near',
  stakeYocto: '40000000000000000000000000000',
  stakeBand: 'emerging',
  rank: 317,
  uptime: 91.05,
  blocksProduced: 0,
  blocksExpected: 0,
  chunksProduced: 0,
  chunksExpected: 0,
  endorsementsProduced: 24_012,
  endorsementsExpected: 26_372,
  title: 'A pool',
  tagline: 'A tagline',
  bio: 'A bio',
  funFact: 'A fun fact',
  idealDelegator: 'Diversifiers',
  accent: 'tomato',
  imagePosition: 0,
  ...overrides,
});

const duties = () => Array.from(document.querySelectorAll('.production-grid > div')).map((row) => row.textContent);

describe('FullProfile production stats', () => {
  // Most of mainnet only endorses. The profile listed blocks and chunks
  // unconditionally, so those pools showed two rows of "0 / 0" while the
  // epoch-performance percentage — which counts endorsements — sat above them
  // at 91%, sourced from a duty the page never mentioned.
  it('shows endorsements, and no empty block or chunk rows, for a chunk validator', () => {
    render(<FullProfile validator={profile()} onClose={() => undefined} onDecision={() => undefined} />);

    expect(duties()).toEqual(['Endorsements this epoch24,012 / 26,372']);
    expect(screen.getByText('Endorsements produced')).toBeInTheDocument();
  });

  it('shows every duty a block producer is actually assigned', () => {
    render(<FullProfile
      validator={profile({ blocksProduced: 112, blocksExpected: 112, chunksProduced: 1_817, chunksExpected: 1_820 })}
      onClose={() => undefined} onDecision={() => undefined}
    />);

    expect(duties()).toEqual([
      'Blocks this epoch112 / 112',
      'Chunks this epoch1,817 / 1,820',
      'Endorsements this epoch24,012 / 26,372',
    ]);
    expect(screen.getByText('Blocks + chunks + endorsements produced')).toBeInTheDocument();
  });

  it('does not claim a duty a validator was never assigned', () => {
    render(<FullProfile
      validator={profile({ blocksProduced: 112, blocksExpected: 112, endorsementsProduced: 0, endorsementsExpected: 0 })}
      onClose={() => undefined} onDecision={() => undefined}
    />);

    expect(duties()).toEqual(['Blocks this epoch112 / 112']);
    expect(screen.getByText('Blocks produced')).toBeInTheDocument();
  });
});
