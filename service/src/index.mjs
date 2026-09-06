import express from 'express';
import multer from 'multer';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStore } from './store.mjs';
import { timestampedNonce, verifyNep413Signature } from './nep413.mjs';
import { createChainReader } from './chain.mjs';
import { HistoryIndex } from './history.mjs';
import { renderMixCard } from './og.mjs';
import { configurePush, notifyFeeChanges, pushConfigured, pushPublicKey } from './push.mjs';

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const MEDIA_DIR = process.env.MEDIA_DIR || path.join(DATA_DIR, 'media');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || '*').split(',').map((origin) => origin.trim());
// Explicitly NOT `rpc.mainnet.near.org`: that endpoint is deprecated and answers
// every request with HTTP 429. On that default `getPoolOwnerId` throws for every
// pool, so the publish route rejected each correctly signed profile with "could
// not be verified on-chain", and the history poller indexed nothing. The app
// uses the same host (`src/config.ts` MAINNET_RPC_URL).
const RPC_URL = process.env.RPC_URL || 'https://free.rpc.fastnear.com';
const RECIPIENT = process.env.RECIPIENT || 'nearstake.date';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const NONCE_TTL_MS = Number(process.env.NONCE_TTL_MS || 10 * 60 * 1000);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const FIELD_LIMITS = { title: 54, tagline: 96, bio: 280, funFact: 120 };
const MAX_MEDIA_ITEMS = 6;
// Mirrors `MAX_URL_LENGTH` in the browser's `profileRepository`.
const MAX_MEDIA_URL_LENGTH = 2048;

fs.mkdirSync(MEDIA_DIR, { recursive: true });
const state = new JsonStore(path.join(DATA_DIR, 'state.json'), { nonces: {}, profiles: {}, events: {}, mixes: {}, pushSubscriptions: {} });
const history = new HistoryIndex(DATA_DIR, RPC_URL);
// The two on-chain proofs the publish route stands on.
const { getPoolOwnerId, ownsFullAccessKey } = createChainReader(RPC_URL);
configurePush({
  publicKey: process.env.VAPID_PUBLIC_KEY,
  privateKey: process.env.VAPID_PRIVATE_KEY,
  subject: process.env.VAPID_SUBJECT,
});
history.onFeeChanges = (changes) => {
  // Radar → push: watchers of any changed pool hear about it.
  const subscriptions = state.get('pushSubscriptions') || {};
  void notifyFeeChanges(subscriptions, changes).then(({ prunedEndpoints }) => {
    if (prunedEndpoints.length) {
      for (const endpoint of prunedEndpoints) delete subscriptions[endpoint];
      state.set('pushSubscriptions', subscriptions);
    }
  });
};
history.start();

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '256kb' }));

// CORS: the app is the only intended browser client. ALLOWED_ORIGIN accepts a
// comma-separated list (custom domain + deployment URL) or * for development.
app.use((request, response, next) => {
  const origin = request.headers.origin;
  const allowed = ALLOWED_ORIGINS.includes('*')
    ? '*'
    : (origin && ALLOWED_ORIGINS.includes(origin) ? origin : undefined);
  if (allowed) {
    response.setHeader('Access-Control-Allow-Origin', allowed);
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.method === 'OPTIONS') {
    response.sendStatus(204);
    return;
  }
  next();
});

// Sliding-window rate limiter, per IP per bucket.
const rateBuckets = new Map();
function rateLimit(bucket, max, windowMs) {
  return (request, response, next) => {
    const key = `${bucket}:${request.ip}`;
    const now = Date.now();
    const timestamps = (rateBuckets.get(key) || []).filter((time) => now - time < windowMs);
    if (timestamps.length >= max) {
      response.status(429).json({ error: 'Too many requests. Try again later.' });
      return;
    }
    timestamps.push(now);
    rateBuckets.set(key, timestamps);
    next();
  };
}

function publicBaseUrl(request) {
  const proto = (request.headers['x-forwarded-proto'] || request.protocol || 'http').split(',')[0].trim();
  const host = request.headers['x-forwarded-host'] || request.headers.host;
  return `${proto}://${host}`;
}

