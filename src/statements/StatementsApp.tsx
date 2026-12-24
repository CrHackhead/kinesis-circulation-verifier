import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Metal } from '../domain/accounts';
import type {
  DailyValuePoint,
  MetalMonthlyReceipt,
  PayoutRow,
  StatementReport,
  TaxYearSummary,
} from './types';
import { ToolShell } from '../tools/ToolShell';

const METALS: Metal[] = ['KAU', 'KAG'];
const DEMO_RATES: Record<Metal, string> = { KAU: '0.25', KAG: '0.30' };
const KMS_KEYS_URL = 'https://kms.kinesis.money/settings/api-keys';

function todayDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultFromDay(): string {
  const today = new Date();
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  date.setUTCMonth(date.getUTCMonth() - 12);
  return date.toISOString().slice(0, 10);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fmtAmount(value: string | number | null | undefined, decimals = 4): string {
  if (value === null || value === undefined) return '—';
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  return number.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtUsd(value: string | number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined) return '—';
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  return number.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function signed(value: number, decimals = 4): string {
  const normalized = Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value;
  const absolute = Math.abs(normalized).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${normalized < 0 ? '−' : normalized > 0 ? '+' : ''}${absolute}`;
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function downloadCsv(filename: string, rows: string[][]): void {
  const text = `${rows.map((row) => row.map((cell) => csvCell(cell)).join(',')).join('\r\n')}\r\n`;
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

type RateMap = Record<string, Partial<Record<Metal, string>>>;

function rateValue(rates: RateMap, month: string, metal: Metal): string {
  return rates[month]?.[metal] ?? '';
}

function expectedFor(receipt: MetalMonthlyReceipt, metal: Metal, rates: RateMap): { expected: number; difference: number } | null {
  const raw = rateValue(rates, receipt.month, metal).trim();
  if (raw.length === 0) return null;
  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return null;
  const average = Number(receipt.averageBalance);
  const paid = Number(receipt.paid);
  if (!Number.isFinite(average) || !Number.isFinite(paid)) return null;
  const expected = (average * rate) / 100;
  return { expected, difference: paid - expected };
}

function monthEndRows(report: StatementReport): Array<{ month: string; point: DailyValuePoint }> {
  const rows: Array<{ month: string; point: DailyValuePoint }> = [];
  const valued = report.daily.filter((point): point is DailyValuePoint & { totalValue: string } => point.totalValue !== null);
  for (let index = 0; index < valued.length; index++) {
    const point = valued[index]!;
    const next = valued[index + 1];
    if (!next || next.date.slice(0, 7) !== point.date.slice(0, 7)) rows.push({ month: point.date.slice(0, 7), point });
  }
  return rows;
}

function ValueChart({ report }: { report: StatementReport }) {
  const points = report.daily.filter((point): point is DailyValuePoint & { totalValue: string } => point.totalValue !== null);
  if (points.length < 2) {
    return <p className="trust-note">Not enough valued days to draw a value chart for this range.</p>;
  }
  const values = points.map((point) => Number(point.totalValue));
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const span = maximum - minimum || 1;
  const width = 760;
  const height = 200;
  const padX = 6;
  const padY = 14;
  const coordinates = points.map((point, index) => {
    const x = padX + (index / (points.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (Number(point.totalValue) - minimum) / span) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = coordinates.join(' ');
  const area = `${padX},${height - padY} ${line} ${width - padX},${height - padY}`;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return (
    <figure className="value-chart">
      <div className="value-chart-scale" aria-hidden="true">
        <span>{fmtUsd(maximum)}</span>
        <span>{fmtUsd(minimum)}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Holdings value in USD from ${first.date} (${fmtUsd(first.totalValue)}) to ${last.date} (${fmtUsd(last.totalValue)})`}
      >
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="value-chart-axis" />
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} className="value-chart-grid" />
        <polygon points={area} className="value-chart-area" />
        <polyline points={line} className="value-chart-line" />
      </svg>
      <figcaption className="value-chart-caption">
        <span>{first.date}</span>
        <span>{last.date}</span>
      </figcaption>
    </figure>
  );
}

