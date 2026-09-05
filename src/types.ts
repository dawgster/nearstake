export type MediaKind = 'image' | 'video';
export type StakeBand = 'established' | 'mid-sized' | 'emerging';
export type DiscoveryView = 'discover' | 'plan' | 'control' | 'control-positions' | 'studio';

export interface ProfileMedia {
  kind: MediaKind;
  url: string;
}

export interface ValidatorProfile {
  accountId: string;
  ownerId?: string;
  stakeYocto: string;
  stakeSharePercent?: number;
  stakeBand: StakeBand;
  rank: number;
  uptime: number;
  feePercent?: number;
  /**
   * Gross annualized yield from the rewards the protocol actually paid this
   * validator for the previous epoch, when the RPC exposes them. The estimated
   * net APY is derived from this instead of the network-average fallback.
   */
  grossApyPercent?: number;
  blocksProduced: number;
  blocksExpected: number;
  chunksProduced: number;
  chunksExpected: number;
  /**
   * Most of the network only endorses: zero expected blocks *and* zero expected
   * chunks, with tens of thousands of expected endorsements. `performancePercent`
   * has always counted them, so the headline percentage was right while the
   * profile listed two rows of "0 / 0" and never showed the duty the number
   * actually came from.
   */
  endorsementsProduced: number;
  endorsementsExpected: number;
  title: string;
  tagline: string;
  bio: string;
  funFact: string;
  idealDelegator: string;
  accent: string;
  imagePosition: number;
  mediaUrl?: string;
  mediaKind?: MediaKind;
  media?: ProfileMedia[];
  ownerVerified?: boolean;
  profilePublication?: 'local' | 'remote';
}

export interface ValidatorFeed {
  validators: ValidatorProfile[];
  creatorValidator?: ValidatorProfile;
  epochStartHeight: number;
  live: boolean;
  capture33Count?: number;
  totalStakeYocto?: string;
}

export interface SavedValidatorProfile {
  poolId: string;
  ownerId: string;
  title: string;
  tagline: string;
  bio: string;
  funFact: string;
  mediaUrl: string;
  mediaKind: MediaKind;
  media?: ProfileMedia[];
  signature: string;
  publicKey: string;
  verifiedAt: string;
  publication?: 'local' | 'remote';
}

export interface Allocation {
  validatorId: string;
  weight: number;
  amountYocto: string;
}
