# NearStake validator history API

Set `VITE_VALIDATOR_HISTORY_API_BASE_URL` to enable multi-epoch validator scorecards. Without it, the frontend states that history is unavailable and shows only current-epoch figures read straight from mainnet.

This contract is implemented by the profile API service (`../service/`), which polls the validators RPC once per epoch, records every validator, and backfills pool fees into a permanent cache.

## Why this is a service and not browser storage

Epoch history is an indexing job. NearStake previously accumulated it in `localStorage` from whatever the current session happened to look at, which could never be more than one browser's sample:

- a first-time visitor always saw a single epoch, so the trend never rendered;
- a trend required the same person to return to the same browser across several 12-hour epochs *and* open the same validator each time;
- numbers were not comparable between users, because each browser had seen a different subset;
- the store grew with the size of the validator set and competed for quota with operations and profiles.

A service that reads the `validators` RPC once per epoch has the whole set, for everyone, from the first page view.

## Contract

`GET /v1/validators/{accountId}/history?limit={n}`

```json
{
  "accountId": "aurora.poolv1.near",
  "samples": [
    {
      "epochStartHeight": 207805934,
      "capturedAt": "2026-08-08T09:14:02.000Z",
      "stakeYocto": "30537546194965435817402727581986",
      "rank": 12,
      "performancePercent": 99.87,
      "feePercent": 5,
      "rewardYocto": "1574716860511500320893531"
    }
  ]
}
```

- `accountId` must echo the requested validator. The client rejects a mismatched response rather than attributing one validator's history to another.
- `stakeYocto` is an exact integer string. It routinely exceeds `Number.MAX_SAFE_INTEGER`, and the client parses it as `bigint`; a JSON number here loses precision.
- `rewardYocto`, when present, is the exact integer string for `validator_reward_paid_prev_epoch` at that epoch — same precision rules as `stakeYocto`. The client annualizes it with its own measured epochs-per-year figure, which is why the service records raw rewards rather than an APY.
- `samples` may be in any order; the client sorts by `epochStartHeight`. Samples that fail validation are dropped rather than rendered.
- `limit` caps the returned window. The client asks for 90 (roughly a week of epochs at the current ~7.3-hour duration), which keeps the profile's 30-day net-APY window fully populated.
- Trend figures — stake change, performance change, rank movement, and per-window net APY change — are derived client-side from the samples, so the service stays a plain index. Net APY uses `rewardYocto` where recorded; samples without it fall back to a base-rate estimate scaled by fee and performance.

## Service responsibilities

- Poll the NEAR `validators` RPC once per epoch and record every validator in the set, not only those someone viewed.
- Key snapshots on `epoch_start_height` so a re-poll within one epoch is idempotent.
- Retain enough history to serve the requested window, and prune on its own schedule.
- Record `feePercent` where a `get_reward_fee_fraction` read succeeded, and `rewardYocto` from `validator_reward_paid_prev_epoch`, omitting either where it was not available rather than carrying stale values forward.
- Serve CORS for the app's origin, rate limit, and stay read-only and unauthenticated — every value it returns is already public chain state.
- Degrade visibly: the client shows an explicit "unavailable" state on error and never presents a gap in the index as a flat trend.

An outage here affects only the scorecard. Discovery, allocation, staking and the control room all read from NEAR directly and are unaffected.

## Pool alerts

`GET /v1/pool-alerts?limit={n}`

```json
{
  "alerts": [
    { "kind": "fee", "poolId": "aurora.poolv1.near", "epochStartHeight": 207805934, "at": "2026-08-08T09:14:02.000Z", "from": 5, "to": 10 },
    { "kind": "left-set", "poolId": "quiet.pool.near", "epochStartHeight": 207805934, "at": "2026-08-08T09:14:02.000Z" }
  ]
}
```

Derived from the same per-epoch snapshots as the history above, so the feed costs no extra RPC reads. `kind` is one of:

| kind | detected when |
| --- | --- |
| `fee` | the pool's `get_reward_fee_fraction` differs from the previous read (`from`/`to` are percentages) |
| `left-set` | the pool was in the validator set at the last recorded epoch and is not in the current one |
| `slashed` | the set reports `is_slashed` for a pool that was not slashed last epoch |
| `performance` | performance crossed from at-or-above 98% to below it (`from`/`to` are percentages) |
| `capture` | the pool entered the smallest top group reaching one third of active stake — the coalition discovery excludes |

Every alert is a **transition**, never a running condition: a pool that stays below the performance floor for nine epochs produces one alert, not nine. A pool the index has never sampled produces none at all, so a fresh deploy does not notify every watcher about the whole network.

- `alerts` are newest first and capped at 200 stored events.
- Alerts older than fourteen days are ignored by the client, which shows at most one badge per pool: the most severe, and among equals the most recent (`slashed` > `left-set` > `capture` > `performance` > `fee`).
- The same events are delivered as web push to browsers watching those pools, ordered worst-first so the one line a lock screen shows is the one that matters.
- `GET /v1/fee-changes` remains, serving only `kind: "fee"` in its original shape, because a browser holding an older build of the app still asks for it.
