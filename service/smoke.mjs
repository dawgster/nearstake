// Full client flow against a running server: nonce → sign → upload → publish
// → list → analytics. Mirrors exactly what OwnerStudio does, including
// near-kit's NEP-413 serialization. Run: SMOKE_URL=http://localhost:8080 npm run smoke
import nacl from 'tweetnacl';
import zlib from 'node:zlib';
import { nep413MessageHash, encodeBase58 } from './src/nep413.mjs';

const BASE_URL = process.env.SMOKE_URL || 'http://localhost:8080';
const POOL_ID = 'smoke-test.pool.near';
const OWNER_ID = 'smoke-owner.near';

const assert = (condition, label) => {
  if (!condition) {
    console.error(`✗ ${label}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
};

function tinyPng() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4);
  const raw = Buffer.concat(Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(24, 0xff)])));
  const crcTable = [...Array(256)].map((_, n) => [...Array(8)].reduce((c) => (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1, n));
  const crc32 = (buffer) => Buffer.from(buffer).reduce((crc, byte) => crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff;
  const emit = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])) >>> 0);
    return Buffer.concat([length, Buffer.from(type), data, crc]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    emit('IHDR', ihdr),
    emit('IDAT', zlib.deflateSync(raw)),
    emit('IEND', Buffer.alloc(0)),
  ]);
}

const keyPair = nacl.sign.keyPair();
const publicKey = `ed25519:${encodeBase58(keyPair.publicKey)}`;

// 1. Nonce challenge
const nonceResponse = await fetch(`${BASE_URL}/v1/profile-nonces`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ poolId: POOL_ID, ownerId: OWNER_ID }),
});
const challenge = await nonceResponse.json();
assert(challenge.nonceId && challenge.nonceBase64 && challenge.recipient, 'nonce issued');

// 2. Sign exactly like the client: message JSON wraps the unsigned profile
const profileFields = { title: 'Smoke test pool', tagline: 'End-to-end', bio: 'Built by smoke.mjs', funFact: 'Deterministic', media: [{ kind: 'image', url: 'placeholder' }] };
const nonceBytes = Buffer.from(challenge.nonceBase64, 'base64');
const message = JSON.stringify({ action: 'nearstake.validator-profile.claim.v1', poolId: POOL_ID, ownerId: OWNER_ID, profile: profileFields });
const signature = encodeBase58(nacl.sign.detached(nep413MessageHash({ message, recipient: challenge.recipient, nonce: nonceBytes }), keyPair.secretKey));

// 3. Upload real media, then point the profile at the durable URL.
// Uploads must carry the pool's session nonce — first prove it's enforced.
const unnonceResponse = await fetch(`${BASE_URL}/v1/uploads`, {
  method: 'POST',
  body: (() => {
    const form = new FormData();
    form.append('poolId', POOL_ID);
    form.append('file', new Blob([tinyPng()], { type: 'image/png' }), 'card.png');
    return form;
  })(),
});
assert(unnonceResponse.status === 403, 'upload without a nonce is rejected with 403');

const uploadResponse = await fetch(`${BASE_URL}/v1/uploads`, {
  method: 'POST',
  body: (() => {
    const form = new FormData();
    form.append('poolId', POOL_ID);
    form.append('nonceId', challenge.nonceId);
    form.append('nonceBase64', challenge.nonceBase64);
    form.append('file', new Blob([tinyPng()], { type: 'image/png' }), 'card.png');
    return form;
  })(),
});
const uploaded = await uploadResponse.json();
assert(Boolean(uploaded.url), `upload accepted (${uploaded.url})`);

profileFields.media = [{ kind: 'image', url: uploaded.url }];
const signedMessage = JSON.stringify({ action: 'nearstake.validator-profile.claim.v1', poolId: POOL_ID, ownerId: OWNER_ID, profile: profileFields });
const signatureForFinal = encodeBase58(nacl.sign.detached(nep413MessageHash({ message: signedMessage, recipient: challenge.recipient, nonce: nonceBytes }), keyPair.secretKey));

// 4. Publish — the smoke owner does not exist on mainnet, so the on-chain
// owner check is expected to fail unless SMOKE_SKIP_CHAIN=1.
if (process.env.SMOKE_SKIP_CHAIN) {
  const publishResponse = await fetch(`${BASE_URL}/v1/validator-profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      // The cover the signature does NOT cover, set to somewhere else entirely.
      // The server must derive it from the signed gallery and drop this.
      profile: {
        poolId: POOL_ID, ownerId: OWNER_ID, ...profileFields,
        mediaUrl: 'https://attacker.example/hijacked.png', mediaKind: 'video',
        signature: signatureForFinal, publicKey,
      },
      message: signedMessage,
      nonceBase64: challenge.nonceBase64,
      nonceId: challenge.nonceId,
      recipient: challenge.recipient,
    }),
  });
  const published = await publishResponse.json();
  assert(publishResponse.ok && published.profile?.poolId === POOL_ID, 'profile published');
  assert(published.profile.mediaUrl === profileFields.media[0].url, 'cover comes from the signed gallery, not the request body');
  assert(published.profile.mediaKind === profileFields.media[0].kind, 'cover kind comes from the signed gallery too');

  const listResponse = await fetch(`${BASE_URL}/v1/validator-profiles`);
  const list = await listResponse.json();
  assert(list.profiles.some((profile) => profile.poolId === POOL_ID), 'profile appears in the public list');
} else {
  const publishResponse = await fetch(`${BASE_URL}/v1/validator-profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: { poolId: POOL_ID, ownerId: OWNER_ID, ...profileFields, signature, publicKey },
      message,
      nonceBase64: challenge.nonceBase64,
      nonceId: challenge.nonceId,
      recipient: challenge.recipient,
    }),
  });
  assert(publishResponse.status === 403, 'on-chain owner mismatch is rejected with 403 (expected for a fake pool)');
}

// 5. Replay must fail — the nonce is single-use
const replayResponse = await fetch(`${BASE_URL}/v1/validator-profiles`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    profile: { poolId: POOL_ID, ownerId: OWNER_ID, ...profileFields, signature, publicKey },
    message,
    nonceBase64: challenge.nonceBase64,
    nonceId: challenge.nonceId,
    recipient: challenge.recipient,
  }),
});
assert(replayResponse.status === 409, 'nonce replay rejected with 409');

// 6. Analytics
await fetch(`${BASE_URL}/v1/profile-events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ poolId: POOL_ID, kind: 'view' }) });
await fetch(`${BASE_URL}/v1/profile-events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ poolId: POOL_ID, kind: 'stake' }) });
const eventsResponse = await fetch(`${BASE_URL}/v1/profile-events?poolId=${POOL_ID}`);
const events = await eventsResponse.json();
assert(events.viewCount >= 1 && events.stakeCount >= 1, `analytics counted (views=${events.viewCount}, stakes=${events.stakeCount})`);

console.log('\nSmoke flow complete.');
