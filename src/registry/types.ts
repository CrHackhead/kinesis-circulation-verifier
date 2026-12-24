import type { Metal } from '../domain/accounts';

export type CoreRole = 'root' | 'emission' | 'hotWallet' | 'feePool';

export interface RegistryEntry {
  address: string;
  metal: Metal;
  role: CoreRole;
  label: string;
  /** One-line description of the protocol role. */
  summary: string;
  /** Plain-language guidance: these protocol accounts are not deposit addresses. */
  warning: string;
}

export interface RegistryPayload {
  schemaVersion: 1;
  name: string;
  generatedAt: string;
  network: 'Kinesis mainnet (Stellar-based chains · KAU and KAG)';
  scope: string;
  disclaimer: string;
  sourceUrl: string;
  entries: RegistryEntry[];
}

export interface SignedRegistryDocument {
  payload: RegistryPayload;
  signature: {
    algorithm: 'ed25519';
    keyId: string;
    /** Base64 signature over the canonical JSON of `payload`. */
    value: string;
  };
}

/** GET /api/v1/addresses */
export interface RegistryResponse {
  name: string;
  generatedAt: string;
  scope: string;
  disclaimer: string;
  sourceUrl: string;
  keyId: string;
  fingerprint: string;
  publicKeyPem: string;
  document: SignedRegistryDocument;
  counts: { entries: number };
}

export interface AddressLookupResponse {
  address: string;
  verdict: 'known-core-account' | 'not-in-registry';
  entries: RegistryEntry[];
  notice: string;
  registry: {
    name: string;
    generatedAt: string;
    scope: string;
    disclaimer: string;
    keyId: string;
    fingerprint: string;
    verified: boolean;
  };
}
