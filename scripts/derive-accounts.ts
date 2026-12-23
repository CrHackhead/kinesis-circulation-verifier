import { METAL_CONFIG, METALS } from '../src/domain/accounts';
import { deriveKinesisAccounts } from '../src/domain/derive';

/**
 * Print the four core accounts derived from each network passphrase.
 * The application uses pinned addresses; `npm test` checks they still equal
 * this derivation, so an upstream account change cannot go unnoticed.
 */
for (const metal of METALS) {
  const config = METAL_CONFIG[metal];
  const passphrase = config.networkPassphrase;
  const derived = deriveKinesisAccounts(passphrase);
  console.log(`${metal} (${config.name}) · network passphrase: ${passphrase}`);
  for (const key of ['root', 'emission', 'hotWallet', 'feePool'] as const) {
    const matches = derived[key] === config.accounts[key] ? 'pinned OK' : 'MISMATCH';
    console.log(`  ${key.padEnd(10)} ${derived[key]}  ${matches}`);
  }
  if (Object.keys(derived).some((key) => derived[key as keyof typeof derived] !== config.accounts[key as keyof typeof derived])) {
    process.exitCode = 1;
  }
  console.log('');
}