const isAccountId = (value) => typeof value === 'string' && value.length >= 2 && value.length <= 64 && /^[a-z\d._-]+$/.test(value);

// ---------------------------------------------------------------------------
// 1. Nonces: single-use, short-lived, bound to pool + owner.
app.post('/v1/profile-nonces', express.json(), rateLimit('nonce', 30, 60 * 60 * 1000), (request, response) => {
  const { poolId, ownerId } = request.body ?? {};
  if (!isAccountId(poolId) || !isAccountId(ownerId)) {
    response.status(400).json({ error: 'poolId and ownerId must be valid NEAR account ids.' });
    return;
  }
  const nonce = timestampedNonce();
  const nonceId = randomUUID();
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS).toISOString();
  state.set(`nonces.${nonceId}`, { nonceBase64: nonce.toString('base64'), poolId, ownerId, recipient: RECIPIENT, expiresAt });
  response.json({ nonceId, nonceBase64: nonce.toString('base64'), recipient: RECIPIENT, expiresAt });
});

// ---------------------------------------------------------------------------
// 2. Publish: consume the nonce atomically, check the chain, verify the
// signature, validate the payload, store as approved (moderation state kept so
// a human can flip it without a redeploy).
function consumeNonce(nonceId) {
  // Node is single-threaded: check-and-delete here is atomic.
  const challenge = state.get(`nonces.${nonceId}`);
  if (!challenge) return undefined;
  state.delete(`nonces.${nonceId}`);
  return challenge;
}

function validateProfilePayload(profile, { allowLocalHttp = false } = {}) {
  if (!profile || typeof profile !== 'object') return 'profile must be an object.';
  if (!isAccountId(profile.poolId) || !isAccountId(profile.ownerId)) return 'profile.poolId and profile.ownerId must be valid account ids.';
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = profile[field];
    if (value !== undefined && (typeof value !== 'string' || value.length > limit)) return `profile.${field} exceeds ${limit} characters.`;
  }
  // No check for `mediaUrl` or `mediaKind`: publish derives both from the
  // signed `media` gallery and ignores whatever the body carried.
  if (!Array.isArray(profile.media ?? [])) return 'profile.media must be an array.';
  if ((profile.media?.length ?? 0) > MAX_MEDIA_ITEMS) return `profile.media is capped at ${MAX_MEDIA_ITEMS} items.`;
  for (const item of profile.media ?? []) {
    const url = item?.url;
    const acceptable = typeof url === 'string' && (url.startsWith('https://') || (allowLocalHttp && /^http:\/\/(localhost|127\.0\.0\.1):/.test(url)));
    if (!acceptable) return 'every media URL must be HTTPS.';
    // The browser drops URLs over this length when it reads profiles back, so a
    // longer one would publish successfully and then render as nothing at all.
    if (url.length > MAX_MEDIA_URL_LENGTH) return `every media URL must be at most ${MAX_MEDIA_URL_LENGTH} characters.`;
    if (typeof item.kind !== 'string' || !['image', 'video'].includes(item.kind)) return 'media kind must be image or video.';
  }
  if (typeof profile.signature !== 'string' || typeof profile.publicKey !== 'string') return 'profile must carry the NEP-413 signature and publicKey.';
  return undefined;
}

