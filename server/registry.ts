/**
 * Loaded, verified community registry of Kinesis core accounts.
 *
 * The server verifies the Ed25519 signature and the pinned-account rules once
 * at startup and fails closed (refuses to load) on any mismatch. Every lookup
 * is then an in-memory check against the verified entries.
 */
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { classifyAddressInput, normalizePublicKey } from '../src/domain/strkey';
import { canonicalJson, findRegistryEntries, unknownNotice, validateRegistryPayload } from '../src/registry/registry';
import type {
  AddressLookupResponse,
  RegistryPayload,
  RegistryResponse,
  SignedRegistryDocument,
} from '../src/registry/types';
import { SignalInputError } from './signal/errors';

export interface LoadedRegistry {
  document: SignedRegistryDocument;
  payload: RegistryPayload;
  publicKeyPem: string;
  keyId: string;
  fingerprint: string;
}

/** Derive the key id + fingerprint (SHA-256 of the SPKI DER) from a PEM public key. */
export function keyInfo(publicKeyPem: string): { keyId: string; fingerprint: string } {
  const publicKey = createPublicKey(publicKeyPem);
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = createHash('sha256').update(der).digest('hex');
  return { keyId: `registry-key-${fingerprint.slice(0, 16)}`, fingerprint };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Verify signature, key id, and pinned-account rules. Throws on any failure. */
export function verifySignedRegistry(document: unknown, publicKeyPem: string): LoadedRegistry {
  if (!isRecord(document) || !isRecord(document.payload) || !isRecord(document.signature)) {
    throw new Error('Registry document must contain payload and signature objects.');
  }
  const signature = document.signature;
  if (signature.algorithm !== 'ed25519') throw new Error('Registry signature must use ed25519.');
  if (typeof signature.value !== 'string' || signature.value.length === 0) {
    throw new Error('Registry signature value is missing.');
  }
  const { keyId, fingerprint } = keyInfo(publicKeyPem);
  if (signature.keyId !== keyId) {
    throw new Error(`Registry signature keyId ${String(signature.keyId)} does not match the pinned public key (${keyId}).`);
  }
  const payload = document.payload as unknown as RegistryPayload;
  const data = Buffer.from(canonicalJson(payload), 'utf8');
  let signatureValid = false;
  try {
    signatureValid = verifySignature(null, data, createPublicKey(publicKeyPem), Buffer.from(signature.value, 'base64'));
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) throw new Error('Registry signature is invalid.');
  const issues = validateRegistryPayload(payload);
  if (issues.length > 0) {
    throw new Error(`Registry content failed validation: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`);
  }
  return {
    document: document as unknown as SignedRegistryDocument,
    payload,
    publicKeyPem,
    keyId,
    fingerprint,
  };
}

export function loadRegistry(documentPath: string, publicKeyPath: string): LoadedRegistry {
  const document = JSON.parse(readFileSync(documentPath, 'utf8')) as unknown;
  const publicKeyPem = readFileSync(publicKeyPath, 'utf8');
  return verifySignedRegistry(document, publicKeyPem);
}

export function toRegistryResponse(loaded: LoadedRegistry): RegistryResponse {
  const { payload } = loaded;
  return {
    name: payload.name,
    generatedAt: payload.generatedAt,
    scope: payload.scope,
    disclaimer: payload.disclaimer,
    sourceUrl: payload.sourceUrl,
    keyId: loaded.keyId,
    fingerprint: loaded.fingerprint,
    publicKeyPem: loaded.publicKeyPem,
    document: loaded.document,
    counts: { entries: payload.entries.length },
  };
}

/**
 * Look up untrusted input. Secret-seed-looking input (S…) is rejected before
 * any normalization and never echoed back; invalid public keys explain the
 * required format. A valid address absent from the registry is explicitly
 * reported as "not in this registry", never as "not Kinesis" or "unsafe".
 */
export function lookupAddress(loaded: LoadedRegistry, raw: string): AddressLookupResponse {
  const kind = classifyAddressInput(raw);
  if (kind === 'secret-key') {
    throw new SignalInputError(
      'That looks like a Kinesis secret key (starts with S). Never share it. The request was rejected without being processed or stored.',
      400,
    );
  }
  if (kind === 'empty') throw new SignalInputError('Paste a Kinesis public address starting with G.', 400);
  const address = normalizePublicKey(raw);
  if (!address) {
    throw new SignalInputError(
      'Not a valid Kinesis public address. A public address is 56 characters starting with G and has a built-in checksum.',
      400,
    );
  }
  const entries = findRegistryEntries(loaded.payload, address);
  return {
    address,
    verdict: entries.length > 0 ? 'known-core-account' : 'not-in-registry',
    entries,
    notice:
      entries.length > 0
        ? 'This is a known Kinesis protocol account, derived from the pinned core accounts. It is not a personal deposit address.'
        : unknownNotice(address),
    registry: {
      name: loaded.payload.name,
      generatedAt: loaded.payload.generatedAt,
      scope: loaded.payload.scope,
      disclaimer: loaded.payload.disclaimer,
      keyId: loaded.keyId,
      fingerprint: loaded.fingerprint,
      verified: true,
    },
  };
}
