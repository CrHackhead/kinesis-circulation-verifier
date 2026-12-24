/**
 * Stellar/Kinesis StrKey validation for public G-addresses.
 *
 * This module deliberately does not decode secret seeds. An input starting
 * with "S" is recognised only so callers can refuse it without processing it.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ED25519_PUBLIC_KEY_VERSION = 6 << 3; // 0x30, ASCII "G" once base32-encoded
const VALID_ADDRESS = /^G[A-Z2-7]{55}$/;

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) : crc << 1;
    }
    crc &= 0xffff;
  }
  return crc;
}

function base32Decode(text: string): Uint8Array | null {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) return null;
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  // All padding bits must be zero; there must be no leftover whole byte.
  if (bits >= 5) return null;
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(bytes);
}

/** True for a checksum-valid Kinesis/Stellar Ed25519 public key (G…, 56 chars). */
export function isValidPublicKey(value: string): boolean {
  const text = value.trim().toUpperCase();
  if (!VALID_ADDRESS.test(text)) return false;
  const decoded = base32Decode(text);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== ED25519_PUBLIC_KEY_VERSION) return false;
  const checksum = decoded[33]! | (decoded[34]! << 8);
  return crc16Xmodem(decoded.subarray(0, 33)) === checksum;
}

/** Returns the canonical uppercase address, or null when the input is not a valid public key. */
export function normalizePublicKey(value: string): string | null {
  const text = value.trim().toUpperCase();
  return isValidPublicKey(text) ? text : null;
}

export type AddressInputKind = 'empty' | 'secret-key' | 'public-key' | 'invalid';

/**
 * Classify pasted text locally. `secret-key` means the input looked like an
 * S… seed: callers must not send it anywhere, log it, or treat it as an address.
 */
export function classifyAddressInput(raw: string): AddressInputKind {
  const text = raw.trim().toUpperCase();
  if (text.length === 0) return 'empty';
  if (/^S[A-Z2-7]{55}$/.test(text)) return 'secret-key';
  if (VALID_ADDRESS.test(text)) return isValidPublicKey(text) ? 'public-key' : 'invalid';
  return 'invalid';
}
