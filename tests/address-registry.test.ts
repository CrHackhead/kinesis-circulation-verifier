import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { METAL_CONFIG, METALS } from '../src/domain/accounts';
import { deriveMasterPublicKey } from '../src/domain/derive';
import { classifyAddressInput, isValidPublicKey, normalizePublicKey } from '../src/domain/strkey';
import { SignalInputError } from '../server/signal/errors';
import { keyInfo, loadRegistry, lookupAddress, toRegistryResponse, verifySignedRegistry } from '../server/registry';
import { lookupInVerifiedRegistry, verifyRegistryInBrowser } from '../src/registry/browser';
import { buildRegistryEntries, buildRegistryPayload, canonicalJson, validateRegistryPayload } from '../src/registry/registry';
import type { RegistryPayload, SignedRegistryDocument } from '../src/registry/types';

const registryDir = fileURLToPath(new URL('../registry/', import.meta.url));
const DOCUMENT = `${registryDir}kinesis-addresses.signed.json`;
const PUBLIC_KEY = `${registryDir}registry-public-key.pem`;

function signWith(payload: RegistryPayload, privateKey: ReturnType<typeof createPrivateKey>): SignedRegistryDocument {
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  const { keyId } = keyInfo(publicPem);
  return {
    payload,
    signature: {
      algorithm: 'ed25519',
      keyId,
      value: cryptoSign(null, Buffer.from(canonicalJson(payload), 'utf8'), privateKey).toString('base64'),
    },
  };
}

describe('StrKey input validation', () => {
  it('accepts the pinned Kinesis addresses and rejects altered checksums', () => {
    for (const metal of METALS) {
      for (const address of Object.values(METAL_CONFIG[metal].accounts)) {
        expect(isValidPublicKey(address)).toBe(true);
        expect(normalizePublicKey(` ${address.toLowerCase()} `)).toBe(address);
        expect(classifyAddressInput(address)).toBe('public-key');
      }
    }
    const address = METAL_CONFIG.KAU.accounts.hotWallet;
    const altered = `${address.slice(0, -1)}${address.endsWith('A') ? 'B' : 'A'}`;
    expect(isValidPublicKey(altered)).toBe(false);
    expect(classifyAddressInput(altered)).toBe('invalid');
    expect(isValidPublicKey('GABC')).toBe(false);
    expect(normalizePublicKey('not an address')).toBeNull();
  });

  it('recognises a secret-seed-shaped input without treating it as an address', () => {
    const secretShaped = `S${'A'.repeat(55)}`;
    expect(classifyAddressInput(secretShaped)).toBe('secret-key');
    expect(classifyAddressInput('')).toBe('empty');
    expect(classifyAddressInput('hello')).toBe('invalid');
  });
});

