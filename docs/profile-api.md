# Poolside validator profile API

Set `VITE_PROFILE_API_BASE_URL` to enable durable, moderated validator profiles. Without it, the frontend deliberately labels signed profiles as browser-local.

The service owns replay protection and publication policy:

- `POST /v1/profile-nonces` with `{ poolId, ownerId }` returns `{ nonceId, nonceBase64, recipient, expiresAt }`. Nonces must be random, single-use, short-lived, and bound to the pool and owner.
- `POST /v1/validator-profiles` accepts `{ profile, message, nonceBase64, nonceId, recipient }`. The profile includes the NEP-413 `signature` and `publicKey`. The server consumes the nonce atomically, reads `get_owner_id` from the pool, verifies the signer and exact message, validates media URLs, and saves a moderation state before returning the public profile.
- `GET /v1/validator-profiles` returns `{ profiles: SavedValidatorProfile[] }` containing only approved profiles.

Required server controls: rate limits, payload-size limits, HTTPS-only media allowlisting or durable uploads, malware/content scanning, moderation/audit records, key rotation for the configured recipient, and database uniqueness on `nonceId` consumption. Do not trust the frontend's local verification as the publication authority.

