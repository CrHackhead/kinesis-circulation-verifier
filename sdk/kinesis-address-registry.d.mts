export function canonicalJson(value: unknown): string;
export function verifySignedRegistry(document: unknown, publicKeyPem: string): {
  entries: Array<Record<string, unknown>>;
  [key: string]: unknown;
};
export function lookup(
  payload: { entries?: Array<Record<string, unknown>> } | null | undefined,
  address: string,
): {
  address: string;
  verdict: 'known-core-account' | 'not-in-registry';
  entries: Array<Record<string, unknown>>;
  notice: string;
};
export function loadRegistry(
  url: string,
  publicKeyPem: string,
  fetchImpl?: typeof fetch,
): Promise<{ document: unknown; payload: { entries: Array<Record<string, unknown>>; [key: string]: unknown } }>;
