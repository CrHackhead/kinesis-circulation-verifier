export type Metal = 'KAU' | 'KAG';

export interface CoreAccounts {
  root: string;
  emission: string;
  hotWallet: string;
  feePool: string;
}

export interface MetalConfig {
  symbol: Metal;
  name: string;
  metalName: string;
  networkPassphrase: string;
  horizonUrl: string;
  auditLedger: number;
  accounts: CoreAccounts;
}

/**
 * The four addresses are derived exactly as Kinesis Horizon derives them:
 * Keypair.master(passphrase), then passphrase + "emission" | "exchange" | "feepool".
 * They are pinned here so a deployment cannot silently switch accounting accounts;
 * tests/accounts.test.ts re-derives them from the network passphrases.
 */
export const METAL_CONFIG: Record<Metal, MetalConfig> = {
  KAU: {
    symbol: 'KAU',
    name: 'Kinesis Gold',
    metalName: 'gold',
    networkPassphrase: 'Kinesis Live',
    horizonUrl: 'https://kau-mainnet.kinesisgroup.io',
    auditLedger: 46115280,
    accounts: {
      root: 'GDTYNME5HX3FCFDS4D3R3LTVH3DFLSB5HWVTV3VVL4PBGQ6SCKC7J3PD',
      emission: 'GDIENNQ3BXCTB74ZYCQAGXCY7KTGFBZGHRMUVF3ZLIW6SMAZIGX2JCCS',
      hotWallet: 'GBUBOKEFUNF4ZZQA7QJCGYF54U4N2T5VV2QAN7RWQCVS75OOI5KSVCZS',
      feePool: 'GCO75U2EVO3HKGYO2PUO2ZO7CEL52JPQL5WYUHHKPEORQSASSKT4MA3B',
    },
  },
  KAG: {
    symbol: 'KAG',
    name: 'Kinesis Silver',
    metalName: 'silver',
    networkPassphrase: 'Kinesis KAG Live',
    horizonUrl: 'https://kag-mainnet.kinesisgroup.io',
    auditLedger: 46138190,
    accounts: {
      root: 'GAUCIFE37F4KQ5F6QPNSZ75QKRQTNRCF32FZNUXMCXUFSKRMWGF76LTI',
      emission: 'GCGTMT2X6NUV6ABEOAOSDI2YQ7FXQOQYKYA7KVZQ5ID67GQU3C6AIUGU',
      hotWallet: 'GBTYCT2VVWURNU23ZSR3IPSXU6BRWT3ELIOQJAJOKGIHCLLE6YDX4A7E',
      feePool: 'GBBVUAMR3CYNQKMNHVWCMUQVE3XQIL3WM5GSP5D6SCECKIZNNBT6FT7I',
    },
  },
};

export const METALS: readonly Metal[] = ['KAU', 'KAG'];

export function isMetal(value: unknown): value is Metal {
  return value === 'KAU' || value === 'KAG';
}

export const AUDIT_2026_LABEL = 'October 2026 audit';
