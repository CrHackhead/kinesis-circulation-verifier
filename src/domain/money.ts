/** Exact Kinesis amount helpers. One unit has seven decimal places (one stroop). */

export const AMOUNT_DECIMALS = 7;
export const STROOPS_PER_UNIT = 10n ** BigInt(AMOUNT_DECIMALS);
export const MAX_UINT32 = 4_294_967_295;

export class AmountFormatError extends Error {
  constructor(value: unknown) {
    super(`Expected a non-negative amount with at most seven decimals; received ${JSON.stringify(value)}.`);
    this.name = 'AmountFormatError';
  }
}

export class LedgerFormatError extends Error {
  constructor(value: unknown) {
    super(`Expected a ledger number between 1 and ${MAX_UINT32}; received ${JSON.stringify(value)}.`);
    this.name = 'LedgerFormatError';
  }
}

/** Parse a non-negative decimal string without ever passing through floating point. */
export function parseAmountToStroops(value: string): bigint {
  if (typeof value !== 'string') throw new AmountFormatError(value);
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) throw new AmountFormatError(value);
  const [whole = '0', fraction = ''] = trimmed.split('.');
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(AMOUNT_DECIMALS, '0'));
}

/** Serialize stroops as an exact fixed seven-decimal amount, suitable for JSON and CSV. */
export function stroopsToDecimal(stroops: bigint): string {
  if (stroops < 0n) throw new RangeError('Amounts cannot be negative.');
  const whole = stroops / STROOPS_PER_UNIT;
  const fraction = (stroops % STROOPS_PER_UNIT).toString().padStart(AMOUNT_DECIMALS, '0');
  return `${whole}.${fraction}`;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Human formatting with a fixed number of decimal places, rounded half-up at
 * the display boundary only. All accounting itself remains integer stroops.
 */
export function formatStroops(stroops: bigint, decimals = 4): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > AMOUNT_DECIMALS) {
    throw new RangeError(`decimals must be an integer from 0 to ${AMOUNT_DECIMALS}.`);
  }
  const negative = stroops < 0n;
  const absolute = negative ? -stroops : stroops;
  const drop = BigInt(AMOUNT_DECIMALS - decimals);
  const factor = 10n ** drop;
  let rounded = absolute / factor;
  if (drop > 0n && (absolute % factor) * 2n >= factor) rounded += 1n;

  let body: string;
  if (decimals === 0) {
    body = groupThousands(rounded.toString());
  } else {
    const fixed = rounded.toString().padStart(decimals + 1, '0');
    const whole = fixed.slice(0, -decimals);
    const fraction = fixed.slice(-decimals);
    body = `${groupThousands(whole)}.${fraction}`;
  }
  return negative ? `−${body}` : body;
}

/** Parse an API amount and format it for display. Throws on malformed data. */
export function formatAmount(value: string, decimals = 4): string {
  return formatStroops(parseAmountToStroops(value), decimals);
}

/** Parse a positive uint32 ledger reference, tolerating grouping commas and spaces. */
export function parseLedger(value: string | number): number {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new LedgerFormatError(value);
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim().replace(/[\s,_]/g, '');
  } else {
    throw new LedgerFormatError(value);
  }
  if (!/^\d+$/.test(text)) throw new LedgerFormatError(value);
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_UINT32) throw new LedgerFormatError(value);
  return parsed;
}

/**
 * Ledger numbers are plain identifiers, not quantities: report them as digits
 * with no thousands separators (for example `46115280`, never `46,115,280`).
 * Use `groupThousands`/`toLocaleString` only for counts.
 */
export function formatLedger(ledger: number): string {
  return String(ledger);
}

/** ISO-8601 UTC without milliseconds, for the audit tables. */
export function formatUtcTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

export function formatUtcDay(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toISOString().slice(0, 10);
}
