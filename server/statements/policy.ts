/**
 * Safety policy for the local-first Yield Receipts route.
 *
 * `/api/v1/statements/report` accepts a read-only Kinesis key pair in its
 * request body and signs Kinesis GETs. It is meant for local, first-party use.
 * A server bound to loopback enables it by default (npm run demo, yield:local).
 * A server bound to a non-loopback address disables it unless the operator
 * explicitly opts in with SIGNAL_ENABLE_STATEMENTS=1. SIGNAL_DISABLE_STATEMENTS=1
 * always wins.
 */

/** True for bind addresses that only accept local connections. */
export function isLoopbackBindHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

/** Decide whether the key-signing statements route should be enabled for this process. */
export function statementsEnabledForHost(env: Record<string, string | undefined>, host: string): boolean {
  if (env.SIGNAL_DISABLE_STATEMENTS === '1') return false;
  if (isLoopbackBindHost(host)) return true;
  return env.SIGNAL_ENABLE_STATEMENTS === '1';
}
