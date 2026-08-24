# NearStake validator profile API

Set `VITE_PROFILE_API_BASE_URL` to enable durable, moderated validator profiles. Without it, the frontend deliberately labels signed profiles as browser-local.

The service owns replay protection and publication policy:

- `POST /v1/profile-nonces` with `{ poolId, ownerId }` returns `{ nonceId, nonceBase64, recipient, expiresAt }`. Nonces must be random, single-use, short-lived, and bound to the pool and owner.
- `POST /v1/validator-profiles` accepts `{ profile, message, nonceBase64, nonceId, recipient }`. The profile includes the NEP-413 `signature` and `publicKey`. The server consumes the nonce atomically, reads `get_owner_id` from the pool, verifies the signer and exact message, validates media URLs, and saves a moderation state before returning the public profile.
- `GET /v1/validator-profiles` returns `{ profiles: SavedValidatorProfile[] }` containing only approved profiles.
- `POST /v1/profile-events` accepts `{ poolId, kind: 'view' | 'stake', referrer? }` and counts shared-profile visits and completed stakes for the owner. The client sends this unauthenticated, best-effort, with `keepalive: true`, and never reads a response. The server should validate `poolId` against published profiles, rate-limit per IP, aggregate rather than retain raw visitor data, and treat a missing or disabled endpoint as normal — the client silently ignores every failure.
- `GET /v1/profile-events?poolId={id}` returns `{ poolId, viewCount, stakeCount }` — the aggregate read side of the beacon, shown to the owner in the studio. Aggregates only; no per-visitor rows.

The frontend does not trust this response. Every profile is re-validated on load: required fields, the same text length caps the studio enforces before signing, HTTPS-only media, and a six-item gallery cap. Anything that fails is dropped rather than rendered.

The frontend still cannot verify the NEP-413 signature it displays as "Owner verified", because the GET response carries `signature` and `publicKey` but not the exact signed `message` or the nonce it was bound to. Returning `message` and `nonceBase64` alongside each profile would let the client re-run `verifyNep413Signature` and make the badge independently checkable rather than service-attested. Until then, the badge means "this service says it verified the owner".

Required server controls: rate limits, payload-size limits, HTTPS-only media allowlisting or durable uploads, malware/content scanning, moderation/audit records, key rotation for the configured recipient, and database uniqueness on `nonceId` consumption. Do not trust the frontend's local verification as the publication authority.

