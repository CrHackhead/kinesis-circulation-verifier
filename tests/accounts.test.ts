import { describe, expect, it } from 'vitest';
import { METAL_CONFIG, METALS } from '../src/domain/accounts';
import { deriveKinesisAccounts, deriveMasterPublicKey, encodeEd25519PublicKey } from '../src/domain/derive';

describe('pinned Kinesis core accounts', () => {
  it('are exactly the addresses Horizon derives from each network passphrase', () => {
    for (const metal of METALS) {
      const { networkPassphrase, accounts } = METAL_CONFIG[metal];
      expect(deriveKinesisAccounts(networkPassphrase)).toEqual(accounts);
      expect(new Set(Object.values(accounts)).size).toBe(4);
    }
  });

  it('encodes Stellar public keys with the StrKey version byte and CRC-16/XModem checksum', () => {
    // Known Kinesis root key and its Ed25519 public bytes, independently checked
    // against the pinned Horizon account before removing the full Stellar SDK.
    const raw = Buffer.from('e786b09d3df6511472e0f71dae753ec655c83d3dab3aeeb55f1e1343d21285f4', 'hex');
    expect(encodeEd25519PublicKey(raw)).toBe(METAL_CONFIG.KAU.accounts.root);
    expect(() => encodeEd25519PublicKey(new Uint8Array(31))).toThrow(/32 bytes/);
    expect(() => deriveMasterPublicKey('')).toThrow(/passphrase/);
  });

  it('keeps the two networks and audit ledgers distinct', () => {
    expect(METAL_CONFIG.KAU.networkPassphrase).toBe('Kinesis Live');
    expect(METAL_CONFIG.KAG.networkPassphrase).toBe('Kinesis KAG Live');
    expect(METAL_CONFIG.KAU.auditLedger).toBe(46115280);
    expect(METAL_CONFIG.KAG.auditLedger).toBe(46138190);
    expect(METAL_CONFIG.KAU.accounts.emission).not.toBe(METAL_CONFIG.KAG.accounts.emission);
  });
});
