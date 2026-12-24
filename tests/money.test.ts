import { describe, expect, it } from 'vitest';
import {
  AMOUNT_DECIMALS,
  AmountFormatError,
  LedgerFormatError,
  STROOPS_PER_UNIT,
  formatAmount,
  formatLedger,
  formatStroops,
  formatUtcTimestamp,
  parseAmountToStroops,
  parseLedger,
  stroopsToDecimal,
} from '../src/domain/money';

describe('exact Kinesis amounts', () => {
  it('parses a seven-decimal amount without floating point', () => {
    expect(parseAmountToStroops('134016199.8726000')).toBe(1340161998726000n);
    expect(parseAmountToStroops('0.0000001')).toBe(1n);
    expect(parseAmountToStroops('3.0338')).toBe(30338000n);
    expect(STROOPS_PER_UNIT).toBe(10n ** BigInt(AMOUNT_DECIMALS));
  });

  it('rejects negative, over-precise and malformed amounts', () => {
    for (const bad of ['-1', '1.12345678', 'abc', '', 'NaN', '1e3', ' 1.2 x ']) {
      expect(() => parseAmountToStroops(bad)).toThrow(AmountFormatError);
    }
  });

  it('formats with four decimals by default, matching the Explorer, and seven on request', () => {
    const audit = parseAmountToStroops('2738630.0924000');
    expect(formatStroops(audit, 4)).toBe('2,738,630.0924');
    expect(formatStroops(audit, 7)).toBe('2,738,630.0924000');
    expect(formatAmount('134016199.8726000', 4)).toBe('134,016,199.8726');
  });

  it('rounds half-up only at the display boundary', () => {
    expect(formatStroops(parseAmountToStroops('0.12345'), 4)).toBe('0.1235');
    expect(formatStroops(parseAmountToStroops('0.12344'), 4)).toBe('0.1234');
    expect(formatStroops(parseAmountToStroops('0.99995'), 4)).toBe('1.0000');
    expect(formatStroops(parseAmountToStroops('0.00004'), 4)).toBe('0.0000');
  });

  it('serializes exact seven-decimal amounts for JSON and CSV', () => {
    expect(stroopsToDecimal(27386300924000n)).toBe('2738630.0924000');
    expect(stroopsToDecimal(0n)).toBe('0.0000000');
  });
});

describe('ledgers and timestamps', () => {
  it('accepts uint32 ledger references, including grouped input', () => {
    expect(parseLedger('46115280')).toBe(46115280);
    expect(parseLedger(' 46,115,280 ')).toBe(46115280);
    expect(parseLedger(46390619)).toBe(46390619);
  });

  it('rejects zero, overflows, fractions and junk', () => {
    for (const bad of ['0', '-1', '1.5', '4294967296', 0, 1.5, '46,115,28x']) {
      expect(() => parseLedger(bad)).toThrow(LedgerFormatError);
    }
  });

  it('formats ledger and UTC display consistently', () => {
    expect(formatLedger(46115280)).toBe('46115280');
    expect(formatLedger(46138190)).toBe('46138190');
    expect(formatLedger(46115280)).not.toContain(',');
    expect(formatUtcTimestamp('2026-10-23T02:57:41Z')).toBe('2026-10-23 02:57:41 UTC');
    expect(formatUtcTimestamp('not-a-date')).toBe('not-a-date');
  });
});
