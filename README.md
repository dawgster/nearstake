# NearStake

**Sexy validators NEAR you.** — [nearstake.date](https://nearstake.date)

Deployed at [nearstake-production.up.railway.app](https://nearstake-production.up.railway.app).

NearStake is a playful NEAR validator discovery and direct-staking prototype. People swipe through active mainnet staking pools, shortlist the ones they like, tune allocation weights, and submit one `deposit_and_stake` transaction per pool from their own wallet.

## What works

- Live current-validator data through `near-kit` and the NEAR `validators` RPC.
- Pool owner and reward-fee reads through the standard staking-pool `get_owner_id` and `get_reward_fee_fraction` view methods.
- NEAR Connect wallet attachment with `near-connect-hooks` and `@hot-labs/near-connect`.
- Pointer, touch, button, and keyboard swiping.
- An uncapped shuffled feed of every healthy active pool-shaped validator below the capture coalition. Validators arrive in repeating 1 established / 1 mid-sized / 8 emerging waves while those bands have enough candidates, so the long tail dominates discovery rather than merely appearing in it.
- A ten-match discovery target that is a suggestion rather than a cap. The deck keeps dealing past ten and the shortlist keeps accepting; any non-empty shortlist—including one pool—can open the allocation builder immediately. The only hard stop is 100 validators, where whole-percentage allocation weights would begin assigning 0% and silently dropping pools from the plan.
- Current stake, active-stake share, and a live concentration challenge showing the smallest validator coalition that controls 33% of active stake.
- A concentration guard that excludes that entire top 33% capture coalition from the swipe feed before randomization.
- Tinder-style full profiles with a swipeable photo/video story, richer validator production stats, and pass/shortlist decisions.
- Adjustable percentages that always total 100%.
- Exact string/`bigint` NEAR-to-yoctoNEAR conversion and deterministic residual allocation.
- Batched wallet review for direct `deposit_and_stake` calls.
- A dedicated Meta Pool Votes distribution mode that reads unused mpDAO voting power and existing validator positions, then plans `vote`, `rebalance`, and `unvote` calls against `mpdao-vote.near` under the `metastaking.app` validator application.
- A wallet-aware **Control center** — one page, two tabs. *Overview* carries growth, realized yield, target-versus-actual drift, an action inbox, Meta Pool vote deadlines, and an activity ledger with NEAR `FINAL` reconciliation and transaction receipts. *Positions* discovers existing pool relationships, verifies balances directly on each pool contract, separates currently staked / cooling-down / withdrawable NEAR, and runs the staged unstake, withdraw and rebalance. Both tabs share one on-chain read.
- Partial or full unstaking, one-click withdrawal of ready balances, and a resumable rebalance route from an existing pool into the saved validator mix.
- Diversification impact previews showing validator count, largest exposure, and effective validator count before the wallet opens.
- Meta Pool vote-expiry monitoring and the contract's exact `refresh_vote_timestamps` flow with its required 0.01 NEAR deposit.
- Multi-epoch validator scorecards from an indexed history service. The UI states how many epochs the index holds and does not invent windows it has not been given. Without the service configured it says so plainly and shows current-epoch figures only — see [`docs/validator-history-api.md`](docs/validator-history-api.md). Net-APY change is tracked across 7-day, 30-day and full-index windows, using each sample's indexed paid rewards once the index has them.
- A discovery session — shortlist, deck order, position and current view — that survives a page reload and a redirect wallet round trip for twelve hours.
- Real URLs for every view (`/`, `/plan`, `/control`, `/control/positions`, `/studio`; the retired `/portfolio` still resolves to the Positions tab), so deep links and the browser Back button work. Every validator also has a shareable `/validator/:id` page with per-validator Open Graph tags and a generated OG card image, an instant-stake panel in place of swipe decisions, and fire-and-forget view/stake analytics for the owner.
- A validator owner studio at its own route (`/studio`) with on-chain owner lookup, NEP-413 profile signing, NEAR Kit signature/key verification, and a gallery of up to six photos or videos — uploaded files or pasted HTTPS URLs. Each gallery item shows its own thumbnail and carries reorder and delete controls, and position one is the cover delegators see on the card. Files can be dropped onto the gallery to upload — or onto one row to replace it — and rows can be dragged by their handle to rearrange; the buttons remain the keyboard path for both. A configurable profile-service boundary supplies durable one-time nonces, publication, and upload storage; without it, uploads live in IndexedDB next to the browser-local profile. The studio also shows the owner how their shared profile is doing (link views, instant stakes).
- Responsive desktop and mobile layouts.

## Run it

```bash
npm install
npm run dev
```

Validation (also run on every push and pull request by `.github/workflows/ci.yml`):

```bash
npm run typecheck
npm test
npm run lint
npm run build
```

## Deploy

Railway builds the root `Dockerfile`: Node 22 for `npm run build`, then a small dependency-free Node server (`deploy/server.mjs`) serving `dist`. It exists because static nginx cannot do two things the product needs: inject per-validator Open Graph tags when crawlers unfurl a shared `/validator/:id` link, and generate each pool's OG card image (`/og/:id.png`, drawn with an embedded bitmap font — no canvas dependency). Otherwise it matches the old nginx setup: immutable hashed assets that genuinely 404, an SPA fallback for client-side routes, and the same security headers. `railway.toml` points at it and health-checks `/healthz`.

Two things the config exists to get right:

- **SPA fallback.** `/plan`, `/control`, `/control/positions` and `/studio` are client-side routes with no file behind them, so the server falls back to `index.html`. Without it a refresh or a shared deep link 404s. `/assets/` is deliberately excluded from that fallback — a missing hashed file must 404 rather than return an HTML body under a `.js` URL, cached for a year.
- **Build-time env.** Vite inlines `VITE_*` at build time, not runtime. Set `VITE_PROFILE_API_BASE_URL` and `VITE_VALIDATOR_HISTORY_API_BASE_URL` as Railway *variables before the build*, or the image ships with them empty and the app runs in local-profile mode with no history service. Changing them requires a rebuild, not a restart.

```bash
docker build -t nearstake .
docker run --rm -e PORT=8080 -p 8080:8080 nearstake
```

### Profile API service

The durable backend both optional services point at lives in [`service/`](service/): NEP-413 ownership-proofed profiles, media uploads, multi-epoch history indexing, and share analytics. It is a separate Railway service with its own Dockerfile, a mounted volume at `/data` (profiles, media, and the history index all live there — deleting the volume deletes them), and its own test + smoke suites. See [`service/README.md`](service/README.md).

## Renamed from Poolside

The app shipped earlier as Poolside. Two identifiers moved that are not just copy:

- **Browser storage** was prefixed `poolside:`. `src/lib/storageMigration.ts` copies each key to `nearstake:` once, at boot in `main.tsx` — before the first render, because `Home` reads the saved session while it renders. Without that ordering the migration would miss exactly the load that matters. It never overwrites data already under the new name, and it is safe to delete once no browser is likely to hold `poolside:` keys.
- **The NEP-413 signed payload** changed: the `recipient` is now `nearstake.date` and the message action is `nearstake.validator-profile.claim.v1`. Both are serialized into the bytes an owner signs, so **any profile signature issued under the old name no longer verifies**. Nothing was published remotely, so nothing needed re-signing — but a rename after real profiles exist would require owners to sign again.

## Known limits

- `index.html` ships a Content-Security-Policy, but `script-src` is permissive because `@hot-labs/near-connect` runs each wallet executor as inline script inside a sandboxed `srcdoc` iframe that inherits the page policy. It accepts a `cspNonce`, so `script-src` can be tightened once the app is served by something that can emit a per-response nonce.
- Gas is a flat 50 TGas for staking, Meta Pool votes and stake management, and the 0.25 NEAR reserve does not scale with transaction count. Neither has been benchmarked against mainnet burn.
- `voteExpiryStatus` normalizes contract timestamps by magnitude (ms, µs or ns) and refuses implausible values rather than mis-scaling them, but the unit `mpdao-vote.near` actually reports has not been confirmed against a live account.

## Safety model

NearStake is self-custodial: it never receives or holds funds. A connected wallet signs the direct staking transactions. The amount planner keeps a 0.25 NEAR UI reserve for gas and serializes attached deposits as exact yoctoNEAR strings.

Meta Pool mode does not directly move or stake the user's NEAR. It changes mpDAO voting positions that influence Meta Pool's vote-directed validator allocation. NearStake reads the current on-chain position immediately before submission, expresses voting power as exact 24-decimal integers, releases decreases before increases, and uses absolute `rebalance` targets for existing positions. Meta Pool still determines validator eligibility and applies delegation gradually under its own rules.

The portfolio uses FastNEAR only to discover pools an account has interacted with. Every displayed balance and withdrawal flag comes from that pool's authoritative `get_account` view. Before staking, voting, unstaking, refreshing, or withdrawing, NearStake records the intent. Wallet outcomes remain submitted or unknown until the Control Room checks the transaction and all receipts at NEAR `FINAL`; an interrupted wallet flow is never labeled failed merely because the browser did not receive a response. Rebalancing is intentionally not presented as atomic: unstake, wait four epochs, withdraw, and restake are separate wallet-approved stages. To avoid resetting a combined cooldown, NearStake asks the user to finish an existing unstake/withdraw cycle on a pool before starting another one there.

The validator-owner studio proves that the signing account matches the pool contract's on-chain owner and cryptographically verifies the NEP-413 signature. The production profile API service (see [`service/README.md`](service/README.md)) implements the contract documented in [`docs/profile-api.md`](docs/profile-api.md): single-use nonces, on-chain owner re-verification, on-chain proof that the signing key is a full-access key of that owner, signature verification, HTTPS media uploads, moderation, and aggregate share analytics. Point `VITE_PROFILE_API_BASE_URL` at it for durable publication. Without it, the app explicitly uses browser-local profile mode (uploads land in IndexedDB). The profile service is responsible for:

- a backend-issued, single-use nonce with replay protection;
- durable signature/profile storage and an audit history;
- media upload storage, content validation, moderation, and abuse controls;
- server-side re-verification of the pool owner, the signing key’s full access to that owner account, and the signature;
- a profile update/revocation policy.

Copy `.env.example` to `.env` and set the service URL for durable profile publication. Leave it empty to stay in browser-local mode — any non-empty value makes the app state that a durable service is connected, so do not point it at a placeholder host.

Profiles read back from the service are re-validated in the browser before they are rendered: required fields, the studio's own text length caps, HTTPS-only media, and a six-item gallery cap. The "owner verified" badge still reflects the service's verification rather than a check the client can repeat — see [`docs/profile-api.md`](docs/profile-api.md) for what the API would need to return to close that gap.

## Data and product notes

NearStake's app server holds no state of its own. Everything it displays comes from NEAR directly, or from the profile API service (`service/` on Railway, volume-backed): signed validator profiles with media uploads, the multi-epoch history index, and share analytics. Both optional integrations degrade to an explicit "not configured" state rather than to a fabricated one. Nothing in the system ever touches funds.

The feed leads with an estimated net APY after fees. When mainnet exposes a pool's actually paid rewards (`validator_reward_paid_prev_epoch` on the validators RPC), NearStake annualizes them with an epoch duration *measured from block timestamps*—no assumed 12-hour epoch, no third-party index—and applies the pool's fee. Where rewards are unavailable it falls back to an approximate protocol yield scaled by epoch performance. It is always labeled "est.", not a promised return. Profiles also track how that net APY has moved across 7-day, 30-day and full-index windows, served by the validator history service. NearStake waits for current mainnet data, groups healthy pool-shaped validators into stake-size bands, randomizes within each band, and interleaves every candidate in 1/1/8 waves. No artificial card cap is applied. Emerging pools make up eight of every ten cards while enough remain, and the bands are cut at 50% and 80% of cumulative eligible stake rather than by validator count—so "emerging" means a pool genuinely in the long tail, not merely one outside an arbitrary top percentile. Health is scored across every duty the protocol assigns, including endorsements, so the chunk-validators that make up most of the network are eligible rather than silently filtered out. Pool metadata loads lazily for the visible profile, and every selected pool must pass a fresh standard staking-pool compatibility check before direct staking reaches the wallet. It is still a discovery interface, not a recommendation engine or investment advice.

The 33% capture line is recalculated from the entire current validator set, not just the pools in the feed. It is the minimum number of largest validators whose combined active stake reaches at least one-third of the network total. NearStake excludes every validator in that top coalition—including the validator whose stake crosses the threshold—before compatibility checks and randomized stake-band ordering. A higher count signals a more distributed stake set.

Direct staking has a delayed exit: unstaking generally requires four epochs before withdrawal. Users should review validator performance, fees, and pool behavior themselves.

## Primary references

- [NEAR wallet login and NEAR Connect](https://docs.near.org/web3-apps/tutorials/wallet-login)
- [NEAR protocol RPC](https://docs.near.org/api/rpc/introduction)
- [NEAR AI agent skills](https://docs.near.org/getting-started/tools-for-ai)
- [NEAR reference staking pool](https://github.com/near/core-contracts/tree/master/staking-pool)
- [NEAR validator staking and the unstake lifecycle](https://docs.near.org/protocol/network/staking)
- [FastNEAR account staking discovery](https://docs.fastnear.com/api/v1/account-staking)
- [near-kit](https://github.com/r-near/near-kit)
- [Meta Pool validator voting](https://docs.metapool.app/master/meta-pool-ecosystem/vote-governance/vote-for-validators)
- [Meta Pool voting contract source](https://github.com/Meta-Pool/mpdao-vote-contracts)

## Generated artwork

The project-owned panorama at `src/assets/generated/validator-worlds.webp` was created with OpenAI's built-in image generation tool, then converted to WebP for the web build. It depicts four connected validator “personalities”: a desert solar outpost, a mossy data garden, a coastal observatory, and a community workshop.
