const titles = [
  'The quiet overachiever',
  'Your low-drama plus one',
  'The community mechanic',
  'An epoch romantic',
  'The reliable wildcard',
  'A very online introvert',
  'The decentralization date',
  'The steady hand',
];

const taglines = [
  'Online when it counts. Chill when it doesn’t.',
  'Looking for something long-term and compounding.',
  'Serious infrastructure. Extremely unserious profile.',
  'Small talk is temporary. Finality is forever.',
  'More independent operators, fewer single points of failure.',
  'Here for clean epochs and a healthier validator set.',
  'A little stake can make the network a lot less boring.',
  'Let’s produce blocks, not mixed signals.',
];

const bios = [
  'A current mainnet validator selected to give your staking shortlist a different weight class.',
  'An active pool with live production stats, ready for your own due diligence and allocation choices.',
  'Part of the current validator set. The chain provides the numbers; you provide the chemistry.',
  'A direct-delegation candidate for people who want to spread stake across more than one operator.',
];

const funFacts = [
  'Ideal first date: an entirely uneventful epoch.',
  'Never leaves a block on read.',
  'Love language: redundant power and prompt pings.',
  'Has strong opinions about dashboards after midnight.',
  'Can explain finality without making it weird.',
  'Favorite genre: proof-of-stake and synth pop.',
];

const idealDelegators = [
  'Diversifiers',
  'Uptime romantics',
  'Independent thinkers',
  'Long-term stakers',
  'Network gardeners',
];

const accents = ['tomato', 'cobalt', 'moss', 'saffron'] as const;

function hashAccount(accountId: string) {
  return Array.from(accountId).reduce((total, char) => ((total * 31) + char.charCodeAt(0)) >>> 0, 7);
}

// Derived from the account ID alone, never from deck position: a validator's
// personality, accent and hero crop are its identity across the shortlist, the
// allocation rows and the distribution bars, so they must survive a reshuffle.
export function profileCopyFor(accountId: string) {
  const seed = hashAccount(accountId);
  return {
    title: titles[seed % titles.length],
    tagline: taglines[(seed * 3) % taglines.length],
    bio: bios[seed % bios.length],
    funFact: funFacts[(seed * 5) % funFacts.length],
    idealDelegator: idealDelegators[seed % idealDelegators.length],
    accent: accents[seed % accents.length],
    imagePosition: seed % 4,
  };
}
