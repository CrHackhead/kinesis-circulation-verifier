// Tiny zero-dependency Node client for the community Kinesis core-account registry.
//
//   import { loadRegistry, lookup } from './sdk/kinesis-address-registry.mjs';
//   const { payload } = await loadRegistry('http://127.0.0.1:4173/api/v1/addresses',
//     fs.readFileSync('registry/registry-public-key.pem', 'utf8'));
//   console.log(lookup(payload, 'G…'));
//
// In production, obtain the public key through a trusted channel separate from
// the registry URL (for example, the source repository). A signature only
// proves the list was signed by that key; it does not mean Kinesis endorsed it.
import { createHash, createPublicKey, verify } from 'node:crypto';

/** Deterministic JSON: object keys sorted, arrays in order. Must match src/registry/registry.ts. */
export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  throw new TypeError('Registry payload contains a non-JSON value.');
}

/**
 * Verify the detached Ed25519 signature in a signed registry document.
 * Returns the payload; throws when anything is missing, mis-keyed or tampered with.
 */
export function verifySignedRegistry(document, publicKeyPem) {
  if (!document || typeof document !== 'object' || !document.payload || !document.signature) {
    throw new Error('Registry document must contain payload and signature objects.');
  }
  const { payload, signature } = document;
  if (signature.algorithm !== 'ed25519' || typeof signature.value !== 'string') {
    throw new Error('Registry signature must be an ed25519 base64 signature.');
  }
  const publicKey = createPublicKey(publicKeyPem);
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = createHash('sha256').update(der).digest('hex');
  const keyId = `registry-key-${fingerprint.slice(0, 16)}`;
  if (signature.keyId !== keyId) {
    throw new Error('Registry signature keyId does not match the supplied public key.');
  }
  const ok = verify(null, Buffer.from(canonicalJson(payload), 'utf8'), publicKey, Buffer.from(signature.value, 'base64'));
  if (!ok) throw new Error('Registry signature is invalid (payload was modified or signed by another key).');
  return payload;
}

/** Look up a G-address in payload.entries. Unknown means "not in this list", not "unsafe". */
export function lookup(payload, address) {
  const normalized = String(address).trim().toUpperCase();
  const entries = Array.isArray(payload?.entries) ? payload.entries.filter((entry) => entry.address === normalized) : [];
  return {
    address: normalized,
    verdict: entries.length > 0 ? 'known-core-account' : 'not-in-registry',
    entries,
    notice:
      entries.length > 0
        ? 'Known Kinesis protocol account. It is not a personal deposit address.'
        : 'Not one of the eight Kinesis protocol accounts in this registry. That does not mean the address is unsafe or not operated by Kinesis.',
  };
}

/**
 * Fetch a registry document from a URL and verify it against a pinned public key.
 * The public key argument must come from the caller, not from the fetched body.
 */
export async function loadRegistry(url, publicKeyPem, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Registry request failed with HTTP ${response.status}.`);
  const body = await response.json();
  // The API wraps the signed document plus metadata; accept either the wrapper or a bare document.
  const document = body && typeof body === 'object' && 'document' in body ? body.document : body;
  const payload = verifySignedRegistry(document, publicKeyPem);
  return { document, payload };
}
