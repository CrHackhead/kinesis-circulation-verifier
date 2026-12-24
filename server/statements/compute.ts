/**
 * Pure computation for Yield Receipts.
 *
 * Inputs are raw Kinesis account-balance-statement payloads (activity rows with
 * Starting_Balance / Closing_Balance), a holdings map, and daily close prices
 * from Kinesis public market data. Nothing here uses floating point for money:
 * every balance, flow and valuation is a BigInt count of 10^-7 units.
 *
 * Important assumptions (also shown in the UI and docs):
 *  - The statement endpoint returns rows only for days with activity. Days
 *    between rows carry the previous closing balance; days from the requested
 *    start until the first row carry that row's Starting_Balance, because no
 *    earlier in-range activity exists.
 *  - Kinesis pays the previous month's holder yield in the following month, so
 *    a payout row dated in month M+1 is attributed to accrual month M.
 *  - Expected yield is not computed here: Kinesis's monthly yield is a share
 *    of a fee pool and varies. The UI multiplies the average daily balance by
 *    an optional, user-entered published rate for the accrual month.
 */
import { METALS, type Metal } from '../../src/domain/accounts';
import type {
  DailyValuePoint,
  EligibilityItem,
  HoldingsMap,
  MetalMonthlyReceipt,
  MetalStatementSummary,
  PayoutRow,
  StatementReport,
  TaxPack,
  TaxYearSummary,
  ValueSummary,
} from '../../src/statements/types';

const SCALE = 10_000_000n;

export interface NormalizedRow {
  index: number;
  timestamp: string;
  timestampMs: number;
  day: string;
  type: string;
  currency: string;
  startingStroops: bigint | null;
  closingStroops: bigint;
  deltaStroops: bigint;
  amountStroops: bigint | null;
  /** Statement Transaction_ID when the payload provides one; used in tax-year payout rows. */
  transactionId: string | null;
}

export interface PriceHistory {
  symbol: string;
  prices: Map<string, string>;
}

// ---------------------------------------------------------------------------
// Exact decimal helpers
// ---------------------------------------------------------------------------

