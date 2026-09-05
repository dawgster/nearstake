import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { nep413MessageHash, verifyNep413Signature, decodeBase58, encodeBase58, timestampedNonce, NONCE_BYTES, NONCE_TIMESTAMP_BYTES } from '../src/nep413.mjs';

const keyPair = nacl.sign.keyPair();
const publicKey = `ed25519:${encodeBase58(keyPair.publicKey)}`;
const nonce = new Uint8Array(32).fill(7);

const sign = (message, recipient = 'nearstake.date', nonceBytes = nonce) =>
  encodeBase58(nacl.sign.detached(nep413MessageHash({ message, recipient, nonce: nonceBytes }), keyPair.secretKey));

describe('base58', () => {
  it('round-trips bytes', () => {
    const bytes = new Uint8Array([10, 200, 3, 0, 0, 77]);
    assert.deepEqual(decodeBase58(encodeBase58(bytes)), bytes);
  });

  it('rejects characters outside the alphabet', () => {
    assert.throws(() => decodeBase58('0OIl'), /Invalid base58/);
  });
});

describe('nep413MessageHash', () => {
  it('requires a 32-byte nonce, like near-kit', () => {
    assert.throws(() => nep413MessageHash({ message: 'm', nonce: new Uint8Array(4), recipient: 'r' }), /32 bytes/);
  });

  it('changes with every payload field', () => {
    const base = nep413MessageHash({ message: 'm', nonce, recipient: 'r' });
    assert.notEqual(Buffer.from(base).toString('hex'), Buffer.from(nep413MessageHash({ message: 'n', nonce, recipient: 'r' })).toString('hex'));
    assert.notEqual(Buffer.from(base).toString('hex'), Buffer.from(nep413MessageHash({ message: 'm', nonce, recipient: 'q' })).toString('hex'));
    assert.notEqual(Buffer.from(base).toString('hex'), Buffer.from(nep413MessageHash({ message: 'm', nonce, recipient: 'r', callbackUrl: 'https://x' })).toString('hex'));
  });
});

describe('verifyNep413Signature', () => {
  it('verifies a bare-base58 signature over the exact challenge', () => {
    assert.equal(
      verifyNep413Signature({ message: 'claim', recipient: 'nearstake.date', nonceBytes: nonce, signature: sign('claim'), publicKey }),
      true,
    );
  });

  it('verifies an ed25519-prefixed signature', () => {
    assert.equal(
      verifyNep413Signature({ message: 'claim', recipient: 'nearstake.date', nonceBytes: nonce, signature: `ed25519:${sign('claim')}`, publicKey }),
      true,
    );
  });

  it('rejects a signature over a different message', () => {
    assert.equal(
      verifyNep413Signature({ message: 'the real message', recipient: 'nearstake.date', nonceBytes: nonce, signature: sign('the forged message'), publicKey }),
      false,
    );
  });

  it('rejects a signature over a different nonce', () => {
    const otherNonce = new Uint8Array(32).fill(8);
    assert.equal(
      verifyNep413Signature({ message: 'claim', recipient: 'nearstake.date', nonceBytes: nonce, signature: sign('claim', 'nearstake.date', otherNonce), publicKey }),
      false,
    );
  });

  it('rejects a different recipient', () => {
    assert.equal(
      verifyNep413Signature({ message: 'claim', recipient: 'nearstake.date', nonceBytes: nonce, signature: sign('claim', 'evil.example'), publicKey }),
      false,
    );
  });

  it('rejects non-ed25519 key prefixes', () => {
    assert.equal(
      verifyNep413Signature({ message: 'x', recipient: 'r', nonceBytes: nonce, signature: 'a', publicKey: 'secp256k1:abc' }),
      false,
    );
  });
});

// The browser refuses a signature whose nonce does not carry a recent timestamp
// in its first 8 bytes, and reports that refusal as a problem with the owner's
// access keys. A random nonce decodes to ~10^19 ms and fails every time, so the
// shape of what this service hands out is load-bearing, not cosmetic.
describe('timestampedNonce', () => {
  it('is 32 bytes with a big-endian millisecond timestamp in the first 8', () => {
    const before = Date.now();
    const nonce = timestampedNonce();
    const after = Date.now();

    assert.equal(nonce.length, NONCE_BYTES);
    const stamped = Number(nonce.readBigUInt64BE(0));
    assert.ok(stamped >= before && stamped <= after, `${stamped} outside ${before}..${after}`);
  });

  it("passes near-kit's five-minute freshness window, unlike a random nonce", () => {
    const age = (nonce) => Date.now() - Number(nonce.readBigUInt64BE(0));
    const FIVE_MINUTES = 5 * 60 * 1000;

    const good = age(timestampedNonce());
    assert.ok(good >= 0 && good <= FIVE_MINUTES);

    // What `randomBytes(32)` produced: a timestamp astronomically in the future,
    // so near-kit's `age < 0` branch rejected it.
    const random = Buffer.from(Array.from({ length: NONCE_BYTES }, (_, index) => 200 + index));
    assert.ok(age(random) < 0);
  });

  it('keeps the remaining 24 bytes unpredictable', () => {
    const tail = (nonce) => nonce.subarray(NONCE_TIMESTAMP_BYTES).toString('hex');
    assert.notEqual(tail(timestampedNonce()), tail(timestampedNonce()));
  });
});