app.post('/v1/validator-profiles', rateLimit('publish', 20, 60 * 60 * 1000), async (request, response) => {
  const { profile, message, nonceBase64, nonceId, recipient } = request.body ?? {};
  const payloadError = validateProfilePayload(profile, { allowLocalHttp: process.env.SKIP_CHAIN_OWNER_CHECK === '1' });
  if (payloadError) {
    response.status(400).json({ error: payloadError });
    return;
  }
  if (typeof message !== 'string' || typeof nonceBase64 !== 'string' || typeof nonceId !== 'string' || typeof recipient !== 'string') {
    response.status(400).json({ error: 'message, nonceBase64, nonceId and recipient are required.' });
    return;
  }

  const challenge = consumeNonce(nonceId);
  if (!challenge) {
    response.status(409).json({ error: 'This nonce was already used, expired, or never existed.' });
    return;
  }
  try {
    if (challenge.expiresAt && new Date(challenge.expiresAt).getTime() < Date.now()) {
      response.status(409).json({ error: 'This nonce has expired. Request a new one.' });
      return;
    }
    if (challenge.poolId !== profile.poolId || challenge.ownerId !== profile.ownerId) {
      response.status(403).json({ error: 'This nonce was issued for a different pool or owner.' });
      return;
    }
    if (challenge.recipient !== recipient || challenge.nonceBase64 !== nonceBase64) {
      response.status(403).json({ error: 'Nonce or recipient does not match the challenge.' });
      return;
    }

    let onChainOwner;
    try {
      onChainOwner = process.env.SKIP_CHAIN_OWNER_CHECK === '1'
        ? profile.ownerId // Dev/smoke only: skips the RPC owner proof.
        : await getPoolOwnerId(profile.poolId);
    } catch {
      // An unverifiable pool is an unproven claim, not a server error.
      response.status(403).json({ error: `The pool contract for ${profile.poolId} could not be verified on-chain.` });
      return;
    }
    if (onChainOwner !== profile.ownerId) {
      response.status(403).json({ error: `The pool is owned by ${onChainOwner}, not ${profile.ownerId}.` });
      return;
    }

    // Ties the signature to the account. Everything above this line is about
    // strings the caller chose; this is the first check they cannot answer for
    // themselves without the owner's private key.
    let keyBelongsToOwner;
    try {
      keyBelongsToOwner = process.env.SKIP_CHAIN_OWNER_CHECK === '1'
        ? true // Dev/smoke only: skips both on-chain proofs together.
        : await ownsFullAccessKey(profile.ownerId, profile.publicKey);
    } catch {
      response.status(403).json({ error: `Could not check ${profile.publicKey} against ${profile.ownerId} on-chain.` });
      return;
    }
    if (!keyBelongsToOwner) {
      response.status(403).json({ error: `${profile.publicKey} is not a full-access key on ${profile.ownerId}.` });
      return;
    }

    // The client signs a message of the shape
    // { action, poolId, ownerId, profile: { title, tagline, bio, funFact, media } }.
    // Everything the signature covers must match what we are about to store.
    const signed = JSON.parse(message);
    const signedProfile = signed.profile ?? {};
    if (signed.poolId !== profile.poolId || signed.ownerId !== profile.ownerId) {
      response.status(400).json({ error: 'The signed message describes a different pool or owner.' });
      return;
    }
    const signedFields = ['title', 'tagline', 'bio', 'funFact', 'media'];
    const matches = signedFields.every((field) => JSON.stringify(signedProfile[field] ?? null) === JSON.stringify(profile[field] ?? null));
    if (!matches) {
      response.status(400).json({ error: 'The signed message does not match the submitted profile.' });
      return;
    }

    // A malformed signature or public key makes the ed25519 primitives throw
    // ("bad signature size"), which the outer catch would turn into a 500 with
    // an internal message. Unverifiable input is a rejected claim, not a server
    // fault, so it gets the same 403 as a signature that simply does not match.
    let signatureValid = false;
    try {
      signatureValid = verifyNep413Signature({
        message,
        recipient,
        nonceBytes: Buffer.from(nonceBase64, 'base64'),
        signature: profile.signature,
        publicKey: profile.publicKey,
      });
    } catch {
      signatureValid = false;
    }
    if (!signatureValid) {
      response.status(403).json({ error: 'The NEP-413 signature did not verify against the owner account.' });
      return;
    }

    // The cover is derived from the signed gallery, never read from the request
    // body. It is the image and video a delegator actually sees on the card, so
    // it is the last field that should be taking the caller's word for itself —
    // and `media` is covered by the signature checked above, while a `mediaUrl`
    // sent alongside it would not be. Deriving it also puts the cover behind the
    // HTTPS, length and kind checks that every gallery entry already passes.
    const cover = (profile.media ?? [])[0];
    const published = {
      ...profile,
      title: (profile.title || '').slice(0, FIELD_LIMITS.title),
      tagline: (profile.tagline || '').slice(0, FIELD_LIMITS.tagline),
      bio: (profile.bio || '').slice(0, FIELD_LIMITS.bio),
      funFact: (profile.funFact || '').slice(0, FIELD_LIMITS.funFact),
      mediaUrl: cover?.url ?? '',
      mediaKind: cover?.kind ?? 'image',
      verifiedAt: new Date().toISOString(),
      publication: 'remote',
    };
    state.set(`profiles.${profile.poolId}`, { status: 'approved', publishedAt: published.verifiedAt, profile: published });
    response.json({ profile: published });
  } catch (publishError) {
    response.status(500).json({ error: publishError instanceof Error ? publishError.message : 'Publication failed.' });
  }
});

