# Product

## Register

product

## Platform

web

## Users

NearStake is for NEAR holders who already stake, or are ready to stake, and want to diversify across independent validators without giving up self-custody. They need an approachable way to evaluate validators, assemble a shortlist, choose allocations, and act from their own wallet.

## Product Purpose

NearStake helps a user create and submit a diversified direct-staking allocation. It turns live validator discovery into a guided selection flow, then carries the chosen validators into allocation, wallet approval, and ongoing stake management without holding user funds.

Success means a user can move from an unfamiliar validator set to an informed multi-validator allocation they understand and confidently submit.

## Positioning

NearStake makes diversified, self-custodial NEAR staking approachable by turning validator discovery into an informed, playful selection flow.

## Name and tagline

**NearStake** — *Sexy validators NEAR you.* Shipping at `nearstake.date`.

The tagline parodies "hot singles in your area," the most recognisable line in dating-adjacent advertising, with `NEAR` doing double duty as the chain and the preposition. The `.date` domain completes the joke without the product name having to carry it.

Register note: the spam-ad voice belongs on the consumer discovery surface. The validator owner studio addresses professional infrastructure operators signing NEP-413 proofs, and stays dry there — the same split already required by design principle 4 (playful about discovery, precise about money).

## Brand Personality

Playful, transparent, and safety-conscious. Dating-app parody is part of the product's charm: the voice may be unserious and memorable while transaction states, validator evidence, and staking risks remain precise.

## Anti-references

NearStake should not resemble casino-like crypto hype or a needlessly dense institutional finance dashboard. It should avoid speculative urgency, opaque promises, and complexity presented as sophistication.

## Design Principles

1. **Make diversification feel approachable.** Use familiar, playful interaction to lower the barrier to comparing validators and building a mix.

   Discovery is deliberately weighted toward the long tail. Eight of every ten cards are emerging pools, and the bands are cut at 50% and 80% of cumulative eligible *stake* rather than by validator count, so "emerging" describes a pool's real position in the distribution instead of an arbitrary rank percentile. Showing the largest operators in proportion to their number would quietly reinforce the concentration this product exists to reduce.

   Eligibility is judged across every duty the protocol assigns, endorsements included. Under stateless validation most staking pools are chunk validators that never produce a block, and scoring only blocks and chunks excludes them — on current mainnet that is most of the network and every validator below roughly 590k NEAR. A discovery tool that cannot see the small operators cannot send stake to them.
2. **Let evidence close the decision.** Personality earns attention, but current validator data, fees, concentration context, and pool compatibility support the choice.
3. **Keep self-custody visible.** Make wallet approval, direct contract calls, reserves, and the fact that NearStake never holds funds easy to understand.
4. **Be playful about discovery and precise about money.** Humor can carry the experience, but balances, transaction finality, waiting periods, and unknown outcomes need literal language.
5. **Explain complexity at the moment it matters.** Reveal staking mechanics and safety constraints alongside the action they affect instead of front-loading protocol detail.
6. **Disclose house interests.** Any suggestion involving the NearStake creator’s validator must be visibly labeled, optional, and absent from allocations until the user explicitly adds it.
7. **Suggest a size, do not impose one.** Ten matches is the target the UI aims at, not a cap: the deck keeps dealing past it and the shortlist keeps accepting. The only hard stop is arithmetic — allocation weights are whole percentages totalling 100, so a mix cannot exceed 100 validators without silently dropping some. When a limit is real, say why it exists rather than presenting it as a rule.

## Accessibility & Inclusion

Target WCAG 2.2 AA. Support full keyboard operation, visible focus states, sufficient text and control contrast, reduced-motion preferences, and status communication that does not rely on color alone. Keep financial and protocol language understandable without requiring prior validator-operations expertise.
