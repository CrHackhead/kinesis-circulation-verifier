/**
 * Browser-side verification for the static Address Check build. Uses the
 * Web Crypto API's Ed25519 support (with SPKI public keys). No server or
 * third-party library is required; the public key travels with the static
 * snapshot, so the integrity guarantee is only as strong as the static host.
 * For a stronger trust anchor, pin the public key/fingerprint from this
 * repository's committed registry/registry-public-key.pem out of band.
 */
import {
  canonicalJson,
  findRegistryEntries,
  unknownNotice,
  validateRegistryPayload,
} from './registry';
import type {
  AddressLookupResponse,
  RegistryPayload,
  RegistryResponse,
} from './types';

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  if (body.length === 0) throw new Error('The registry snapshot has no public key PEM.');
  const binary = atob(body);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return [...view].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface BrowserVerifiedRegistry {
  payload: RegistryPayload;
  keyId: string;
  fingerprint: string;
}

/** Verify the embedded signed registry in the browser: key fingerprint, keyId, Ed25519 signature, pinned-account rules. */
export async function verifyRegistryInBrowser(wrapper: RegistryResponse): Promise<BrowserVerifiedRegistry> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('This browser does not expose Web Crypto, so the static registry signature cannot be verified.');
  }
  const document = wrapper.document;
  if (!document || !document.payload || !document.signature || document.signature.algorithm !== 'ed25519') {
    throw new Error('The static registry snapshot is malformed or its signature algorithm is not ed25519.');
  }
  const der = pemToDer(wrapper.publicKeyPem);
  const fingerprint = bytesToHex(await subtle.digest('SHA-256', der));
  const keyId = `registry-key-${fingerprint.slice(0, 16)}`;
  if (wrapper.fingerprint !== fingerprint) throw new Error('The static snapshot fingerprint does not match its public key.');
  if (wrapper.keyId !== keyId || document.signature.keyId !== keyId) throw new Error('The static snapshot keyId does not match its public key.');
  let valid = false;
  try {
    const key = await subtle.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
    const data = new TextEncoder().encode(canonicalJson(document.payload));
    valid = await subtle.verify({ name: 'Ed25519' }, key, base64ToBytes(document.signature.value), data);
  } catch (error) {
    throw new Error(`This browser could not verify the Ed25519 signature (${error instanceof Error ? error.message : 'Web Crypto error'}). Use the live API or the Node SDK instead.`);
  }
  if (!valid) throw new Error('The static registry signature is invalid.');
  const issues = validateRegistryPayload(document.payload);
  if (issues.length > 0) {
    throw new Error(`The static registry failed pinned-account validation: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`);
  }
  return { payload: document.payload, keyId, fingerprint };
}

/** In-browser lookup against an already verified registry payload. Mirrors the server's lookup response. */
export function lookupInVerifiedRegistry(wrapper: RegistryResponse, payload: RegistryPayload, address: string): AddressLookupResponse {
  const entries = findRegistryEntries(payload, address);
  return {
    address,
    verdict: entries.length > 0 ? 'known-core-account' : 'not-in-registry',
    entries,
    notice:
      entries.length > 0
        ? 'This is a known Kinesis protocol account, derived from the pinned core accounts. It is not a personal deposit address.'
        : unknownNotice(address),
    registry: {
      name: payload.name,
      generatedAt: payload.generatedAt,
      scope: payload.scope,
      disclaimer: payload.disclaimer,
      keyId: wrapper.keyId,
      fingerprint: wrapper.fingerprint,
      verified: true,
    },
  };
}
