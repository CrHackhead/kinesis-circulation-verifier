/**
 * Synthetic demo account for Yield Receipts. Clearly labelled "demo" in the UI
 * and never mixed with live API data.
 *
 * It simulates 2026-01-01 … 2026-12-24 with a handful of trades and a monthly
 * "Yield" row on the 4th of the following month. The assumed monthly rates
 * (KAU 0.25%, KAG 0.30%) are invented for the demo — they are not Kinesis rates.
 * The generated rows use the same field names as the live statement parser.
 */
import type { Metal } from '../../src/domain/accounts';
import { daysInMonth, decimalToStroops, formatStroops, monthEnd, nextMonth } from './compute';

export const DEMO_FROM_DAY = '2026-01-01';
export const DEMO_TO_DAY = '2026-12-24';
export const DEMO_RATES_PCT: Record<Metal, string> = { KAU: '0.25', KAG: '0.30' };
export const DEMO_OPENING: Record<Metal, string> = { KAU: '120.0000000', KAG: '45.0000000' };

interface DemoAdjustment {
  date: string;
  amount: string;
  type: string;
}

const DEMO_ADJUSTMENTS: Record<Metal, DemoAdjustment[]> = {
  KAU: [
    { date: '2026-02-10', amount: '30.0000000', type: 'Trade' },
    { date: '2026-04-18', amount: '25.0000000', type: 'Trade' },
    { date: '2026-06-05', amount: '-15.0000000', type: 'Trade' },
    { date: '2026-09-12', amount: '20.0000000', type: 'Trade' },
  ],
  KAG: [
    { date: '2026-03-14', amount: '20.0000000', type: 'Trade' },
    { date: '2026-07-22', amount: '-10.0000000', type: 'Trade' },
    { date: '2026-11-06', amount: '15.0000000', type: 'Trade' },
  ],
};

interface DemoRow {
  DateTime: string;
  Transaction_Type: string;
  Currency_Code: Metal;
  Starting_Balance: string;
  Closing_Balance: string;
  Amount: string;
  Transaction_ID: string;
  Description: string;
}

export interface DemoStatements {
  fromDay: string;
  toDay: string;
  statements: Record<Metal, DemoRow[]>;
  holdings: Record<string, { available: string; allocatedOnExchange: string }>;
  ratesPct: Record<Metal, string>;
}

/** Add days to YYYY-MM-DD using UTC arithmetic (kept local to avoid a circular import of day helpers). */
function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function simulateMetal(metal: Metal): { rows: DemoRow[]; closing: bigint } {
  const adjustments = DEMO_ADJUSTMENTS[metal];
  const rateStroops = decimalToStroops(DEMO_RATES_PCT[metal], 'demo rate');
  const scheduledPayouts = new Map<string, bigint>();
  const rows: DemoRow[] = [];
  let balance = decimalToStroops(DEMO_OPENING[metal], 'demo opening');
  let sequence = 0;
  let month = DEMO_FROM_DAY.slice(0, 7);
  const endMonth = DEMO_TO_DAY.slice(0, 7);

  while (month <= endMonth) {
    const start = `${month}-01`;
    const end = monthEnd(month);
    let sumEndOfDay = 0n;
    let days = 0;
    for (let day = start; day <= end && day <= DEMO_TO_DAY; day = shiftDay(day, 1)) {
      // Payouts arrive first on their day (09:00 UTC), then trade activity (14:00 UTC).
      const payout = scheduledPayouts.get(day);
      if (payout !== undefined && payout > 0n) {
        const starting = balance;
        balance += payout;
        sequence += 1;
        rows.push({
          DateTime: `${day}T09:00:00.000Z`,
          Transaction_Type: 'Yield',
          Currency_Code: metal,
          Starting_Balance: formatStroops(starting),
          Closing_Balance: formatStroops(balance),
          Amount: formatStroops(payout),
          Transaction_ID: `demo-${metal}-${String(sequence).padStart(3, '0')}`,
          Description: 'Synthetic monthly holder yield (demo)',
        });
      }
      for (const adjustment of adjustments) {
        if (adjustment.date !== day) continue;
        const amount = decimalToStroops(adjustment.amount, 'demo adjustment');
        const starting = balance;
        balance += amount;
        sequence += 1;
        rows.push({
          DateTime: `${day}T14:00:00.000Z`,
          Transaction_Type: adjustment.type,
          Currency_Code: metal,
          Starting_Balance: formatStroops(starting),
          Closing_Balance: formatStroops(balance),
          Amount: formatStroops(amount < 0n ? -amount : amount),
          Transaction_ID: `demo-${metal}-${String(sequence).padStart(3, '0')}`,
          Description: amount < 0n ? 'Synthetic sale (demo)' : 'Synthetic purchase (demo)',
        });
      }
      sumEndOfDay += balance;
      days += 1;
    }
    if (days === daysInMonth(month) && end <= DEMO_TO_DAY) {
      const average = (sumEndOfDay * 2n + BigInt(days)) / (2n * BigInt(days));
      const payout = (average * rateStroops + 500_000_000n) / 1_000_000_000n; // round(average × rate% )
      const payoutDay = `${nextMonth(month)}-04`;
      if (payoutDay <= DEMO_TO_DAY) scheduledPayouts.set(payoutDay, (scheduledPayouts.get(payoutDay) ?? 0n) + payout);
    }
    month = nextMonth(month);
  }
  return { rows, closing: balance };
}

export function buildDemoStatements(): DemoStatements {
  const statements = {} as Record<Metal, DemoRow[]>;
  const holdings: DemoStatements['holdings'] = {};
  for (const metal of ['KAU', 'KAG'] as const) {
    const { rows, closing } = simulateMetal(metal);
    statements[metal] = rows;
    holdings[metal] = { available: formatStroops(closing), allocatedOnExchange: '0.0000000' };
  }
  return {
    fromDay: DEMO_FROM_DAY,
    toDay: DEMO_TO_DAY,
    statements,
    holdings,
    ratesPct: DEMO_RATES_PCT,
  };
}
