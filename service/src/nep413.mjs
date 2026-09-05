// NEP-413 message verification, matching near-kit's serialization exactly.
//
// near-kit (which both the wallet extension and the app's own verification
// use) serializes: u32 LE tag 2147484061, then a borsh-style struct
// { message: string, nonce: [u8; 32], recipient: string, callbackUrl:
// option<string> }, hashed with SHA-256. That differs from the original NEP
// spec text (different tag, 32-byte nonce, single-byte option encoding), so
// this file mirrors near-kit byte-for byte rather than the spec.
import nacl from 'tweetnacl';
import { createHash, randomBytes } from 'node:crypto';

export const NONCE_BYTES = 32;
export const NONCE_TIMESTAMP_BYTES = 8;

/**
 * A NEP-413 nonce in near-kit's shape: an 8-byte big-endian millisecond
 * timestamp followed by 24 random bytes.
 *
 * The prefix is not decoration. The browser runs near-kit's
 * `verifyNep413Signature` on the wallet's signature before it ever reaches this
 * service, and by default that function reads those 8 bytes as a timestamp and
 * refuses anything older than five minutes or dated in the future. A plain
 * `randomBytes(32)` decodes to roughly 10^19 ms, so the check failed for every
 * profile ever signed against this service, and the studio reported it to the
 * owner as a problem with their account's full-access keys.
 *
 * Replay protection still lives in the caller — single use, bound to pool and
 * owner, expiring after `NONCE_TTL_MS`. The prefix only makes the nonce legible
 * to the library that inspects it.
 */
export function timestampedNonce(now = Date.now()) {
  const timestamp = Buffer.alloc(NONCE_TIMESTAMP_BYTES);
  timestamp.writeBigUInt64BE(BigInt(now));
  return Buffer.concat([timestamp, randomBytes(NONCE_BYTES - NONCE_TIMESTAMP_BYTES)]);
}

// near-kit's NEP413_TAG: 2^31 + 413.
const NEP413_TAG = 2147484061;

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function decodeBase58(input) {
  if (typeof input !== 'string' || input.length === 0) throw new Error('Empty base58 value.');
  const bytes = [0];
  for (const character of input) {
    const value = BASE58_ALPHABET.indexOf(character);
    if (value < 0) throw new Error('Invalid base58 character.');
    let carry = value;
    for (let index = 0; index < bytes.length; index += 1) {
      carry += bytes[index] * 58;
      bytes[index] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const character of input) {
    if (character !== '1') break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

export function encodeBase58(bytes) {
  const digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let index = 0; index < digits.length; index += 1) {
      carry += digits[index] << 8;
      digits[index] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  return digits.reverse().map((digit) => BASE58_ALPHABET[digit]).join('');
}

function borshString(value) {
  const bytes = Buffer.from(value, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([length, bytes]);
}

export function nep413MessageHash({ message, nonce, recipient, callbackUrl }) {
  if (nonce.length !== 32) throw new Error('Nonce must be exactly 32 bytes.');
  const tag = Buffer.alloc(4);
  tag.writeUInt32LE(NEP413_TAG);
  const payload = [tag, borshString(message), Buffer.from(nonce), borshString(recipient)];
  // Borsh Option<string>: one absent byte, or present flag + length + bytes.
  payload.push(callbackUrl === undefined || callbackUrl === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), borshString(callbackUrl)]));
  return createHash('sha256').update(Buffer.concat(payload)).digest();
}

// near-kit's decodeSignature: base64 first, then prefixed base58, then bare.
function decodeSignature(signature) {
  const raw = Buffer.from(signature, 'base64');
  if (raw.length === 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return new Uint8Array(raw);
  const prefixed = /^(?:ed25519:)(.+)$/.exec(signature);
  if (prefixed) return decodeBase58(prefixed[1]);
  if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(signature)) return decodeBase58(signature);
  return undefined;
}

/**
 * Verifies an NEP-413 simple-message signature exactly as near-kit would.
 * `nonceBytes` must be the exact 32-byte nonce issued for this challenge;
 * `publicKey` is `ed25519:<base58>`.
 */
export function verifyNep413Signature({ message, recipient, nonceBytes, signature, publicKey }) {
  const [curve, keyBase58] = String(publicKey).split(':');
  if (curve !== 'ed25519' || !keyBase58) return false;
  const signatureBytes = decodeSignature(signature);
  if (!signatureBytes) return false;
  const hash = nep413MessageHash({ message, nonce: nonceBytes, recipient });
  return nacl.sign.detached.verify(new Uint8Array(hash), signatureBytes, decodeBase58(keyBase58));
}
