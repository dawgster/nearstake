// NEP-413 message verification, matching near-kit's serialization exactly.
//
// near-kit (which both the wallet extension and the app's own verification
// use) serializes: u32 LE tag 2147484061, then a borsh-style struct
// { message: string, nonce: [u8; 32], recipient: string, callbackUrl:
// option<string> }, hashed with SHA-256. That differs from the original NEP
// spec text (different tag, 32-byte nonce, single-byte option encoding), so
// this file mirrors near-kit byte-for byte rather than the spec.
import nacl from 'tweetnacl';
import { createHash } from 'node:crypto';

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
