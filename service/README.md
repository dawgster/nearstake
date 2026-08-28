# NearStake profile API

The backend the app's `VITE_PROFILE_API_BASE_URL` points at. Implements the
contract in `../docs/profile-api.md`:

- `POST /v1/profile-nonces` — single-use, 10-minute, pool+owner-bound challenges.
- `POST /v1/validator-profiles` — consumes the nonce, checks the pool's
  `get_owner_id` on-chain, verifies the NEP-413 ed25519 signature, stores the
  profile (approved by default; flip via the admin endpoint).
- `GET /v1/validator-profiles` — approved profiles only.
- `POST /v1/uploads` — multipart media (content-type validated by magic bytes,
  images ≤ 10 MB, videos ≤ 80 MB), served at `/media/:file`.
- `POST/GET /v1/profile-events` — aggregate share analytics.
- `GET /v1/validators/:accountId/history` — multi-epoch samples for the app's
  scorecard. A poller snapshots the validators RPC once per epoch (fees are
  fetched once per pool and cached forever), storing up to 120 samples per
  validator in `history.json`.
- `GET /v1/pool-alerts` — per-epoch events detected from those same snapshots:
  a pool changed its fee, left the active validator set, was slashed, dropped
  below the 98% performance floor, or entered the coalition holding one third
  of active stake. Every event is a *transition*, so a pool that stays below
  the floor is reported once, not every epoch. Watchers of an alerting pool are
  pushed the same events. `GET /v1/fee-changes` still serves the fee-only view
  for browsers running an older build of the app.

State is a single JSON file (`$DATA_DIR/state.json`) written atomically; media
sits beside it. Attach a volume at `/data` or everything resets on redeploy.

## Run

```sh
npm install
npm start            # PORT=8080, DATA_DIR=./data
npm test             # NEP-413 unit tests
npm run smoke        # full client flow against a running server (SMOKE_URL)
```

## Environment

| Variable         | Default                    | Purpose                                  |
| ---------------- | -------------------------- | ---------------------------------------- |
| `PORT`           | `8080`                     | Listen port (Railway injects this).      |
| `DATA_DIR`       | `./data`                   | State + media root. Mount a volume here. |
| `ALLOWED_ORIGIN` | `*`                        | CORS origin for the app.                 |
| `RPC_URL`        | NEAR mainnet RPC           | Used for `get_owner_id` checks.          |
| `RECIPIENT`      | `nearstake.date`           | NEP-413 recipient bound into nonces.     |
| `ADMIN_TOKEN`    | unset (admin disabled)     | Enables `POST /v1/admin/profiles/:id/status`. |

## Deploy (Railway)

```sh
railway add --service nearstake-profile-api
railway volume add --mount-path /data        # after switching to the service
railway variables --set "ALLOWED_ORIGIN=https://nearstake.date ADMIN_TOKEN=…"
railway up --path-as-root service
railway domain                               # public URL for VITE_PROFILE_API_BASE_URL
```