describe('Community core-account registry', () => {
  it('derives exactly the eight pinned accounts with warnings, deterministically', () => {
    const payload = buildRegistryPayload('2026-12-24T00:00:00.000Z');
    expect(payload.entries).toHaveLength(8);
    expect(validateRegistryPayload(payload)).toEqual([]);
    const keys = payload.entries.map((entry) => `${entry.metal}:${entry.role}`);
    expect(keys).toEqual(['KAU:root', 'KAU:emission', 'KAU:hotWallet', 'KAU:feePool', 'KAG:root', 'KAG:emission', 'KAG:hotWallet', 'KAG:feePool']);
    for (const entry of payload.entries) {
      expect(entry.address).toBe(METAL_CONFIG[entry.metal].accounts[entry.role]);
      expect(entry.warning).toMatch(/not a personal deposit address/i);
    }
    // Same payload constructed in a different key order canonicalizes identically.
    const a = canonicalJson({ b: 1, a: { z: [3, { y: 2, x: 1 }], k: 'v' } });
    const b = canonicalJson({ a: { k: 'v', z: [3, { x: 1, y: 2 }] }, b: 1 });
    expect(a).toBe(b);
  });

  it('signs and verifies, and rejects tampering, wrong keys and non-pinned modifications', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const payload = buildRegistryPayload('2026-12-24T00:00:00.000Z');
    const document = signWith(payload, privateKey);
    const verified = verifySignedRegistry(document, publicPem);
    expect(verified.payload.entries).toEqual(payload.entries);
    expect(verified.keyId).toBe(document.signature.keyId);

    // Payload tampering after signing.
    const tampered = structuredClone(document);
    tampered.payload.entries[0]!.summary = 'Tampered summary';
    expect(() => verifySignedRegistry(tampered, publicPem)).toThrow(/invalid/i);

    // Same payload signed by a different key cannot pass as the original key.
    const other = generateKeyPairSync('ed25519');
    const otherPublicPem = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(() => verifySignedRegistry(document, otherPublicPem)).toThrow(/keyId|invalid/i);
    const otherSigned = signWith(payload, other.privateKey);
    expect(() => verifySignedRegistry(otherSigned, publicPem)).toThrow(/keyId/i);

    // Even a validly re-signed registry cannot swap in an address that is not the pinned account.
    const swapped = buildRegistryPayload('2026-12-24T00:00:00.000Z');
    swapped.entries[0]!.address = deriveMasterPublicKey('attacker passphrase');
    const swappedDocument = signWith(swapped, privateKey);
    expect(() => verifySignedRegistry(swappedDocument, publicPem)).toThrow(/pinned/i);
    expect(validateRegistryPayload(swapped).some((issue) => issue.path.includes('address'))).toBe(true);
  });

  it('ships a valid committed registry matching the pinned public key', () => {
    const loaded = loadRegistry(DOCUMENT, PUBLIC_KEY);
    expect(loaded.payload.entries).toHaveLength(8);
    expect(loaded.payload.entries).toEqual(buildRegistryEntries());
    expect(loaded.keyId).toMatch(/^registry-key-[0-9a-f]{16}$/);
    expect(loaded.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // The public key file itself is what was used for the fingerprint.
    const info = keyInfo(readFileSync(PUBLIC_KEY, 'utf8'));
    expect(info.keyId).toBe(loaded.keyId);
  });

  it('looks up known, unknown, malformed and secret-shaped inputs honestly', () => {
    const loaded = loadRegistry(DOCUMENT, PUBLIC_KEY);
    const emission = METAL_CONFIG.KAU.accounts.emission;
    const known = lookupAddress(loaded, emission);
    expect(known.verdict).toBe('known-core-account');
    expect(known.address).toBe(emission);
    expect(known.entries).toHaveLength(1);
    expect(known.entries[0]).toMatchObject({ metal: 'KAU', role: 'emission' });
    expect(known.notice).toContain('not a personal deposit address');
    expect(known.registry.verified).toBe(true);

    const randomValid = deriveMasterPublicKey('some-other-passphrase-for-testing');
    expect(isValidPublicKey(randomValid)).toBe(true);
    const unknown = lookupAddress(loaded, randomValid);
    expect(unknown.verdict).toBe('not-in-registry');
    expect(unknown.entries).toEqual([]);
    expect(unknown.notice).toContain('does not mean it is unsafe or not operated by Kinesis');
    expect(unknown.notice).not.toMatch(/scam|fake/i);

    const secretShaped = `S${'A'.repeat(55)}`;
    try {
      lookupAddress(loaded, secretShaped);
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(SignalInputError);
      expect((error as Error).message).toMatch(/secret key/i);
      expect((error as Error).message).not.toContain(secretShaped);
    }
    expect(() => lookupAddress(loaded, 'hello')).toThrow(/valid Kinesis public address/i);
    expect(() => lookupAddress(loaded, '')).toThrow(/Paste a Kinesis public address/i);
  });

  it('verifies the committed registry with the browser WebCrypto path used by the static build and rejects tampering', async () => {
    const loaded = loadRegistry(DOCUMENT, PUBLIC_KEY);
    const wrapper = toRegistryResponse(loaded);
    const verified = await verifyRegistryInBrowser(wrapper);
    expect(verified.payload).toEqual(loaded.payload);
    expect(verified.keyId).toBe(loaded.keyId);
    expect(verified.fingerprint).toBe(loaded.fingerprint);
    expect(verified.payload.entries).toHaveLength(8);

    const known = lookupInVerifiedRegistry(wrapper, verified.payload, METAL_CONFIG.KAG.accounts.hotWallet);
    expect(known.verdict).toBe('known-core-account');
    expect(known.entries[0]).toMatchObject({ metal: 'KAG', role: 'hotWallet' });
    expect(known.registry.verified).toBe(true);
    expect(known.notice).toContain('not a personal deposit address');
    const unknown = lookupInVerifiedRegistry(wrapper, verified.payload, deriveMasterPublicKey('unknown-browser-test'));
    expect(unknown.verdict).toBe('not-in-registry');
    expect(unknown.notice).toContain('does not mean it is unsafe or not operated by Kinesis');

    const tampered = structuredClone(wrapper);
    tampered.document.payload.entries[0]!.summary = 'Tampered summary';
    await expect(verifyRegistryInBrowser(tampered)).rejects.toThrow(/signature is invalid/i);
    const wrongFingerprint = structuredClone(wrapper);
    wrongFingerprint.fingerprint = '0'.repeat(64);
    await expect(verifyRegistryInBrowser(wrongFingerprint)).rejects.toThrow(/fingerprint/i);
    const malformed = structuredClone(wrapper) as unknown as { document: { signature: { algorithm: string } } };
    malformed.document.signature.algorithm = 'none';
    await expect(verifyRegistryInBrowser(malformed as unknown as typeof wrapper)).rejects.toThrow(/malformed|ed25519/i);
  });

  it('the zero-dependency SDK verifies the committed document and detects tampering', async () => {
    const sdk = await import('../sdk/kinesis-address-registry.mjs');
    const document = JSON.parse(readFileSync(DOCUMENT, 'utf8')) as SignedRegistryDocument;
    const publicPem = readFileSync(PUBLIC_KEY, 'utf8');
    const payload = sdk.verifySignedRegistry(document, publicPem);
    expect(payload.entries).toHaveLength(8);
    const emission = METAL_CONFIG.KAG.accounts.hotWallet;
    expect(sdk.lookup(payload, emission.toLowerCase()).verdict).toBe('known-core-account');
    expect(sdk.lookup(payload, deriveMasterPublicKey('unknown-test-key')).verdict).toBe('not-in-registry');
    const tampered = structuredClone(document) as SignedRegistryDocument;
    tampered.payload.entries[1]!.label = 'Changed';
    expect(() => sdk.verifySignedRegistry(tampered, publicPem)).toThrow(/invalid/i);
  });
});
