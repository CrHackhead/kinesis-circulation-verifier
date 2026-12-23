import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';

/**
 * Minimal Stellar Ed25519 public-key (G-address) derivation used only by the
 * account-pinning script and tests.
 *
 * Stellar's Keypair.master(passphrase) is the Ed25519 public key for the
 * SHA-256 of the passphrase, encoded as a StrKey. This uses Node's built-in
 * crypto and the public Stellar address format, avoiding a full blockchain SDK
 * (and its HTTP/transitive dependencies) solely for account verification.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ED25519_PUBLIC_KEY_VERSION = 6 << 3; // ASCII "G" when base32-encoded.

// RFC 8410 PrivateKeyInfo prefix for a 32-byte Ed25519 seed (16 bytes).
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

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

function base32Encode(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      buffer = (buffer << 1) | ((byte >> bit) & 1);
      bits += 1;
      if (bits === 5) {
        output += BASE32_ALPHABET[buffer]!;
        buffer = 0;
        bits = 0;
      }
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f]!;
  return output;
}

/** Encode a raw 32-byte Ed25519 public key as a Stellar G-address (StrKey). */
export function encodeEd25519PublicKey(rawPublicKey: Uint8Array): string {
  if (rawPublicKey.length !== 32) throw new RangeError('An Ed25519 public key must be exactly 32 bytes.');

  const payload = new Uint8Array(1 + rawPublicKey.length);
  payload[0] = ED25519_PUBLIC_KEY_VERSION;
  payload.set(rawPublicKey, 1);

  const checksum = crc16Xmodem(payload);
  const encoded = new Uint8Array(payload.length + 2);
  encoded.set(payload);
  // StrKey stores the CRC-16/XModem checksum little-endian.
  encoded[payload.length] = checksum & 0xff;
  encoded[payload.length + 1] = checksum >> 8;

  return base32Encode(encoded);
}

/**
 * Equivalent of Stellar's Keypair.master(passphrase).publicKey() for the
 * Kinesis network passphrases used by this project.
 */
export function deriveMasterPublicKey(passphrase: string): string {
  if (passphrase.length === 0) throw new RangeError('A network passphrase is required.');

  const seed = createHash('sha256').update(passphrase, 'utf8').digest();
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKeyDer = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  // SubjectPublicKeyInfo ends with the 32-byte raw Ed25519 public key.
  return encodeEd25519PublicKey(new Uint8Array(publicKeyDer.subarray(publicKeyDer.length - 32)));
}

/** Derive the four Kinesis accounting accounts from a network passphrase. */
export function deriveKinesisAccounts(networkPassphrase: string): {
  root: string;
  emission: string;
  hotWallet: string;
  feePool: string;
} {
  return {
    root: deriveMasterPublicKey(networkPassphrase),
    emission: deriveMasterPublicKey(`${networkPassphrase}emission`),
    hotWallet: deriveMasterPublicKey(`${networkPassphrase}exchange`),
    feePool: deriveMasterPublicKey(`${networkPassphrase}feepool`),
  };
}
