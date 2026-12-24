import type { Metal } from '../domain/accounts';

export interface StatementRequest {
  demo?: boolean;
  publicKey?: string;
  privateKey?: string;
  /** YYYY-MM-DD (UTC). Defaults are chosen by the server. */
  fromDate?: string;
  toDate?: string;
}

export interface HoldingsEntry {
  available: string;
  allocatedOnExchange: string;
}

export type HoldingsMap = Record<string, HoldingsEntry>;

export type PayoutStatus = 'paid' | 'no-payout-found' | 'awaiting-payout';

export interface MetalMonthlyReceipt {
  /** Accrual month, YYYY-MM. Kinesis pays the previous month's holder yield in the following month. */
  month: string;
  days: number;
  openingBalance: string;
  closingBalance: string;
  averageBalance: string;
  /** Yield rows dated in the following calendar month (the payout month). */
  paid: string;
  paidDates: string[];
  status: PayoutStatus;
  /** paid ÷ average balance × 100, four decimals, or null when no payout was found. */
  impliedMonthlyPct: string | null;
  /** impliedMonthlyPct × 12 (simple annualisation, not a compound APY). */
  annualizedPct: string | null;
}

export interface MetalStatementSummary {
  metal: Metal;
  rows: number;
  yieldRows: number;
  firstRowDate: string | null;
  lastRowDate: string | null;
  openingBalance: string | null;
  closingBalance: string | null;
  transactionTypes: string[];
  months: MetalMonthlyReceipt[];
  /** True when no balance series could be built for this metal in the range. */
  dailyBalancesIncomplete: boolean;
}

export interface DailyValuePoint {
  date: string;
  balances: Record<Metal, string | null>;
  /** Daily close of the USD-denominated Kinesis pair (KAU_C1USD / KAG_C1USD). */
  prices: Record<Metal, string | null>;
  totalValue: string | null;
  /** True when at least one metal has no balance for this day. */
  partial: boolean;
}

export interface ValueSummary {
  startDate: string | null;
  startValue: string | null;
  latestDate: string | null;
  latestValue: string | null;
  change: string | null;
  changePct: string | null;
  high: { date: string; value: string } | null;
  low: { date: string; value: string } | null;
  priceSymbols: Record<Metal, string>;
  priceSource: string;
  note: string;
}

export interface EligibilityItem {
  id: 'kyc' | 'blacklist' | 'wallets' | 'snapshot';
  label: string;
  detail: string;
}

export interface PayoutRow {
  /** UTC date of the positive yield row (the payout date). */
  date: string;
  metal: Metal;
  amount: string;
  /** Statement Transaction_ID when present (for example demo-KAU-001); otherwise null. */
  transactionId: string | null;
  /** Accrual month this payout is attributed to in the monthly receipts (the month before the payout month). */
  accrualMonth: string;
}

export interface TaxYearMetalSummary {
  paid: string;
  payouts: number;
}

export interface TaxYearSummary {
  /** Payout year (UTC), YYYY. */
  year: string;
  /** True only when the report range covers the whole calendar year in UTC. */
  complete: boolean;
  KAU: TaxYearMetalSummary;
  KAG: TaxYearMetalSummary;
}

export interface TaxPack {
  years: TaxYearSummary[];
  payouts: PayoutRow[];
  note: string;
}

export interface StatementReport {
  source: 'kinesis-api' | 'demo';
  generatedAt: string;
  range: { fromDate: string; toDate: string; fromDay: string; toDay: string };
  holdings: HoldingsMap;
  holdingsAsOf: string;
  metals: Record<Metal, MetalStatementSummary>;
  daily: DailyValuePoint[];
  value: ValueSummary;
  /** Tax-year pack grouped by payout date (UTC), not by accrual month. */
  taxPack: TaxPack;
  eligibility: {
    automatic: false;
    items: EligibilityItem[];
    observations: string[];
  };
  notices: string[];
}