function ReceiptTable({
  metal,
  report,
  rates,
  onRate,
}: {
  metal: Metal;
  report: StatementReport;
  rates: RateMap;
  onRate: (metal: Metal, month: string, value: string) => void;
}) {
  const summary = report.metals[metal];
  if (summary.months.length === 0) {
    return <p className="trust-note">{metal}: no complete accrual month is fully inside the selected range, or no balance history could be reconstructed.</p>;
  }
  const showExpected = summary.yieldRows > 0;
  const missingMonths = summary.months.filter((receipt) => receipt.status === 'no-payout-found').length;
  return (
    <>
      {missingMonths > 0 ? (
        <p className="trust-notice is-info" role="note">
          <strong>
            {showExpected
              ? `${missingMonths} month${missingMonths === 1 ? '' : 's'} for ${metal} show a balance but no yield row in the following payout month.`
              : `No yield payout rows were found for ${metal} in this statement range.`}
          </strong>{' '}
          {showExpected
            ? 'This is a record of the statements, not proof of a missed payment. '
            : `${missingMonths} complete accrual month${missingMonths === 1 ? '' : 's'} show a positive average balance without a yield row. This can reflect account eligibility, how the statement labels payouts, or timing — it is not proof of a missed payment. `}
          See the eligibility self-check below.
        </p>
      ) : null}
      <div className="trust-scroll">
      <table className="trust-table receipts-table">
        <thead>
          <tr>
            <th scope="col">Accrual month</th>
            <th scope="col" className="num">Avg daily balance</th>
            <th scope="col" className="num">Closing balance</th>
            <th scope="col" className="num">Yield paid</th>
            <th scope="col">Paid dates</th>
            <th scope="col" className="num">Implied monthly</th>
            <th scope="col" className="num">Annualized</th>
            {showExpected ? (
              <>
                <th scope="col" className="num">
                  Published rate % <span className="th-note">(optional)</span>
                </th>
                <th scope="col" className="num">Expected at rate</th>
                <th scope="col" className="num">Difference</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {summary.months.map((receipt) => {
            const computed = expectedFor(receipt, metal, rates);
            const awaiting = receipt.status === 'awaiting-payout';
            return (
              <tr key={receipt.month}>
                <td>
                  <span className="receipt-month">{receipt.month}</span>
                  {receipt.status === 'paid' ? (
                    <span className="receipt-status is-paid">Paid</span>
                  ) : receipt.status === 'awaiting-payout' ? (
                    <span className="receipt-status is-awaiting-payout">Payout window open</span>
                  ) : null}
                </td>
                <td className="num mono">{fmtAmount(receipt.averageBalance)}</td>
                <td className="num mono">{fmtAmount(receipt.closingBalance)}</td>
                <td className="num mono">{fmtAmount(receipt.paid)} {metal}</td>
                <td className="receipt-dates">{receipt.paidDates.length > 0 ? receipt.paidDates.join(', ') : '—'}</td>
                <td className="num mono">{receipt.impliedMonthlyPct === null ? '—' : `${receipt.impliedMonthlyPct}%`}</td>
                <td className="num mono">{receipt.annualizedPct === null ? '—' : `${receipt.annualizedPct}%`}</td>
                {showExpected ? (
                  <>
                    <td className="num">
                      <label className="sr-only" htmlFor={`rate-${metal}-${receipt.month}`}>
                        Published {metal} holder-yield rate for {receipt.month}, percent per month
                      </label>
                      <input
                        id={`rate-${metal}-${receipt.month}`}
                        className="input is-small rate-input"
                        type="text"
                        inputMode="decimal"
                        placeholder="e.g. 0.25"
                        value={rateValue(rates, receipt.month, metal)}
                        onChange={(event) => onRate(metal, receipt.month, event.target.value)}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </td>
                    <td className="num mono">{computed === null ? '—' : `${fmtAmount(String(computed.expected), 6)} ${metal}`}</td>
                    <td className={`num mono ${computed !== null && computed.difference < -0.0000001 ? 'is-short' : ''}`}>
                      {computed === null || awaiting ? '—' : `${signed(computed.difference, 6)} ${metal}`}
                    </td>
                  </>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </>
  );
}

function payoutsForYear(report: StatementReport, year: string | null): PayoutRow[] {
  if (!year) return [];
  return report.taxPack.payouts.filter((payout) => payout.date.startsWith(`${year}-`));
}

function TaxPackSection({
  report,
  selectedYear,
  onSelect,
  onPrint,
  onDownload,
}: {
  report: StatementReport;
  selectedYear: TaxYearSummary | null;
  onSelect: (year: string) => void;
  onPrint: () => void;
  onDownload: () => void;
}) {
  const payouts = payoutsForYear(report, selectedYear?.year ?? null);
  return (
    <section className="box trust-panel" aria-labelledby="tax-pack-title">
      <div className="trust-section-head">
        <div>
          <p className="panel-eyebrow">Tax-year pack · payouts by date</p>
          <h2 id="tax-pack-title" className="panel-title">
            Yield receipts by payout year
          </h2>
        </div>
        <div className="trust-actions">
          <button type="button" className="button is-small is-white trust-button-secondary" onClick={onPrint} disabled={!selectedYear}>
            Print / Save as PDF
          </button>
          <button type="button" className="button is-small is-white trust-button-secondary" onClick={onDownload} disabled={!selectedYear}>
            Tax-year CSV
          </button>
        </div>
      </div>
      <p className="trust-lede">
        The monthly receipts below attribute each payout to its accrual month. This pack groups the same positive yield rows by their actual
        <strong> payout date (UTC)</strong>, which is the view many people need for a calendar-year tax record. It uses statement rows only — it
        does not compute cost basis, capital gains or trading income.
      </p>
      {report.taxPack.years.length === 0 ? (
        <p className="trust-note">No positive yield payout rows were found in the selected statement range, so there is no tax-year pack to show.</p>
      ) : (
        <>
          {report.taxPack.years.length > 1 ? (
            <div className="tax-year-tabs" role="group" aria-label="Choose payout year">
              {report.taxPack.years.map((year) => (
                <button
                  key={year.year}
                  type="button"
                  className={`tax-year-tab ${selectedYear?.year === year.year ? 'is-active' : ''}`}
                  aria-pressed={selectedYear?.year === year.year}
                  onClick={() => onSelect(year.year)}
                >
                  {year.year} {year.complete ? '' : '(partial)'}
                </button>
              ))}
            </div>
          ) : null}
          {selectedYear && !selectedYear.complete ? (
            <p className="trust-notice is-warning" role="status">
              <strong>Partial year.</strong> The selected range ({report.range.fromDay} → {report.range.toDay}) does not cover 1 January – 31 December {selectedYear.year},
              so these totals cover only the dates present in the statements. Select a full calendar year under “Start date / End date” to get a complete-year record.
            </p>
          ) : null}
          <div className="trust-scroll">
            <table className="trust-table tax-summary-table">
              <thead>
                <tr>
                  <th scope="col">Payout year (UTC)</th>
                  <th scope="col" className="num">KAU yield paid</th>
                  <th scope="col" className="num">KAG yield paid</th>
                  <th scope="col" className="num">Payouts</th>
                  <th scope="col">Year coverage</th>
                </tr>
              </thead>
              <tbody>
                {report.taxPack.years.map((year) => (
                  <tr key={year.year} className={selectedYear?.year === year.year ? 'is-selected' : ''}>
                    <td>
                      <span className="receipt-month">{year.year}</span>
                    </td>
                    <td className="num mono">{fmtAmount(year.KAU.paid)} KAU</td>
                    <td className="num mono">{fmtAmount(year.KAG.paid)} KAG</td>
                    <td className="num mono">{year.KAU.payouts + year.KAG.payouts}</td>
                    <td>
                      <span className={`trust-badge ${year.complete ? 'is-ok' : 'is-warning'}`}>{year.complete ? 'Full calendar year' : 'Partial — range does not cover Jan 1–Dec 31'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selectedYear ? (
            <>
              <h3 className="tax-payout-heading">Payout rows in {selectedYear.year}</h3>
              <div className="trust-scroll">
                <table className="trust-table tax-payout-table">
                  <thead>
                    <tr>
                      <th scope="col">Payout date (UTC)</th>
                      <th scope="col">Metal</th>
                      <th scope="col" className="num">Amount</th>
                      <th scope="col">Accrual month</th>
                      <th scope="col">Statement transaction ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payouts.length === 0 ? (
                      <tr>
                        <td colSpan={5}>No payout rows in this year.</td>
                      </tr>
                    ) : (
                      payouts.map((payout) => (
                        <tr key={`${payout.metal}-${payout.date}-${payout.transactionId ?? 'row'}`}>
                          <td className="mono">{payout.date}</td>
                          <td>
                            <span className={`role-pill ${payout.metal === 'KAU' ? 'is-gold' : 'is-silver'}`}>{payout.metal}</span>
                          </td>
                          <td className="num mono">{fmtAmount(payout.amount)} {payout.metal}</td>
                          <td className="mono">{payout.accrualMonth}</td>
                          <td className="mono">{payout.transactionId ?? '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
      <p className="trust-note">
        {report.taxPack.note} A “full calendar year” badge means only that the statement range covers that year; it does not certify that the statements
        are complete for your account. The optional expected-rate inputs stay manual: no official machine-readable monthly Kinesis yield-rate feed was found
        for this prototype, so rates are never auto-filled from guesses. “Print / Save as PDF” opens your browser&apos;s print dialog and lays out a receipt
        for the selected year.
      </p>
    </section>
  );
}

function PrintReceipt({ report, year }: { report: StatementReport; year: TaxYearSummary | null }) {
  if (!year) return null;
  const payouts = payoutsForYear(report, year.year);
  return (
    <section className="print-receipt" aria-labelledby="print-receipt-title">
      <p className="print-kicker">Kinesis Community Tools · independent prototype · not affiliated with or endorsed by Kinesis</p>
      <h1 id="print-receipt-title">Yield Receipt — tax-year summary</h1>
      <p className="print-meta">
        Payout year <strong>{year.year}</strong> · {year.complete ? 'full UTC calendar year covered by the selected statement range' : 'PARTIAL year — the statement range does not cover 1 Jan–31 Dec'} · generated {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC
      </p>
      {report.source === 'demo' ? <p className="print-demo">SYNTHETIC DEMO DATA — not an actual account and not actual Kinesis rates.</p> : null}
      <table>
        <tbody>
          <tr><th>Source</th><td>{report.source === 'demo' ? 'Synthetic demo statements (invented account; rates invented)' : 'Kinesis account-balance statements via read-only API keys; computed locally by this tool'}</td></tr>
          <tr><th>Statement range (UTC)</th><td>{report.range.fromDay} → {report.range.toDay}</td></tr>
          <tr><th>Report generated</th><td>{report.generatedAt}</td></tr>
        </tbody>
      </table>
      <h2>Yield paid during {year.year} (by payout date)</h2>
      <table>
        <thead>
          <tr><th>Metal</th><th>Yield paid</th><th>Number of payouts</th></tr>
        </thead>
        <tbody>
          <tr><td>KAU</td><td>{fmtAmount(year.KAU.paid, 7)} KAU</td><td>{year.KAU.payouts}</td></tr>
          <tr><td>KAG</td><td>{fmtAmount(year.KAG.paid, 7)} KAG</td><td>{year.KAG.payouts}</td></tr>
        </tbody>
      </table>
      <h2>Payout rows in {year.year}</h2>
      <table>
        <thead>
          <tr><th>Payout date (UTC)</th><th>Metal</th><th>Amount</th><th>Accrual month</th><th>Statement transaction ID</th></tr>
        </thead>
        <tbody>
          {payouts.map((payout) => (
            <tr key={`print-${payout.metal}-${payout.date}-${payout.transactionId ?? 'row'}`}>
              <td>{payout.date}</td><td>{payout.metal}</td><td>{fmtAmount(payout.amount, 7)}</td><td>{payout.accrualMonth}</td><td>{payout.transactionId ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{report.taxPack.note}</p>
      <p>
        This receipt summarises statement rows only. It is not tax, legal or investment advice; it does not compute cost basis, capital gains or trading
        income, and it cannot confirm KYC tier, linked-wallet status or blacklist status. The selected year is “complete” only if the chosen statement range
        covers the whole UTC calendar year. Expected-yield rates are not included: they were optionally entered in the interactive report and are not part of
        this statement-only receipt.
      </p>
      <p className="print-footer">Generated locally by Yield Receipts · keys and raw statement rows are not included in this receipt.</p>
    </section>
  );
}

export default function StatementsApp() {
  const [publicKey, setPublicKey] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [fromDate, setFromDate] = useState(defaultFromDay);
  const [toDate, setToDate] = useState(todayDay);
  const [report, setReport] = useState<StatementReport | null>(null);
  const [rates, setRates] = useState<RateMap>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [taxYear, setTaxYear] = useState<string | null>(null);

  function setRate(metal: Metal, month: string, value: string): void {
    setRates((previous) => ({ ...previous, [month]: { ...previous[month], [metal]: value } }));
  }

  async function requestReport(demo: boolean): Promise<void> {
    setError(null);
    if (!demo) {
      if (!publicKey.trim() || !privateKey.trim()) {
        setError('Enter both a read-only API public key and private key, or choose “View demo data”.');
        return;
      }
      if (fromDate > toDate) {
        setError('The start date must not be later than the end date.');
        return;
      }
    }
    setLoading(true);
    try {
      const body = demo
        ? { demo: true }
        : { publicKey: publicKey.trim(), privateKey: privateKey.trim(), fromDate, toDate };
      const response = await fetch('/api/v1/statements/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
      if (!response.ok) {
        const message = (parsed as { error?: { message?: string } } | null)?.error?.message;
        throw new Error(message ?? `Statement report failed with HTTP ${response.status}.`);
      }
      const next = parsed as StatementReport;
      setReport(next);
      setChecks({});
      setTaxYear(next.taxPack.years[0]?.year ?? null);
      if (demo) {
        const prefilled: RateMap = {};
        for (const metal of METALS) {
          for (const month of next.metals[metal].months) {
            prefilled[month.month] = { ...prefilled[month.month], [metal]: DEMO_RATES[metal] };
          }
        }
        setRates(prefilled);
      }
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void requestReport(false);
  }

  function clearKeys(): void {
    setPublicKey('');
    setPrivateKey('');
  }

  const isDemo = report?.source === 'demo';
  const totalPaid = report
    ? METALS.map((metal) => `${fmtAmount(report.metals[metal].months.reduce((sum, month) => sum + Number(month.paid), 0).toString(), 4)} ${metal}`).join(' · ')
    : '';
  const paidMonthCount = report ? report.metals.KAU.months.filter((month) => month.status === 'paid').length : 0;
  const missingMonths = report ? report.metals.KAU.months.filter((month) => month.status === 'no-payout-found').length + report.metals.KAG.months.filter((month) => month.status === 'no-payout-found').length : 0;
  const checkedCount = Object.values(checks).filter(Boolean).length;
  const selectedTaxYear = report ? report.taxPack.years.find((year) => year.year === taxYear) ?? report.taxPack.years[0] ?? null : null;
  const currentUtcYear = new Date().getUTCFullYear();
  const lastCompleteUtcYear = currentUtcYear - 1;

  function applyQuickRange(year: number, yearToDate: boolean): void {
    setFromDate(`${year}-01-01`);
    setToDate(yearToDate ? todayDay() : `${year}-12-31`);
  }

  function downloadDailyCsv(): void {
    if (!report) return;
    const rows: string[][] = [
      ['date', 'KAU_balance', 'KAG_balance', 'KAU_close_C1USD', 'KAG_close_C1USD', 'total_value_C1USD', 'partial'],
      ...report.daily.map((point) => [
        point.date,
        point.balances.KAU ?? '',
        point.balances.KAG ?? '',
        point.prices.KAU ?? '',
        point.prices.KAG ?? '',
        point.totalValue ?? '',
        point.partial ? 'yes' : 'no',
      ]),
    ];
    downloadCsv(`kinesis-holdings-value-${report.range.fromDay}_to_${report.range.toDay}.csv`, rows);
  }

  function downloadReceiptsCsv(): void {
    if (!report) return;
    const rows: string[][] = [[
      'metal', 'accrual_month', 'days', 'opening_balance', 'closing_balance', 'average_daily_balance',
      'yield_paid', 'paid_dates', 'status', 'implied_monthly_pct', 'annualized_pct', 'entered_rate_pct', 'expected_at_rate', 'difference',
    ]];
    for (const metal of METALS) {
      for (const receipt of report.metals[metal].months) {
        const computed = expectedFor(receipt, metal, rates);
        rows.push([
          metal,
          receipt.month,
          String(receipt.days),
          receipt.openingBalance,
          receipt.closingBalance,
          receipt.averageBalance,
          receipt.paid,
          receipt.paidDates.join('|'),
          receipt.status,
          receipt.impliedMonthlyPct ?? '',
          receipt.annualizedPct ?? '',
          computed === null ? '' : rateValue(rates, receipt.month, metal).trim(),
          computed === null ? '' : computed.expected.toFixed(7),
          computed === null ? '' : (Math.abs(computed.difference) < 0.00000005 ? 0 : computed.difference).toFixed(7),
        ]);
      }
    }
    downloadCsv(`kinesis-yield-receipts-${report.source}-${report.range.fromDay}_to_${report.range.toDay}.csv`, rows);
  }

  function downloadTaxCsv(): void {
    if (!report || !selectedTaxYear) return;
    const rows: string[][] = [[
      'payout_year', 'year_complete_in_range', 'metal', 'payout_date_utc', 'accrual_month', 'amount', 'transaction_id',
    ]];
    for (const payout of payoutsForYear(report, selectedTaxYear.year)) {
      rows.push([
        selectedTaxYear.year,
        selectedTaxYear.complete ? 'yes' : 'no',
        payout.metal,
        payout.date,
        payout.accrualMonth,
        payout.amount,
        payout.transactionId ?? '',
      ]);
    }
    downloadCsv(`kinesis-yield-tax-year-${selectedTaxYear.year}-${report.source}.csv`, rows);
  }

  return (
    <ToolShell
      kicker="Holder statements · local-first"
      title="Yield Receipts"
      subtitle="Turn your Kinesis account statements into a monthly receipt: what yield you were paid, what your daily balance implied, and how your metal value moved. Your keys stay in this browser and the local server — never stored or logged."
    >
      <section className="box trust-panel" aria-labelledby="statement-form-title">
        <p className="panel-eyebrow">Build a report</p>
        <h2 id="statement-form-title" className="panel-title">
          Read your Kinesis statements
        </h2>
        <p className="trust-lede">
          Create a <strong>read-only</strong> API key in{' '}
          <a href={KMS_KEYS_URL} target="_blank" rel="noreferrer">
            KMS → Settings → API Keys
          </a>
          . The key is used only by this local server to sign read-only GET requests to{' '}
          <code>client-api.kinesis.money</code> for your holdings and balance statements. It is not stored, logged or
          sent anywhere else. Run this page locally; don&apos;t enter keys into a hosted copy you don&apos;t control.
        </p>
        <form onSubmit={onSubmit} className="statement-form">
          <div className="statement-form-grid">
            <div>
              <label className="trust-label" htmlFor="kinesis-public-key">
                API public key
              </label>
              <input
                id="kinesis-public-key"
                className="input mono-input"
                type="text"
                value={publicKey}
                onChange={(event) => setPublicKey(event.target.value)}
                placeholder="publicKey from KMS"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div>
              <label className="trust-label" htmlFor="kinesis-private-key">
                API private key
              </label>
              <input
                id="kinesis-private-key"
                className="input mono-input"
                type="password"
                value={privateKey}
                onChange={(event) => setPrivateKey(event.target.value)}
                placeholder="privateKey from KMS"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
          </div>
          <div className="statement-form-dates">
            <div>
              <label className="trust-label" htmlFor="statement-from">
                Start date (UTC)
              </label>
              <input id="statement-from" className="input" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
            </div>
            <div>
              <label className="trust-label" htmlFor="statement-to">
                End date (UTC)
              </label>
              <input id="statement-to" className="input" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
            </div>
            <div className="statement-form-actions">
              <button type="submit" className="button is-ink trust-button" disabled={loading}>
                {loading ? 'Reading statements…' : 'Build report'}
              </button>
              <button type="button" className="button is-white trust-button-secondary" disabled={loading} onClick={() => void requestReport(true)}>
                View demo data
              </button>
              <button type="button" className="button is-white trust-button-secondary" disabled={loading} onClick={clearKeys}>
                Clear keys
              </button>
            </div>
          </div>
        </form>
        <div className="date-shortcuts" role="group" aria-label="Quick date ranges">
          <span className="date-shortcuts-label">Quick range</span>
          <button type="button" className="button is-small is-white trust-button-secondary" onClick={() => applyQuickRange(lastCompleteUtcYear, false)}>
            Full {lastCompleteUtcYear} (calendar year)
          </button>
          <button type="button" className="button is-small is-white trust-button-secondary" onClick={() => applyQuickRange(currentUtcYear, true)}>
            {currentUtcYear} year to date
          </button>
          <span className="trust-hint date-shortcuts-hint">Sets dates only; then choose “Build report” (live keys) or “View demo data”.</span>
        </div>
        <p className="trust-hint">
          The range defaults to the last 12 complete accrual months plus the current payout month. Maximum 400 days.
          Yield is paid in the metal itself; &ldquo;expected&rdquo; values below use optional rates you type in — Kinesis&apos;s
          holder yield is a variable share of fee pools, not a fixed published APY.
        </p>
        {error ? (
          <p className="trust-notice is-danger" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      {isDemo ? (
        <p className="trust-notice is-warning" role="status">
          <strong>Demo data.</strong> This is a synthetic account generated by the prototype, not your holdings and not
          actual Kinesis rates. It assumes 0.25%/month on KAU and 0.30%/month on KAG only to demonstrate the receipt
          arithmetic. Live reports use your own read-only API keys.
        </p>
      ) : null}

      {report ? (
        <>
          <section className="metric-grid" aria-label="Report summary">
            <div className="box metric">
              <span className="metric-label">Holdings at the API ({report.generatedAt.slice(0, 10)})</span>
              <span className="metric-value metric-value-small">
                {METALS.map((metal) => {
                  const entry = report.holdings[metal];
                  return (
                    <span key={metal} className="metric-line">
                      {metal} {entry ? fmtAmount(Number(entry.available) + Number(entry.allocatedOnExchange)) : '—'}
                    </span>
                  );
                })}
              </span>
              <span className="metric-sub">Available + allocated on exchange, per /v1/exchange/holdings</span>
            </div>
            <div className="box metric">
              <span className="metric-label">Yield paid in the accrual months</span>
              <span className="metric-value metric-value-small">{totalPaid || '—'}</span>
              <span className="metric-sub">
                {paidMonthCount} payout month{paidMonthCount === 1 ? '' : 's'} matched on KAU{missingMonths > 0 ? ` · ${missingMonths} month row${missingMonths === 1 ? '' : 's'} without a yield row` : ''}
              </span>
            </div>
            <div className="box metric">
              <span className="metric-label">Latest holdings value</span>
              <span className="metric-value">{fmtUsd(report.value.latestValue)}</span>
              <span className="metric-sub">
                {report.value.latestDate ?? '—'} · change {fmtUsd(report.value.change)} ({report.value.changePct ?? '—'}%) since {report.value.startDate ?? '—'}
              </span>
            </div>
            <div className="box metric">
              <span className="metric-label">Value range</span>
              <span className="metric-value metric-value-small">
                {fmtUsd(report.value.low?.value ?? null)} – {fmtUsd(report.value.high?.value ?? null)}
              </span>
              <span className="metric-sub">Low / high over {report.daily.length} days, daily close</span>
            </div>
          </section>

          <TaxPackSection
            report={report}
            selectedYear={selectedTaxYear}
            onSelect={setTaxYear}
            onPrint={() => window.print()}
            onDownload={downloadTaxCsv}
          />

          <section className="box trust-panel" aria-labelledby="value-title">
            <div className="trust-section-head">
              <div>
                <p className="panel-eyebrow">Holdings value history</p>
                <h2 id="value-title" className="panel-title">
                  What your metal was worth each day
                </h2>
              </div>
              <div className="trust-actions">
                <button type="button" className="button is-small is-white trust-button-secondary" onClick={downloadDailyCsv}>
                  Daily CSV
                </button>
                <button type="button" className="button is-small is-white trust-button-secondary" onClick={downloadReceiptsCsv}>
                  Receipts CSV
                </button>
              </div>
            </div>
            <p className="trust-lede">
              Balance × daily close of the USD-denominated Kinesis pairs{' '}
              <code>{report.value.priceSymbols.KAU}</code> and <code>{report.value.priceSymbols.KAG}</code>, from Kinesis
              public market data. C1USD is treated as USD for readability; these values are information only, not a tax
              statement.
            </p>
            <ValueChart report={report} />
            <details className="trust-details">
              <summary>Month-end values and balances</summary>
              <div className="trust-scroll">
                <table className="trust-table">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
                      <th scope="col" className="num">KAU balance</th>
                      <th scope="col" className="num">KAG balance</th>
                      <th scope="col" className="num">KAU close</th>
                      <th scope="col" className="num">KAG close</th>
                      <th scope="col" className="num">Total value (USD)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthEndRows(report).map(({ month, point }) => (
                      <tr key={month}>
                        <td>{month}</td>
                        <td className="num mono">{fmtAmount(point.balances.KAU)}</td>
                        <td className="num mono">{fmtAmount(point.balances.KAG)}</td>
                        <td className="num mono">{fmtUsd(point.prices.KAU)}</td>
                        <td className="num mono">{fmtUsd(point.prices.KAG)}</td>
                        <td className="num mono">{fmtUsd(point.totalValue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          {METALS.map((metal) => (
            <section className="box trust-panel" key={metal} aria-labelledby={`receipts-${metal}-title`}>
              <div className="trust-section-head">
                <div>
                  <p className="panel-eyebrow">Monthly receipts · {metal}</p>
                  <h2 id={`receipts-${metal}-title`} className="panel-title">
                    {metal === 'KAU' ? 'Kinesis Gold' : 'Kinesis Silver'} yield, month by month
                  </h2>
                </div>
                <span className="trust-badge is-muted">
                  {report.metals[metal].yieldRows} yield row{report.metals[metal].yieldRows === 1 ? '' : 's'} · {report.metals[metal].rows} statement row{report.metals[metal].rows === 1 ? '' : 's'}
                </span>
              </div>
              {report.metals[metal].months.length > 0 ? (
                <>
                  <ReceiptTable metal={metal} report={report} rates={rates} onRate={setRate} />
                  <p className="trust-note">
                    <strong>Implied monthly</strong> = yield paid ÷ average daily balance. <strong>Annualized</strong> is
                    that × 12, a simple annualisation, not compound APY.{' '}
                    {report.metals[metal].yieldRows > 0 ? (
                      <>
                        <strong>Expected at rate</strong> = average daily balance × the optional monthly rate you entered
                        for that accrual month; leave it blank to hide expectations. We do not fetch published rates — read
                        them from your Kinesis app or an official announcement.{' '}
                      </>
                    ) : null}
                    Payouts are attributed to the month before the payout date (Kinesis pays the prior month in the
                    following month).
                  </p>
                </>
              ) : (
                <p className="trust-note">
                  No complete accrual month could be built for {metal}. {report.metals[metal].dailyBalancesIncomplete ? 'The statement contained no usable rows in this range; the balance-statement endpoint only lists activity.' : 'Choose a range that includes whole calendar months.'}
                </p>
              )}
              {report.metals[metal].transactionTypes.length > 0 ? (
                <p className="trust-note">
                  Transaction types seen in {metal} rows: <code>{report.metals[metal].transactionTypes.join(', ')}</code>. Rows whose type contains “yield” are treated as payouts.
                </p>
              ) : null}
            </section>
          ))}

          <section className="box trust-panel" aria-labelledby="eligibility-title">
            <div className="trust-section-head">
              <div>
                <p className="panel-eyebrow">Eligibility self-check</p>
                <h2 id="eligibility-title" className="panel-title">
                  What the data can see — and what only you can confirm
                </h2>
              </div>
              <span className="trust-badge is-warning">Not verified automatically</span>
            </div>
            <p className="trust-lede">
              This report cannot see your KYC tier, blacklists or which external wallets are linked to your Kinesis
              account. Tick the conditions you have confirmed in Kinesis ({checkedCount} of {report.eligibility.items.length} checked):
            </p>
            <ul className="eligibility-list">
              {report.eligibility.items.map((item) => (
                <li key={item.id}>
                  <label className="eligibility-item">
                    <input
                      type="checkbox"
                      checked={checks[item.id] === true}
                      onChange={(event) => setChecks((previous) => ({ ...previous, [item.id]: event.target.checked }))}
                    />
                    <span>
                      <strong>{item.label}</strong>
                      <span className="eligibility-detail">{item.detail}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {report.eligibility.observations.length > 0 ? (
              <ul className="trust-list eligibility-observations">
                {report.eligibility.observations.map((observation) => (
                  <li key={observation}>{observation}</li>
                ))}
              </ul>
            ) : null}
            <p className="trust-note">
              If a month with a positive balance has no payout row in the following month, that is a prompt to check
              your eligibility with Kinesis support — not proof that a payment was missed. Statement labels can vary;
              compare with your Kinesis account history.
            </p>
          </section>

          <section className="box trust-panel" aria-labelledby="statement-notices-title">
            <p className="panel-eyebrow">Read this with the numbers</p>
            <h2 id="statement-notices-title" className="panel-title">
              Notices and method
            </h2>
            <ul className="trust-list">
              {report.notices.map((notice) => (
                <li key={notice}>{notice}</li>
              ))}
              <li>{report.value.note}</li>
            </ul>
            <details className="trust-details">
              <summary>How the receipts are reconstructed</summary>
              <div className="trust-method">
                <p>
                  The server asks Kinesis for your holdings and for the <code>account-balance-statement</code> of KAU and
                  KAG over the selected range, signing each GET with your read-only keys using Kinesis&apos;s documented
                  HMAC-SHA256 scheme. Only those three account GETs are made; no trading, transfer or withdrawal
                  endpoints. Price history comes from Kinesis&apos;s unauthenticated public market-data host.
                </p>
                <p>
                  Statements from the API list activity rows with Starting_Balance and Closing_Balance. For each day we
                  use the last Closing_Balance of that day and carry it forward over days without activity; days from the
                  range start to the first row use that row&apos;s Starting_Balance (no earlier in-range activity). A
                  month is shown only when every day of it is inside the selected range. If a metal has no rows at all in
                  the range, its balance history cannot be reconstructed because the endpoint doesn&apos;t return an opening
                  balance without activity.
                </p>
                <p>
                  Monthly yield is attributed to the accrual month preceding the payout date. Implied yield is the payout
                  divided by the reconstructed average daily balance, annualised simply ×12. Expected yield uses the
                  optional rate you enter and is not a prediction; Kinesis&apos;s holder yield is a variable share of a fee
                  pool, and eligibility depends on KYC, account status, linked wallets and daily 23:59 UTC balances.
                </p>
              </div>
            </details>
          </section>

          <PrintReceipt report={report} year={selectedTaxYear} />
        </>
      ) : null}

      {!report ? (
        <section className="box trust-panel" aria-labelledby="statement-method-title">
          <p className="panel-eyebrow">Before you connect</p>
          <h2 id="statement-method-title" className="panel-title">
            What this tool does with your keys
          </h2>
          <ul className="trust-list">
            <li>
              Use a <strong>read-only</strong> API key, ideally IP-restricted. Create it in KMS; never use a key with
              trading or withdrawal permissions for a read-only report.
            </li>
            <li>
              Keys are sent to this local server only in the report request. They are used to sign three read-only
              Kinesis GETs (holdings and two statements), then discarded: no database writes, no logs, no cookies, no
              localStorage. Revoke the key in KMS whenever you like.
            </li>
            <li>
              Live account response shapes follow Kinesis&apos;s public API example and community-verified field names. This
              prototype was exercised with fixtures, not with a funded Kinesis account; if your statement looks different,
              the error will say which field is missing.
            </li>
            <li>
              This is not tax advice. The CSV exports are informational; consult an accountant for cost basis or
              jurisdiction-specific reporting.
            </li>
          </ul>
        </section>
      ) : null}
    </ToolShell>
  );
}