// ---------------------------------------------------------------------------
// 3. Public list: approved profiles only.
app.get('/v1/validator-profiles', rateLimit('list', 240, 60 * 1000), (request, response) => {
  const profiles = state.entries()
    .filter(([key, record]) => key.startsWith('profiles.') && record.status === 'approved')
    .map(([, record]) => record.profile);
  response.json({ profiles });
});

// ---------------------------------------------------------------------------
// 4. Uploads: sniffed content types, hard size caps, random names.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VIDEO_BYTES, files: 1 } });

const SIGNATURES = [
  { kind: 'image', ext: 'png', type: 'image/png', test: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  { kind: 'image', ext: 'jpg', type: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: 'image', ext: 'gif', type: 'image/gif', test: (b) => b.subarray(0, 3).toString('ascii') === 'GIF' },
  { kind: 'image', ext: 'webp', type: 'image/webp', test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { kind: 'video', ext: 'mp4', type: 'video/mp4', test: (b) => b.subarray(4, 8).toString('ascii') === 'ftyp' },
  { kind: 'video', ext: 'webm', type: 'video/webm', test: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
];

app.post('/v1/uploads', rateLimit('upload', 20, 60 * 60 * 1000), upload.single('file'), (request, response) => {
  const file = request.file;
  const poolId = request.body?.poolId;
  const { nonceId, nonceBase64 } = request.body ?? {};
  if (!file?.buffer?.length) {
    response.status(400).json({ error: 'A file field is required.' });
    return;
  }
  if (!isAccountId(poolId)) {
    response.status(400).json({ error: 'poolId is required for upload accounting.' });
    return;
  }
  // Bind every upload to a live publish intent for this exact pool. The nonce
  // is validated but deliberately NOT consumed — the same one is still needed
  // at publication. This does not prove key control by itself (nonces are
  // requestable pre-proof); it makes every byte traceable to a pool-bound
  // challenge and gives the orphan sweep a clean criterion.
  const challenge = nonceId ? state.get(`nonces.${nonceId}`) : undefined;
  if (!challenge
    || challenge.poolId !== poolId
    || challenge.nonceBase64 !== nonceBase64
    || (challenge.expiresAt && new Date(challenge.expiresAt).getTime() < Date.now())) {
    response.status(403).json({ error: 'Uploads require a valid nonce for this pool. Check the pool again to get one.' });
    return;
  }
  const signature = SIGNATURES.find((candidate) => candidate.test(file.buffer));
  if (!signature) {
    response.status(415).json({ error: 'Unsupported file type (validated by content, not by filename).' });
    return;
  }
  const cap = signature.kind === 'image' ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  if (file.size > cap) {
    response.status(413).json({ error: `Files of this type are capped at ${Math.round(cap / 1024 / 1024)} MB.` });
    return;
  }
  const filename = `${randomUUID()}.${signature.ext}`;
  fs.writeFileSync(path.join(MEDIA_DIR, filename), file.buffer);
  response.status(201).json({
    url: `${publicBaseUrl(request)}/media/${filename}`,
    kind: signature.kind,
    sizeBytes: file.size,
  });
});

app.get('/media/:filename', rateLimit('media', 600, 60 * 1000), (request, response) => {
  const filename = path.basename(request.params.filename);
  if (!/\.(png|jpg|gif|webp|mp4|webm)$/.test(filename)) {
    response.status(404).json({ error: 'Not found.' });
    return;
  }
  const filePath = path.join(MEDIA_DIR, filename);
  if (!fs.existsSync(filePath)) {
    response.status(404).json({ error: 'Not found.' });
    return;
  }
  const signature = SIGNATURES.find((candidate) => filename.endsWith(`.${candidate.ext}`));
  response.setHeader('Content-Type', signature?.type || 'application/octet-stream');
  response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  response.sendFile(filePath);
});

// Hourly sweep: prune expired-unclaimed nonces, and uploads no approved
// profile references (older than a day, so an in-flight publish never loses
// its media).
setInterval(() => {
  try {
    const now = Date.now();
    for (const [key, challenge] of state.entries()) {
      if (!key.startsWith('nonces.')) continue;
      if (challenge.expiresAt && new Date(challenge.expiresAt).getTime() < now) state.delete(key);
    }
    const referenced = new Set();
    for (const [key, record] of state.entries()) {
      if (!key.startsWith('profiles.') || record.status !== 'approved') continue;
      const profile = record.profile;
      if (profile.mediaUrl) referenced.add(profile.mediaUrl);
      profile.media?.forEach((item) => item.url && referenced.add(item.url));
    }
    for (const filename of fs.readdirSync(MEDIA_DIR)) {
      const filePath = path.join(MEDIA_DIR, filename);
      const age = Date.now() - fs.statSync(filePath).mtimeMs;
      if (age < 24 * 60 * 60 * 1000) continue;
      // Compare by suffix, since the public origin may change across deploys.
      const isReferenced = [...referenced].some((entry) => entry.endsWith(`/media/${filename}`));
      if (!isReferenced) fs.unlinkSync(filePath);
    }
  } catch {
    // A failed sweep must never take the service down.
  }
}, 60 * 60 * 1000).unref();

// ---------------------------------------------------------------------------
// 5. Share analytics: aggregate counters, no per-visitor rows.
const EVENT_KINDS = new Set(['view', 'stake']);

app.post('/v1/profile-events', rateLimit('event', 240, 60 * 1000), (request, response) => {
  const { poolId, kind } = request.body ?? {};
  if (!isAccountId(poolId)) {
    response.status(400).json({ error: 'poolId must be a valid account id.' });
    return;
  }
  if (!EVENT_KINDS.has(kind)) {
    response.status(400).json({ error: 'kind must be view or stake.' });
    return;
  }
  // Only pools with an approved profile have an owner who will ever read these
  // numbers. Without this, anyone could mint counter rows for accounts that do
  // not exist, and `state.json` would grow without bound. The client ignores
  // every response, so this costs nothing on the happy path.
  if (state.get(`profiles.${poolId}`)?.status !== 'approved') {
    response.status(404).json({ error: 'No published profile for this pool.' });
    return;
  }
  const key = `events.${poolId}`;
  const totals = state.get(key) || { viewCount: 0, stakeCount: 0, daily: {} };
  const today = new Date().toISOString().slice(0, 10);
  totals[kind === 'view' ? 'viewCount' : 'stakeCount'] += 1;
  const day = totals.daily[today] || { view: 0, stake: 0 };
  day[kind] += 1;
  totals.daily[today] = day;
  // Daily buckets are only needed for the recent-trend chart; keep 90 days.
  for (const date of Object.keys(totals.daily)) {
    if (date < new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)) delete totals.daily[date];
  }
  state.set(key, totals);
  response.status(204).end();
});

app.get('/v1/profile-events', rateLimit('events-read', 240, 60 * 1000), (request, response) => {
  const { poolId } = request.query;
  if (!isAccountId(poolId)) {
    response.status(400).json({ error: 'poolId must be a valid account id.' });
    return;
  }
  const totals = state.get(`events.${poolId}`) || { viewCount: 0, stakeCount: 0, daily: {} };
  const daily = Object.entries(totals.daily || {})
    .map(([date, counts]) => ({ date, view: counts.view, stake: counts.stake }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30);
  response.json({ poolId, viewCount: totals.viewCount, stakeCount: totals.stakeCount, daily });
});

// ---------------------------------------------------------------------------
// 6. Moderation: flip a profile's status without a redeploy.
app.post('/v1/admin/profiles/:poolId/status', (request, response) => {
  if (!ADMIN_TOKEN || request.headers['x-admin-token'] !== ADMIN_TOKEN) {
    response.status(403).json({ error: 'Admin token required.' });
    return;
  }
  const { poolId } = request.params;
  const { status } = request.body ?? {};
  if (!['approved', 'rejected'].includes(status)) {
    response.status(400).json({ error: 'status must be approved or rejected.' });
    return;
  }
  const record = state.get(`profiles.${poolId}`);
  if (!record) {
    response.status(404).json({ error: 'No profile for this pool.' });
    return;
  }
  record.status = status;
  state.set(`profiles.${poolId}`, record);
  response.json({ poolId, status });
});

// ---------------------------------------------------------------------------
// 7. Multi-epoch history: the validator scorecard's data source.
app.get('/v1/validators/:accountId/history', rateLimit('history', 240, 60 * 1000), (request, response) => {
  const { accountId } = request.params;
  if (!isAccountId(accountId)) {
    response.status(400).json({ error: 'accountId must be a valid account id.' });
    return;
  }
  const limitParam = Number.parseInt(request.query.limit, 10);
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 365) : 30;
  response.json({ accountId, samples: history.historyFor(accountId, limit) });
});

// Fee-change radar: the most recent detected pool fee changes, newest first.
app.get('/v1/fee-changes', rateLimit('fee-changes', 240, 60 * 1000), (request, response) => {
  const limitParam = Number.parseInt(request.query.limit, 10);
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 50;
  response.json({ changes: history.recentFeeChanges(limit) });
});

// ---------------------------------------------------------------------------
// 8. Shareable mixes: a delegator's weighted shortlist behind a short link,
// with a generated OG card. Mixes are content, not accounts — no auth, but
// rate-limited and size-capped.
function validateMixWeights(weights) {
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) return 'weights must be an object of poolId → percent.';
  const entries = Object.entries(weights);
  if (entries.length < 1 || entries.length > 100) return 'a mix holds 1 to 100 pools.';
  let total = 0;
  for (const [poolId, percent] of entries) {
    if (!isAccountId(poolId)) return `invalid pool id: ${String(poolId).slice(0, 32)}`;
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) return 'weights must be whole percentages between 1 and 100.';
    total += percent;
  }
  if (total < 95 || total > 100) return 'weights must total 95-100%.';
  return undefined;
}

