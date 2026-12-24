/**
 * Build, validate and canonicalize the community Kinesis core-account registry.
 *
 * Pure functions only: the CLI signs with node:crypto, the server verifies at
 * load, and both share the exact same canonical byte representation.
 */
import { METAL_CONFIG, METALS, type Metal } from '../domain/accounts';
import type { CoreRole, RegistryEntry, RegistryPayload } from './types';

export const REGISTRY_NAME = 'Kinesis core-account registry (community)';
export const REGISTRY_VERSION = 1;

const ROLE_ORDER: CoreRole[] = ['root', 'emission', 'hotWallet', 'feePool'];

const ROLE_COPY: Record<CoreRole, { label: string; summary: string; warning: string }> = {
  root: {
    label: 'Root account',
    summary: 'Kinesis network root account; protocol-owned.',
    warning: 'Protocol account — not a personal deposit address. Do not send funds here expecting a credit.',
  },
  emission: {
    label: 'Emission account',
    summary: 'Source of native KAU/KAG mints in the published circulation rule.',
    warning: 'Protocol mint account — not a personal deposit address. Do not send funds here expecting a credit.',
  },
  hotWallet: {
    label: 'Hot Wallet',
    summary: 'Protocol hot wallet used as the source of redemptions.',
    warning: 'Protocol hot wallet — not a personal deposit address. Do not send funds here expecting a credit.',
  },
  feePool: {
    label: 'Fee Pool',
    summary: 'Collects protocol fees; excluded from the circulation rule.',
    warning: 'Protocol fee account — not a personal deposit address. Do not send funds here expecting a credit.',
  },
};

export const REGISTRY_SCOPE =
  'The eight protocol accounts pinned for KAU and KAG (Root, Emission, Hot Wallet, Fee Pool). Kinesis also uses other addresses for operations and customers; those are not listed here.';

export const REGISTRY_DISCLAIMER =
  'Community registry derived from the pinned Kinesis protocol accounts, not issued or endorsed by Kinesis. Absence from this registry does not mean an address is unsafe or not operated by Kinesis. Never send KAU or KAG to an address you have not verified in the official Kinesis app or with Kinesis support. This checker is not a payment approval.';

export const REGISTRY_SOURCE_URL = 'https://github.com/CrHackhead/kinesis-circulation-verifier';

/** Deterministic JSON (sorted object keys) used for signing and verification. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  throw new TypeError('Registry payload contains a non-JSON value.');
}

/** The eight protocol entries derived from the same pinned accounts the verifier uses. */
export function buildRegistryEntries(): RegistryEntry[] {
  const entries: RegistryEntry[] = [];
  for (const metal of METALS) {
    const config = METAL_CONFIG[metal];
    const coin = metal === 'KAU' ? 'Kinesis Gold' : 'Kinesis Silver';
    for (const role of ROLE_ORDER) {
      const copy = ROLE_COPY[role];
      entries.push({
        address: config.accounts[role],
        metal,
        role,
        label: copy.label,
        summary: `${coin} (${metal}) · ${copy.summary}`,
        warning: copy.warning,
      });
    }
  }
  return entries;
}

export function buildRegistryPayload(generatedAt: string): RegistryPayload {
  return {
    schemaVersion: REGISTRY_VERSION,
    name: REGISTRY_NAME,
    generatedAt,
    network: 'Kinesis mainnet (Stellar-based chains · KAU and KAG)',
    scope: REGISTRY_SCOPE,
    disclaimer: REGISTRY_DISCLAIMER,
    sourceUrl: REGISTRY_SOURCE_URL,
    entries: buildRegistryEntries(),
  };
}

export interface RegistryValidationIssue {
  path: string;
  message: string;
}

/**
 * Structural and rule checks independent of the signature: every entry must be
 * one of the pinned protocol accounts, all eight must appear, no duplicates or
 * unknown entries. Returns an empty array when valid.
 */
export function validateRegistryPayload(payload: RegistryPayload): RegistryValidationIssue[] {
  const issues: RegistryValidationIssue[] = [];
  if (payload.schemaVersion !== REGISTRY_VERSION) {
    issues.push({ path: 'schemaVersion', message: `Expected schemaVersion ${REGISTRY_VERSION}.` });
  }
  if (!Array.isArray(payload.entries)) {
    return [...issues, { path: 'entries', message: 'entries must be an array.' }];
  }
  const expected = buildRegistryEntries();
  const expectedByKey = new Map(expected.map((entry) => [`${entry.metal}:${entry.role}`, entry]));
  const seenKeys = new Set<string>();
  const seenAddresses = new Set<string>();
  payload.entries.forEach((entry, index) => {
    const key = `${entry.metal}:${entry.role}`;
    const base = `entries[${index}]`;
    if (!expectedByKey.has(key)) {
      issues.push({ path: base, message: `Unknown metal/role combination: ${key}.` });
      return;
    }
    if (seenKeys.has(key)) issues.push({ path: base, message: `Duplicate entry for ${key}.` });
    seenKeys.add(key);
    if (seenAddresses.has(entry.address)) issues.push({ path: base, message: `Duplicate address ${entry.address}.` });
    seenAddresses.add(entry.address);
    const reference = expectedByKey.get(key);
    if (reference && entry.address !== reference.address) {
      issues.push({ path: `${base}.address`, message: `Address does not match the pinned ${key} account.` });
    }
    if (!entry.label || !entry.summary || !entry.warning) {
      issues.push({ path: base, message: 'label, summary and warning are required.' });
    }
    if (!entry.warning || !/not a personal deposit address/i.test(entry.warning)) {
      issues.push({ path: `${base}.warning`, message: 'Protocol accounts must carry the deposit warning.' });
    }
  });
  for (const key of expectedByKey.keys()) {
    if (!seenKeys.has(key)) issues.push({ path: 'entries', message: `Missing pinned account ${key}.` });
  }
  return issues;
}

/** Check the address against registry entries. Does not normalize or validate StrKey syntax. */
export function findRegistryEntries(payload: RegistryPayload, address: string): RegistryEntry[] {
  return payload.entries.filter((entry) => entry.address === address);
}

/** Used in UI and lookup notices: why an unknown result is not an accusation. */
export function unknownNotice(address: string): string {
  return `Address ${address} is not one of the eight Kinesis protocol accounts in this registry. That does not mean it is unsafe or not operated by Kinesis — other Kinesis addresses exist. Only send funds to an address you obtained from the official Kinesis app or support.`;
}

// Re-export metal type convenience for consumers of the registry payload.
export type { Metal };
