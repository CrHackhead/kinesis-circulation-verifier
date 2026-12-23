import type { CoreAccounts } from './accounts';
import { parseAmountToStroops } from './money';

/**
 * The subset of a Horizon /operations record that matters here. All fields come
 * from official Horizon JSON; nothing is inferred from a transaction memo or CSV.
 */
export interface HorizonOperation {
  id?: string;
  paging_token: string;
  transaction_successful?: boolean;
  source_account: string;
  type: string;
  type_i?: number;
  created_at: string;
  transaction_hash?: string;
  starting_balance?: string;
  funder?: string;
  account?: string;
  into?: string;
  to?: string;
  asset_type?: string;
  amount?: string;
  [key: string]: unknown;
}

export interface QualifyingOperation {
  kind: 'mint' | 'redemption';
  operationType: 'create_account' | 'payment';
  amountStroops: bigint;
  sourceAccount: string;
  destinationAccount: string;
}

export type IgnoreReason =
  | 'failed'
  | 'other-operation-type'
  | 'non-native-payment'
  | 'fee-pool-involved'
  | 'not-a-mint-or-redemption';

export interface IgnoredOperation {
  kind: 'ignored';
  reason: IgnoreReason;
}

export type DiagnosticCode = 'merge-mint-candidate' | 'merge-redemption-candidate' | 'malformed-qualifying-operation';

export interface DiagnosticOperation {
  kind: 'diagnostic';
  code: DiagnosticCode;
  message: string;
}

export type OperationClassification = QualifyingOperation | IgnoredOperation | DiagnosticOperation;

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Apply the published Kinesis rule, matching the newer ingest rollup processor:
 *
 *   Mint:        native create_account/payment, Emission -> any account except Root
 *   Redemption:  native payment, Hot Wallet -> Emission or Root
 *   Excluded:    Fee Pool on either side; failed operations; non-native assets; merges.
 *
 * A merge that the older SQL view would have classified is returned as a
 * diagnostic instead of being silently counted or silently dropped.
 */
export function classifyOperation(op: HorizonOperation, accounts: CoreAccounts): OperationClassification {
  if (op.transaction_successful === false) return { kind: 'ignored', reason: 'failed' };

  if (op.type === 'account_merge') {
    // The legacy SQL view uses the merged account ("account"), which is also
    // the operation source in valid Stellar account_merge operations.
    const source = nonEmptyString(op.account)
      ? op.account
      : nonEmptyString(op.source_account)
        ? op.source_account
        : null;
    const destination = nonEmptyString(op.into) ? op.into : null;
    if (source && destination && source !== accounts.feePool && destination !== accounts.feePool) {
      if (source === accounts.emission && destination !== accounts.root) {
        return {
          kind: 'diagnostic',
          code: 'merge-mint-candidate',
          message: 'An account merge from Emission to a non-Root account needs review; the current rollup does not count merges.',
        };
      }
      if (source === accounts.hotWallet && (destination === accounts.emission || destination === accounts.root)) {
        return {
          kind: 'diagnostic',
          code: 'merge-redemption-candidate',
          message: 'An account merge from Hot Wallet to Emission or Root needs review; the current rollup does not count merges.',
        };
      }
    }
    return { kind: 'ignored', reason: 'other-operation-type' };
  }

  let operationType: QualifyingOperation['operationType'];
  let source: unknown;
  let destination: unknown;
  let rawAmount: unknown;

  if (op.type === 'create_account') {
    operationType = 'create_account';
    source = op.source_account;
    destination = op.account;
    rawAmount = op.starting_balance;
  } else if (op.type === 'payment') {
    if (op.asset_type !== 'native') return { kind: 'ignored', reason: 'non-native-payment' };
    operationType = 'payment';
    source = op.source_account;
    destination = op.to;
    rawAmount = op.amount;
  } else {
    return { kind: 'ignored', reason: 'other-operation-type' };
  }

  if (!nonEmptyString(source) || !nonEmptyString(destination)) {
    return malformed(op, 'Qualifying operation has no source or destination account.');
  }
  if (source === accounts.feePool || destination === accounts.feePool) {
    return { kind: 'ignored', reason: 'fee-pool-involved' };
  }

  const isMint = source === accounts.emission && destination !== accounts.root;
  const isRedemption =
    operationType === 'payment' &&
    source === accounts.hotWallet &&
    (destination === accounts.emission || destination === accounts.root);
  if (!isMint && !isRedemption) return { kind: 'ignored', reason: 'not-a-mint-or-redemption' };
  if (typeof rawAmount !== 'string' || rawAmount.length === 0) {
    return malformed(op, 'Qualifying operation has no amount.');
  }

  let amountStroops: bigint;
  try {
    amountStroops = parseAmountToStroops(rawAmount);
  } catch {
    return malformed(op, `Qualifying operation has an invalid amount: ${JSON.stringify(rawAmount)}.`);
  }

  return {
    kind: isMint ? 'mint' : 'redemption',
    operationType,
    amountStroops,
    sourceAccount: source,
    destinationAccount: destination,
  };
}

function malformed(op: HorizonOperation, message: string): DiagnosticOperation {
  return {
    kind: 'diagnostic',
    code: 'malformed-qualifying-operation',
    message: `${message} Operation ${op.id ?? op.paging_token}.`,
  };
}