/** Weighted est. net APY from each pool's latest indexed sample, rewards-based. */
function mixStats(weights) {
  const epochsPerYear = history.epochsPerYear();
  let sum = 0;
  let totalWeight = 0;
  const priced = [];
  for (const [poolId, percent] of Object.entries(weights)) {
    const latest = history.latestSample(poolId);
    if (!latest?.rewardYocto || !latest.stakeYocto || BigInt(latest.stakeYocto) === 0n || latest.feePercent === undefined || epochsPerYear === undefined) continue;
    const gross = Number(BigInt(latest.rewardYocto) * 10n ** 12n / BigInt(latest.stakeYocto)) / 1e12 * epochsPerYear * 100;
    const net = gross * (1 - Math.min(100, Math.max(0, latest.feePercent)) / 100);
    sum += net * percent;
    totalWeight += percent;
    priced.push({ poolId, percent, net });
  }
  const apy = totalWeight > 0 ? sum / totalWeight : undefined;
  return { apy, priced };
}

app.post('/v1/mixes', rateLimit('mix-create', 20, 60 * 60 * 1000), (request, response) => {
  const { weights } = request.body ?? {};
  const error = validateMixWeights(weights);
  if (error) {
    response.status(400).json({ error });
    return;
  }
  const mixId = randomBytes(4).toString('hex');
  state.set(`mixes.${mixId}`, { weights, createdAt: new Date().toISOString(), views: 0 });
  response.status(201).json({ mixId, url: `${publicBaseUrl(request)}/mix/${mixId}` });
});

