#!/usr/bin/env node
/**
 * Registry tooling for the community Kinesis core-account registry.
 *
 *   tsx scripts/registry-tool.ts keygen [--force]      generate a new Ed25519 key pair
 *   tsx scripts/registry-tool.ts build                 sign registry/kinesis-addresses.signed.json
 *   tsx scripts/registry-tool.ts verify                verify signature + pinned accounts
 *   tsx scripts/registry-tool.ts lookup <address>      lookup like the server does
 *
 * Defaults: private key in .signal/registry-signing-key.pem (gitignored, never
 * committed), public key in registry/registry-public-key.pem, signed document
 * in registry/kinesis-addresses.signed.json. For a production registry the
 * signing key belongs with the organisation publishing the list, not a repo.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyInfo, loadRegistry, lookupAddress } from '../server/registry';
import { buildRegistryPayload, canonicalJson } from '../src/registry/registry';
import type { SignedRegistryDocument } from '../src/registry/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PUBLIC_KEY = path.join(ROOT, 'registry', 'registry-public-key.pem');
const DEFAULT_DOCUMENT = path.join(ROOT, 'registry', 'kinesis-addresses.signed.json');
const DEFAULT_PRIVATE_KEY = path.join(ROOT, '.signal', 'registry-signing-key.pem');

function usage(): void {
  console.log(`Usage:
  tsx scripts/registry-tool.ts keygen [--force] [--private <pem>] [--public <pem>]
  tsx scripts/registry-tool.ts build [--key <pem>] [--out <json>] [--at <ISO timestamp>]
  tsx scripts/registry-tool.ts verify [--registry <json>] [--public-key <pem>]
  tsx scripts/registry-tool.ts lookup <address> [--registry <json>] [--public-key <pem>]`);
}

function option(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? path.resolve(args[index + 1] ?? '') : fallback;
}

function keygen(args: string[]): void {
  const privatePath = option(args, '--private', DEFAULT_PRIVATE_KEY);
  const publicPath = option(args, '--public', DEFAULT_PUBLIC_KEY);
  const force = args.includes('--force');
  if (!force && (existsSync(privatePath) || existsSync(publicPath))) {
    throw new Error('A registry key already exists. Pass --force to replace it (this invalidates the current signature).');
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  mkdirSync(path.dirname(privatePath), { recursive: true });
  mkdirSync(path.dirname(publicPath), { recursive: true });
  writeFileSync(privatePath, privatePem, { mode: 0o600 });
  writeFileSync(publicPath, publicPem, { mode: 0o644 });
  const info = keyInfo(publicPem);
  console.log(`Wrote private key: ${privatePath} (keep secret; gitignored)`);
  console.log(`Wrote public key:  ${publicPath}`);
  console.log(`keyId: ${info.keyId}`);
  console.log(`fingerprint (sha256 of SPKI DER): ${info.fingerprint}`);
}

function build(args: string[]): void {
  const keyPath = option(args, '--key', DEFAULT_PRIVATE_KEY);
  const outPath = option(args, '--out', DEFAULT_DOCUMENT);
  const atIndex = args.indexOf('--at');
  const generatedAt = atIndex >= 0 && args[atIndex + 1] ? new Date(args[atIndex + 1] ?? '') : new Date();
  if (Number.isNaN(generatedAt.getTime())) throw new Error('--at must be a valid ISO timestamp.');
  const privatePem = readFileSync(keyPath, 'utf8');
  const privateKey = createPrivateKey(privatePem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Registry signing key must be Ed25519.');
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  const info = keyInfo(publicPem);
  const payload = buildRegistryPayload(generatedAt.toISOString());
  const signature = cryptoSign(null, Buffer.from(canonicalJson(payload), 'utf8'), privateKey).toString('base64');
  const document: SignedRegistryDocument = {
    payload,
    signature: { algorithm: 'ed25519', keyId: info.keyId, value: signature },
  };
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`Signed ${payload.entries.length} entries in ${outPath}`);
  console.log(`keyId: ${info.keyId}`);
  console.log(`fingerprint: ${info.fingerprint}`);
  console.log(`generatedAt: ${generatedAt.toISOString()}`);
}

function verify(args: string[]): void {
  const registryPath = option(args, '--registry', DEFAULT_DOCUMENT);
  const publicKeyPath = option(args, '--public-key', DEFAULT_PUBLIC_KEY);
  const loaded = loadRegistry(registryPath, publicKeyPath);
  console.log(`VALID registry: ${loaded.payload.entries.length} entries · keyId ${loaded.keyId} · fingerprint ${loaded.fingerprint}`);
  for (const entry of loaded.payload.entries) {
    console.log(`  ${entry.metal} ${entry.role.padEnd(10)} ${entry.address} · ${entry.label}`);
  }
}

function lookup(args: string[]): void {
  const address = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
  if (!address) throw new Error('lookup requires an address (place it before any --options).');
  const registryPath = option(args, '--registry', DEFAULT_DOCUMENT);
  const publicKeyPath = option(args, '--public-key', DEFAULT_PUBLIC_KEY);
  const loaded = loadRegistry(registryPath, publicKeyPath);
  console.log(JSON.stringify(lookupAddress(loaded, address), null, 2));
}

function main(): void {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'keygen':
      keygen(rest);
      break;
    case 'build':
      build(rest);
      break;
    case 'verify':
      verify(rest);
      break;
    case 'lookup':
      lookup(rest);
      break;
    default:
      usage();
      if (command !== '--help' && command !== '-h') process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
