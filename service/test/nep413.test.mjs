import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { nep413MessageHash, verifyNep413Signature, decodeBase58, encodeBase58 } from '../src/nep413.mjs';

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