app.get('/v1/mixes/:mixId', rateLimit('mix-read', 240, 60 * 1000), (request, response) => {
  const mix = state.get(`mixes.${request.params.mixId}`);
  if (!mix) {
    response.status(404).json({ error: 'No such mix.' });
    return;
  }
  mix.views += 1;
  state.set(`mixes.${request.params.mixId}`, mix);
  response.json({ mixId: request.params.mixId, weights: mix.weights, createdAt: mix.createdAt, views: mix.views });
});

app.get('/v1/mixes/:mixId/og.png', rateLimit('mix-og', 240, 60 * 1000), (request, response) => {
  const mix = state.get(`mixes.${request.params.mixId}`);
  if (!mix) {
    response.status(404).json({ error: 'No such mix.' });
    return;
  }
  const { apy, priced } = mixStats(mix.weights);
  const topPools = [...priced].sort((a, b) => b.percent - a.percent)
    .map((entry) => `${entry.poolId} · ${entry.percent}%`);
  const card = renderMixCard({
    apyLabel: apy !== undefined ? `${apy.toFixed(2)}% est. net apy` : 'est. net apy: n/a',
    poolLabel: `${Object.keys(mix.weights).length} pools · nearstake.date/mix/${request.params.mixId}`,
    topPools,
  });
  response.setHeader('Content-Type', 'image/png');
  response.setHeader('Cache-Control', 'public, max-age=3600');
  response.send(card);
});