/** Parse a JSON number or decimal string into 7-decimal BigInt stroops (rounds extra decimals half-up). */
export function decimalToStroops(value: unknown, label = 'value'): bigint {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not a finite number.`);
    return decimalToStroops(value.toFixed(7), label);
  }
  if (typeof value === 'string') {
    const clean = value.trim().replace(/,/g, '');
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(clean);
    if (match) {
      const negative = match[1] === '-';
      const whole = BigInt(match[2] ?? '0');
      const fraction = match[3] ?? '';
      let units = whole * SCALE + BigInt(fraction.slice(0, 7).padEnd(7, '0'));
      if (fraction.length > 7 && Number(fraction[7]) >= 5) units += 1n;
      return negative ? -units : units;
    }
  }
  throw new Error(`${label} is not a decimal number: ${JSON.stringify(value)}`);
}

/** Fixed seven-decimal string; signed values are allowed. */
export function formatStroops(stroops: bigint): string {
  const negative = stroops < 0n;
  const absolute = negative ? -stroops : stroops;
  const whole = absolute / SCALE;
  const fraction = (absolute % SCALE).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Percentage with `decimals` decimal places (half-up), or null when the denominator is zero. */
export function percentOf(numerator: bigint, denominator: bigint, decimals = 4): string | null {
  if (denominator <= 0n) return null;
  const factor = 10n ** BigInt(decimals);
  const scaled = (numerator * 100n * factor + denominator / 2n) / denominator;
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  return `${negative ? '-' : ''}${absolute / factor}.${(absolute % factor).toString().padStart(decimals, '0')}`;
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (2n * denominator);
}

// ---------------------------------------------------------------------------
// UTC day helpers (YYYY-MM-DD)
// ---------------------------------------------------------------------------

export function addDays(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function daysInMonth(month: string): number {
  const [year, monthIndex] = month.split('-').map(Number);
  if (!year || !monthIndex) throw new Error(`Invalid month ${month}.`);
  return new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
}

export function monthEnd(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
}

export function nextMonth(month: string): string {
  const [year, monthIndex] = month.split('-').map(Number);
  if (!year || !monthIndex) throw new Error(`Invalid month ${month}.`);
  return monthIndex === 12 ? `${year + 1}-01` : `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

export function previousMonth(month: string): string {
  const [year, monthIndex] = month.split('-').map(Number);
  if (!year || !monthIndex) throw new Error(`Invalid month ${month}.`);
  return monthIndex === 1 ? `${year - 1}-12` : `${year}-${String(monthIndex - 1).padStart(2, '0')}`;
}

export function isValidDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// ---------------------------------------------------------------------------
// Statement payload normalization
// ---------------------------------------------------------------------------

const DATE_FIELDS = ['DateTime', 'date', 'transactionDate', 'createdAt', 'created_at', 'timestamp', 'time'];
const TYPE_FIELDS = ['Transaction_Type', 'transactionType', 'type', 'Type'];
const CURRENCY_FIELDS = ['Currency_Code', 'currencyCode', 'currency', 'symbol', 'Currency'];
const START_FIELDS = ['Starting_Balance', 'startingBalance', 'Opening_Balance', 'openingBalance'];
const CLOSE_FIELDS = ['Closing_Balance', 'closingBalance', 'balance', 'runningBalance'];
const AMOUNT_FIELDS = ['Amount', 'amount'];
const TRANSACTION_ID_FIELDS = ['Transaction_ID', 'transactionId', 'transaction_id'];
const LIST_KEYS = ['data', 'statements', 'statement', 'entries', 'rows', 'items', 'results', 'transactions'];

function pick(record: Record<string, unknown>, fields: string[]): unknown {
  for (const field of fields) {
    const value = record[field];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

interface CollectedRow {
  row: Record<string, unknown>;
  inheritedCurrency?: string;
  order: number;
}

function collectRows(raw: unknown, inheritedCurrency: string | undefined, depth: number, counter: { n: number }): CollectedRow[] {
  if (depth > 5 || raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => collectRows(entry, inheritedCurrency, depth + 1, counter));
  }
  if (typeof raw !== 'object') return [];
  const record = raw as Record<string, unknown>;
  const hasDate = pick(record, DATE_FIELDS) !== undefined;
  const hasBalance = pick(record, CLOSE_FIELDS) !== undefined || pick(record, START_FIELDS) !== undefined;
  if (hasDate && hasBalance) return [{ row: record, inheritedCurrency, order: counter.n++ }];
  for (const key of LIST_KEYS) {
    if (record[key] !== undefined) {
      const found = collectRows(record[key], inheritedCurrency, depth + 1, counter);
      if (found.length > 0) return found;
    }
  }
  const entries = Object.entries(record);
  if (entries.length > 0 && entries.every(([, value]) => typeof value === 'object' && value !== null)) {
    // Symbol-keyed map: { KAU: [...], KAG: [...] } or nested containers.
    const found = entries.flatMap(([key, value]) => collectRows(value, key.toUpperCase(), depth + 1, counter));
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Normalize the loosely documented statement payload. Real live Kinesis rows
 * use the capitalized fields seen in community parsers (DateTime,
 * Transaction_Type, Currency_Code, Starting_Balance, Closing_Balance, Amount);
 * arrays, wrappers (`data`, `statements`, …) and symbol-keyed maps are accepted.
 */
export function normalizeStatementRows(raw: unknown, metal: Metal): NormalizedRow[] {
  const collected = collectRows(raw, undefined, 0, { n: 0 });
  const rows: NormalizedRow[] = [];
  for (const { row, inheritedCurrency, order } of collected) {
    const currencyRaw = pick(row, CURRENCY_FIELDS) ?? inheritedCurrency;
    const currency = currencyRaw === undefined ? metal : String(currencyRaw).trim().toUpperCase();
    if (currency !== metal) continue;
    const rawDate = pick(row, DATE_FIELDS);
    const date = rawDate === undefined ? new Date(NaN) : new Date(typeof rawDate === 'number' ? rawDate : String(rawDate));
    if (Number.isNaN(date.getTime())) continue;
    const rawClosing = pick(row, CLOSE_FIELDS);
    if (rawClosing === undefined) {
      throw new Error(`${metal}: a statement row for ${date.toISOString()} has no Closing_Balance/balance field; the API response shape may have changed.`);
    }
    const closingStroops = decimalToStroops(rawClosing, `${metal} Closing_Balance`);
    const rawStarting = pick(row, START_FIELDS);
    const startingStroops = rawStarting === undefined ? null : decimalToStroops(rawStarting, `${metal} Starting_Balance`);
    const rawAmount = pick(row, AMOUNT_FIELDS);
    let amountStroops: bigint | null = null;
    if (rawAmount !== undefined) {
      try {
        amountStroops = decimalToStroops(rawAmount, `${metal} Amount`);
      } catch {
        amountStroops = null;
      }
    }
    const rawType = pick(row, TYPE_FIELDS);
    const type = rawType === undefined ? 'Unknown' : String(rawType).trim();
    const rawTransactionId = pick(row, TRANSACTION_ID_FIELDS);
    const transactionId = rawTransactionId === undefined ? null : String(rawTransactionId).trim().slice(0, 160) || null;
    const deltaStroops =
      startingStroops !== null
        ? closingStroops - startingStroops
        : /yield/i.test(type) && amountStroops !== null
          ? amountStroops
          : 0n;
    rows.push({
      index: order,
      timestamp: date.toISOString(),
      timestampMs: date.getTime(),
      day: date.toISOString().slice(0, 10),
      type,
      currency,
      startingStroops,
      closingStroops,
      deltaStroops,
      amountStroops,
      transactionId,
    });
  }
  rows.sort((left, right) => left.timestampMs - right.timestampMs || left.index - right.index);
  return rows;
}

export function isYieldRow(row: Pick<NormalizedRow, 'type'>): boolean {
  return /yield/i.test(row.type);
}

export function normalizeHoldings(raw: unknown): HoldingsMap {
  const map: HoldingsMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
  for (const [currency, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const record = value as Record<string, unknown>;
    const rawAvailable = record.available ?? record.Available ?? record.balance;
    if (rawAvailable === undefined) continue;
    try {
      const available = decimalToStroops(rawAvailable, `${currency} available`);
      const allocated = decimalToStroops(record.allocatedOnExchange ?? record.allocated ?? record.onExchange ?? 0, `${currency} allocatedOnExchange`);
      map[currency.toUpperCase()] = { available: formatStroops(available), allocatedOnExchange: formatStroops(allocated) };
    } catch {
      // Ignore currencies whose fields aren't numeric; the report only needs KAU/KAG.
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Daily balances and monthly yield receipts
// ---------------------------------------------------------------------------

/**
 * Build end-of-day balances for every day from fromDay to toDay.
 * Returns null when there are no statement rows in the range (no balance can
 * be reconstructed from activity-only statements).
 */
export function buildDailyBalances(rows: NormalizedRow[], fromDay: string, toDay: string): Map<string, bigint> | null {
  const inRange = rows.filter((row) => row.day >= fromDay && row.day <= toDay);
  const first = inRange[0];
  if (!first) return null;
  if (first.startingStroops === null) {
    throw new Error(
      'The first statement row in the range has no Starting_Balance. Cannot reconstruct the opening balance; try a range that begins at a month boundary or includes earlier activity.',
    );
  }
  const closingByDay = new Map<string, bigint>();
  for (const row of inRange) closingByDay.set(row.day, row.closingStroops);
  const balances = new Map<string, bigint>();
  let current = first.startingStroops;
  let seenFirstRow = false;
  for (let day = fromDay; day <= toDay; day = addDays(day, 1)) {
    if (day === first.day) seenFirstRow = true;
    if (seenFirstRow) {
      const closing = closingByDay.get(day);
      if (closing !== undefined) current = closing;
    }
    balances.set(day, current);
  }
  return balances;
}

export function buildMonthlyReceipts(
  dailyBalances: Map<string, bigint>,
  yieldRows: NormalizedRow[],
  fromDay: string,
  toDay: string,
): MetalMonthlyReceipt[] {
  const receipts: MetalMonthlyReceipt[] = [];
  let month = fromDay.slice(0, 7);
  const lastMonth = toDay.slice(0, 7);
  while (month <= lastMonth) {
    const start = `${month}-01`;
    const end = monthEnd(month);
    // Only complete months wholly inside the requested range.
    if (start >= fromDay && end <= toDay) {
      let sum = 0n;
      let opening = 0n;
      let closing = 0n;
      const dayCount = daysInMonth(month);
      for (let day = start; day <= end; day = addDays(day, 1)) {
        const balance = dailyBalances.get(day);
        if (balance === undefined) throw new Error(`Missing daily balance for ${day}.`);
        if (day === start) opening = balance;
        closing = balance;
        sum += balance;
      }
      const average = roundHalfUp(sum, BigInt(dayCount));
      const payoutMonth = nextMonth(month);
      const payoutStart = `${payoutMonth}-01`;
      const payoutEnd = monthEnd(payoutMonth);
      const payoutWindowFullyCovered = payoutEnd <= toDay;
      const payouts = yieldRows.filter((row) => row.day >= payoutStart && row.day <= payoutEnd && row.day <= toDay);
      let paid = 0n;
      const paidDates: string[] = [];
      for (const row of payouts) {
        if (row.deltaStroops > 0n) {
          paid += row.deltaStroops;
          paidDates.push(row.day);
        }
      }
      const status: MetalMonthlyReceipt['status'] = paid > 0n ? 'paid' : payoutWindowFullyCovered ? 'no-payout-found' : 'awaiting-payout';
      const implied = paid > 0n && average > 0n ? percentOf(paid, average, 4) : null;
      const annualized = implied === null ? null : percentOf(paid * 12n, average, 4);
      receipts.push({
        month,
        days: dayCount,
        openingBalance: formatStroops(opening),
        closingBalance: formatStroops(closing),
        averageBalance: formatStroops(average),
        paid: formatStroops(paid),
        paidDates,
        status,
        impliedMonthlyPct: implied,
        annualizedPct: annualized,
      });
    }
    if (month === lastMonth) break;
    month = nextMonth(month);
  }
  return receipts;
}

/**
 * Tax-year pack: positive yield rows grouped by their payout date (UTC), not
 * by accrual month. `complete` is true only when the requested range covers the
 * whole UTC calendar year, so a partial statement range is never presented as a
 * complete tax year. This is a summary of the statement rows, not tax advice.
 */
export function buildTaxPack(
  yieldRowsByMetal: Record<Metal, NormalizedRow[]>,
  fromDay: string,
  toDay: string,
): TaxPack {
  const payouts: PayoutRow[] = [];
  for (const metal of METALS) {
    for (const row of yieldRowsByMetal[metal] ?? []) {
      if (!isYieldRow(row) || row.deltaStroops <= 0n) continue;
      if (row.day < fromDay || row.day > toDay) continue;
      payouts.push({
        date: row.day,
        metal,
        amount: formatStroops(row.deltaStroops),
        transactionId: row.transactionId,
        accrualMonth: previousMonth(row.day.slice(0, 7)),
      });
    }
  }
  payouts.sort((left, right) => (left.date === right.date ? (left.metal < right.metal ? -1 : 1) : left.date < right.date ? 1 : -1));

  const byYear = new Map<string, TaxYearSummary>();
  for (const payout of payouts) {
    const year = payout.date.slice(0, 4);
    let summary = byYear.get(year);
    if (!summary) {
      summary = {
        year,
        complete: fromDay <= `${year}-01-01` && toDay >= `${year}-12-31`,
        KAU: { paid: '0.0000000', payouts: 0 },
        KAG: { paid: '0.0000000', payouts: 0 },
      };
      byYear.set(year, summary);
    }
    const entry = summary[payout.metal];
    entry.paid = formatStroops(decimalToStroops(entry.paid) + decimalToStroops(payout.amount));
    entry.payouts += 1;
  }

  return {
    years: [...byYear.values()].sort((left, right) => (left.year < right.year ? 1 : -1)),
    payouts,
    note:
      'Grouped by payout date (UTC). A payout made in month M+1 is attributed to accrual month M in the monthly receipts; tax rules may recognise it in the payout year instead. The complete flag is true only when the selected range covers the whole UTC calendar year (1 January–31 December). This is informational, not tax advice.',
  };
}

// ---------------------------------------------------------------------------
// Valuation
// ---------------------------------------------------------------------------

function carryForwardPrices(priceMap: Map<string, string> | undefined, fromDay: string, toDay: string): Map<string, bigint> | null {
  if (!priceMap || priceMap.size === 0) return null;
  const sorted = [...priceMap.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  let index = 0;
  let last: bigint | null = null;
  const result = new Map<string, bigint>();
  for (let day = fromDay; day <= toDay; day = addDays(day, 1)) {
    while (index < sorted.length && sorted[index]![0] <= day) {
      try {
        last = decimalToStroops(sorted[index]![1], 'close price');
      } catch {
        // Ignore an unusable candle and keep carrying the previous close.
      }
      index += 1;
    }
    if (last !== null) result.set(day, last);
  }
  return result.size > 0 ? result : null;
}

function valueOf(balance: bigint, price: bigint): bigint {
  return roundHalfUp(balance * price, SCALE);
}

export interface BuildReportInput {
  source: 'kinesis-api' | 'demo';
  generatedAt: string;
  fromDay: string;
  toDay: string;
  rawStatements: Record<Metal, unknown>;
  holdingsRaw: unknown;
  prices: Record<Metal, PriceHistory | null>;
}

const ELIGIBILITY_ITEMS: EligibilityItem[] = [
  {
    id: 'kyc',
    label: 'Fully ID-verified (KYC tier 3) Kinesis account',
    detail: 'Holder’s Yield is paid only to fully ID-verified account holders. This report cannot see your KYC tier.',
  },
  {
    id: 'blacklist',
    label: 'Account not blacklisted or restricted',
    detail: 'Kinesis’s terms exclude blacklisted accounts. This report cannot see your account status.',
  },
  {
    id: 'wallets',
    label: 'Metal held in the Kinesis account or an integrated/linked external wallet',
    detail: 'Unlinked wallets are not eligible. Link external wallets in Kinesis before the daily snapshot; this report cannot confirm linkage.',
  },
  {
    id: 'snapshot',
    label: 'Positive eligible balance at 23:59 UTC each day',
    detail: 'Yield is calculated on daily closing balances and aggregated into the following month’s payment. Our daily balances approximate those snapshots from statement rows.',
  },
];

export function buildReport(input: BuildReportInput): StatementReport {
  const { fromDay, toDay } = input;
  const notices: string[] = [];
  const holdings = normalizeHoldings(input.holdingsRaw);
  const metals = {} as Record<Metal, MetalStatementSummary>;
  const dailyBalances: Record<Metal, Map<string, bigint> | null> = { KAU: null, KAG: null };
  const yieldRowsByMetal: Record<Metal, NormalizedRow[]> = { KAU: [], KAG: [] };
  const observations: string[] = [];

  for (const metal of METALS) {
    let rows: NormalizedRow[];
    try {
      rows = normalizeStatementRows(input.rawStatements[metal], metal);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${metal} statement could not be read: ${message}`);
    }
    const yieldRows = rows.filter(isYieldRow);
    yieldRowsByMetal[metal] = yieldRows;
    let daily: Map<string, bigint> | null = null;
    let receipts: MetalMonthlyReceipt[] = [];
    if (rows.length === 0) {
      notices.push(`${metal}: no statement rows were returned in this range. The balance-statement endpoint only lists activity, so ${metal} balance history cannot be reconstructed here.`);
    } else {
      try {
        daily = buildDailyBalances(rows, fromDay, toDay);
      } catch (error) {
        notices.push(`${metal}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (daily) receipts = buildMonthlyReceipts(daily, yieldRows, fromDay, toDay);
    }
    dailyBalances[metal] = daily;
    const first = rows[0];
    const last = rows[rows.length - 1];
    metals[metal] = {
      metal,
      rows: rows.length,
      yieldRows: yieldRows.length,
      firstRowDate: first?.day ?? null,
      lastRowDate: last?.day ?? null,
      openingBalance: daily ? formatStroops(daily.get(fromDay) ?? 0n) : null,
      closingBalance: daily ? formatStroops(daily.get(toDay) ?? 0n) : null,
      transactionTypes: [...new Set(rows.map((row) => row.type))].sort(),
      months: receipts,
      dailyBalancesIncomplete: daily === null,
    };

    const paidMonths = receipts.filter((receipt) => receipt.status === 'paid').map((receipt) => receipt.month);
    const missingMonths = receipts.filter((receipt) => receipt.status === 'no-payout-found' && BigInt(receipt.averageBalance.replace('.', '')) > 0n).map((receipt) => receipt.month);
    const waitingMonths = receipts.filter((receipt) => receipt.status === 'awaiting-payout').map((receipt) => receipt.month);
    if (yieldRows.length > 0) {
      observations.push(`${metal}: detected ${yieldRows.length} yield payout row${yieldRows.length === 1 ? '' : 's'} (Transaction_Type containing “yield”).`);
    } else if (rows.length > 0) {
      observations.push(`${metal}: no Transaction_Type containing “yield” appeared in the rows. If your statement labels payouts differently, this report will not recognise them.`);
    }
    if (paidMonths.length > 0) observations.push(`${metal}: payouts linked to accrual month${paidMonths.length === 1 ? '' : 's'} ${paidMonths.join(', ')}.`);
    if (missingMonths.length > 0) {
      observations.push(`${metal}: a positive average balance is recorded for ${missingMonths.join(', ')} but no payout row appeared in the following month. This is not proof of ineligibility or non-payment — check KYC, blacklist status and linked-wallet status with Kinesis support, and confirm how your statement labels yield.`);
    }
    if (waitingMonths.length > 0) observations.push(`${metal}: the payout window for ${waitingMonths.join(', ')} is not complete in this statement range yet.`);
    const holding = holdings[metal];
    if (holding && last && BigInt(holding.available.replace('.', '')) + BigInt(holding.allocatedOnExchange.replace('.', '')) > 0n && rows.length === 0) {
      observations.push(`${metal}: the live holdings API reports a balance, but no ${metal} statement rows were returned for this range — the statement is activity-only, so this is expected if there were no transactions.`);
    }
  }

  // Prices and daily valuation.
  const carriedPrices: Record<Metal, Map<string, bigint> | null> = {
    KAU: carryForwardPrices(input.prices.KAU?.prices, fromDay, toDay),
    KAG: carryForwardPrices(input.prices.KAG?.prices, fromDay, toDay),
  };
  for (const metal of METALS) {
    if (!carriedPrices[metal]) notices.push(`${metal}: daily price history was unavailable, so ${metal} has no USD value.`);
  }
  const priceSymbols: Record<Metal, string> = {
    KAU: input.prices.KAU?.symbol ?? 'KAU_C1USD',
    KAG: input.prices.KAG?.symbol ?? 'KAG_C1USD',
  };

  const daily: DailyValuePoint[] = [];
  for (let day = fromDay; day <= toDay; day = addDays(day, 1)) {
    const balances: Record<Metal, bigint | null> = { KAU: dailyBalances.KAU?.get(day) ?? null, KAG: dailyBalances.KAG?.get(day) ?? null };
    const dayPrices: Record<Metal, bigint | null> = { KAU: carriedPrices.KAU?.get(day) ?? null, KAG: carriedPrices.KAG?.get(day) ?? null };
    let total = 0n;
    let hasComponent = false;
    for (const metal of METALS) {
      const balance = balances[metal];
      const price = dayPrices[metal];
      if (balance !== null && price !== null) {
        total += valueOf(balance, price);
        hasComponent = true;
      }
    }
    daily.push({
      date: day,
      balances: { KAU: balances.KAU === null ? null : formatStroops(balances.KAU), KAG: balances.KAG === null ? null : formatStroops(balances.KAG) },
      prices: { KAU: dayPrices.KAU === null ? null : formatStroops(dayPrices.KAU), KAG: dayPrices.KAG === null ? null : formatStroops(dayPrices.KAG) },
      totalValue: hasComponent ? formatStroops(total) : null,
      partial: balances.KAU === null || balances.KAG === null,
    });
  }

  const valued = daily.filter((point): point is DailyValuePoint & { totalValue: string } => point.totalValue !== null);
  let value: ValueSummary = {
    startDate: null,
    startValue: null,
    latestDate: null,
    latestValue: null,
    change: null,
    changePct: null,
    high: null,
    low: null,
    priceSymbols,
    priceSource: 'Kinesis public market data (fastapi.kinesis.money/api/market-data/ohlc), daily close',
    note: 'Balances × daily close of the USD-denominated Kinesis pairs. C1USD is treated as USD for readability. Values are for information only; they are not a tax statement or investment advice.',
  };
  const start = valued[0];
  const latest = valued[valued.length - 1];
  if (start && latest) {
    let high = latest;
    let low = latest;
    let startStroops = decimalToStroops(start.totalValue, 'start value');
    const latestStroops = decimalToStroops(latest.totalValue, 'latest value');
    for (const point of valued) {
      const amount = decimalToStroops(point.totalValue, 'value');
      if (amount > decimalToStroops(high.totalValue, 'high')) high = point;
      if (amount < decimalToStroops(low.totalValue, 'low')) low = point;
    }
    const change = latestStroops - startStroops;
    value = {
      ...value,
      startDate: start.date,
      startValue: start.totalValue,
      latestDate: latest.date,
      latestValue: latest.totalValue,
      change: formatStroops(change),
      changePct: startStroops > 0n ? percentOf(change, startStroops, 2) : null,
      high: { date: high.date, value: high.totalValue },
      low: { date: low.date, value: low.totalValue },
    };
  }

  notices.push('Yield payouts are attributed to the previous calendar month (Kinesis pays the prior month’s holder yield in the following month). Payout dates are listed on each receipt.');
  notices.push('This report cannot confirm KYC tier, blacklist status or wallet linkage in Kinesis. Those eligibility checks are self-assessment items.');
  const taxPack = buildTaxPack(yieldRowsByMetal, fromDay, toDay);

  return {
    source: input.source,
    generatedAt: input.generatedAt,
    range: {
      fromDate: `${fromDay}T00:00:00.000Z`,
      toDate: `${toDay}T23:59:59.999Z`,
      fromDay,
      toDay,
    },
    holdings,
    holdingsAsOf: input.generatedAt,
    metals,
    daily,
    value,
    taxPack,
    eligibility: { automatic: false, items: ELIGIBILITY_ITEMS, observations },
    notices,
  };
}