// ---------------------------------------------------------------------------
// 9. Web push: watch pools, hear about fee changes.
app.get('/v1/push/public-key', (request, response) => {
  const publicKey = pushPublicKey();
  if (!publicKey) {
    response.status(501).json({ error: 'Push is not configured for this deployment.' });
    return;
  }
  response.json({ publicKey });
});

app.post('/v1/push/subscribe', rateLimit('push-sub', 20, 60 * 60 * 1000), (request, response) => {
  if (!pushConfigured()) {
    response.status(501).json({ error: 'Push is not configured for this deployment.' });
    return;
  }
  const { subscription, poolIds } = request.body ?? {};
  const endpoint = subscription?.endpoint;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) {
    response.status(400).json({ error: 'A valid push subscription is required.' });
    return;
  }
  if (!Array.isArray(poolIds) || poolIds.length === 0 || !poolIds.every(isAccountId) || poolIds.length > 100) {
    response.status(400).json({ error: 'poolIds must be 1-100 valid account ids.' });
    return;
  }
  state.set(`pushSubscriptions.${endpoint}`, { subscription, poolIds: [...new Set(poolIds)].slice(0, 100), subscribedAt: new Date().toISOString() });
  response.status(201).json({ ok: true, poolIds: poolIds.length });
});

app.post('/v1/push/unsubscribe', (request, response) => {
  const endpoint = request.body?.subscription?.endpoint;
  if (typeof endpoint === 'string') state.delete(`pushSubscriptions.${endpoint}`);
  response.status(204).end();
});

app.get('/healthz', (request, response) => {
  response.type('text/plain').send('ok\n');
});

app.use((error, request, response, next) => {
  if (error?.code === 'LIMIT_FILE_SIZE') {
    response.status(413).json({ error: `Files are capped at ${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)} MB.` });
    return;
  }
  if (error?.code === 'LIMIT_UNEXPECTED_FILE') {
    response.status(400).json({ error: 'The file field is required.' });
    return;
  }
  console.error('[profile-api]', error);
  response.status(500).json({ error: 'Internal error.' });
});

app.listen(PORT, () => {
  console.log(`[profile-api] listening on ${PORT}, data in ${DATA_DIR}`);
});
