/**
 * Curated evidence from the four most recent Kinesis audits published on
 * kinesis.money (audit archive checked 24 December 2026; the October 2026
 * report, lettered 7 December 2026, was picked up by the archive check).
 *
 * Every figure below is a transcription from the official report page images
 * vendored under public/audit/<id>/page-{1,5}.jpg (sha256 pinned in documents).
 * Page 1 is Kinesis's letter to the community with the token figures and metal
 * weights; page 5 is Bureau Veritas's summary of inventory. The quotes are
 * verbatim excerpts so a reviewer can compare them with the image. To add a new
 * audit: add the pages/evidence here and run `npm run backing:verify`.
 */
import type { BackingAudit } from './types';

export const BACKING_ARCHIVE_URL = 'https://kinesis.money/audits/';
export const BACKING_ARCHIVE_CHECKED_AT = '2026-12-24';
export const BACKING_UNIT_BASIS_URL = 'https://kinesis.money/audits/';
export const BACKING_UNIT_BASIS_QUOTE =
  'Kinesis gold (KAU): 1 Kinesis gold (KAU) is backed by 1 gram of fully allocated, audited gold bullion. Kinesis silver (KAG): 1 Kinesis silver (KAG) is backed by 1 ounce of fully allocated, audited silver bullion.';

const RESERVE_NOTE =
  'Kinesis states that it holds an additional 2 × 1 kg 9999 gold bars and 5 × ~1000 ozt 999 silver bars as reserve, and that these are reflected in the total metal holdings.';

const RESERVE_PAGE_QUOTE =
  'It should be noted that Kinesis carries an additional 2 x 1kg 9999 gold bars and 5 x ~1000ozt 999 silver bars as reserve, which is reflected in the total metal holdings.';

const RESERVE_NOTE_OCT_2026 =
  'Kinesis states that it carries an additional 3 × 1 kg 9999 gold bars and 5 × ~1000 ozt 999 silver bars as reserve, and that these are reflected in the total metal holdings.';

export const BACKING_AUDITS: BackingAudit[] = [
  {
    id: '2026-10',
    label: 'October 2026',
    auditPageUrl: 'https://kinesis.money/audit-october-2026/',
    inventoryDate: '2026-10-26',
    attendance: '28 October – 3 November 2026',
    auditReferenceDate: '2026-10-28',
    kinesisLetterDate: '2026-12-07',
    auditor: 'Bureau Veritas Commodities UK Ltd (Inspectare International, a Bureau Veritas company per the ABX letter)',
    bvLetterDate: '2026-12-03',
    bvReportRef: 'UKWPM-26-006820',
    reserveNote: RESERVE_NOTE_OCT_2026,
    vaultLocations: [
      'Brinks Brisbane', 'Brinks Sydney', 'Malca Amit New York', 'Atlas Panama',
      'Malca Amit, Brinks and Loomis Singapore', 'Malca Amit and Loomis Zurich',
      'Brinks and Malca Amit Hong Kong', 'Kinesis Istanbul', 'Malca Amit Toronto',
    ],
    sampledPct: 'Over 5.0% of the total weight was sampled and weighed; Bureau Veritas reports no non-conformities concerning the items weighed.',
    holdingsItems: { gold: 5209, silver: 30291, total: 35500 },
    metals: {
      KAU: {
        metal: 'KAU',
        fine: '2741630.092',
        fineUnit: 'g',
        tokenUnitBasis: '1 KAU = 1 g fine gold',
        statedTokens: '2738630.092',
        statedLedger: 46115280,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (7 December 2026)',
          quote: 'KAU: 2,738,630.092 (as of ledger number 46115280, Mon, 26 Oct 2026)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Gold (9999 fine equivalent): 2,741,630.092g',
        },
      },
      KAG: {
        metal: 'KAG',
        fine: '3677235.278',
        fineUnit: 'ozt',
        tokenUnitBasis: '1 KAG = 1 troy ounce fine silver',
        statedTokens: '3672140.447',
        statedLedger: 46138190,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (7 December 2026)',
          quote: 'KAG: 3,672,140.447 (as of ledger number 46138190, Mon, 26 Oct 2026)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Silver (9999 fine equivalent): 3,677,235.278ozt',
        },
      },
    },
    documents: [
      {
        page: 1,
        title: 'Kinesis letter to the community — inventory date, stated token circulation, audit-confirmed weights and reserve bars',
        image: '/audit/2026-10/page-1.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2026/12/KM-Audit-Oct-2026_page-0001.jpg',
        sha256: '5f723a91227fd79a3b78a156c6cd4d58baa12afa7b6b7d5aeba5c37241f0d645',
        quote: 'The independent audit confirmed the physical gold and silver holdings equate to the following weights as at Monday, 26th October 2026.',
      },
      {
        page: 5,
        title: 'Bureau Veritas — Description of Activity: reconciled fine weights, sampling and scope',
        image: '/audit/2026-10/page-5.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2026/12/KM-Audit-Oct-2026_page-0005.jpg',
        sha256: '6234ae4e4c70bec1376557ddbd842ec03c97ba92feb03e5b64f9870f0fe0630d',
        quote: 'Reconciled the total weight of the gold (2,741,630.092g fine gold) and silver (3,677,235.278ozt fine silver) bullion bars & coins/rounds as recorded by the Administrators to the records of the Custodians as at the Audit Reference Date.',
      },
    ],
  },
  {
    id: '2026-04',
    label: 'April 2026',
    auditPageUrl: 'https://kinesis.money/audit-april-2026/',
    inventoryDate: '2026-04-20',
    attendance: '21–24 April 2026',
    auditReferenceDate: '2026-04-21',
    kinesisLetterDate: '2026-06-03',
    auditor: 'Bureau Veritas Commodities UK Ltd (Inspectorate International)',
    bvLetterDate: '2026-05-28',
    bvReportRef: 'UKWPM-26-00788',
    reserveNote: RESERVE_NOTE,
    vaultLocations: [
      'Brink’s Brisbane', 'Brink’s Sydney', 'Malca-Amit New York', 'Atlas Panama', 'Kinesis Batam (Indonesia)',
      'Malca-Amit, Brink’s and Loomis Singapore', 'Malca-Amit and Loomis Zurich', 'Brink’s and Malca-Amit Hong Kong',
      'Kinesis Istanbul', 'Malca-Amit Toronto', 'OZL Liechtenstein',
    ],
    sampledPct: 'No less than 5.0% of total weight was weighed during the audit.',
    holdingsItems: { gold: 6051, silver: 34263, total: 40314 },
    metals: {
      KAU: {
        metal: 'KAU',
        fine: '2567133.466',
        fineUnit: 'g',
        tokenUnitBasis: '1 KAU = 1 g fine gold',
        statedTokens: '2565133.465',
        statedLedger: 43137668,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (3 June 2026)',
          quote: 'KAU: 2,565,133.465 (as of ledger number 43137668, Mon, 20 Apr 2026)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Gold (9999 fine equivalent): 2,567,133.466g',
        },
      },
      KAG: {
        metal: 'KAG',
        fine: '3688827.985',
        fineUnit: 'ozt',
        tokenUnitBasis: '1 KAG = 1 troy ounce fine silver',
        statedTokens: '3683448.057',
        statedLedger: 43174022,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (3 June 2026)',
          quote: 'KAG: 3,683,448.057 (as of ledger number 43174022, Mon, 20 Apr 2026)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Silver (999 fine equivalent): 3,688,827.985ozt',
        },
      },
    },
    documents: [
      {
        page: 1,
        title: 'Kinesis letter to the community — inventory dates, stated token circulation and audit-confirmed weights',
        image: '/audit/2026-04/page-1.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2026/06/audit-april-2026_page-0001.jpg',
        sha256: 'a41af8f68ab7f3e49107519e97d4f17efede951540d1e94f68a3bd1d117bafae',
      },
      {
        page: 5,
        title: 'Bureau Veritas — Summary of Inventory: item counts, sample size and reconciled fine weights',
        image: '/audit/2026-04/page-5.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2026/06/audit-april-2026_page-0005.jpg',
        sha256: 'e04859615c1879715b9a38db63d5f6ac04654f7871c2a462e83eec899a09e5d3',
      },
    ],
  },
  {
    id: '2025-10',
    label: 'October 2025',
    auditPageUrl: 'https://kinesis.money/audit-october-2025/',
    inventoryDate: '2025-10-17',
    attendance: '21–23 October 2025',
    auditReferenceDate: '2025-10-21',
    kinesisLetterDate: '2025-11-28',
    auditor: 'Bureau Veritas Commodities UK Ltd (Inspectorate International)',
    bvLetterDate: '2025-11-25',
    bvReportRef: null,
    reserveNote: RESERVE_NOTE,
    vaultLocations: [
      'Brink’s Brisbane', 'Brink’s Sydney', 'Malca-Amit New York', 'Atlas Panama', 'Kinesis Batam (Indonesia)',
      'Malca-Amit, Brink’s and Loomis Singapore', 'Malca-Amit and Loomis Zurich', 'Brink’s and Malca-Amit Hong Kong',
      'Kinesis Istanbul', 'Malca-Amit Toronto', 'OZL Liechtenstein',
    ],
    sampledPct: 'More than 5.0% of total weight was weighed during the audit.',
    metals: {
      KAU: {
        metal: 'KAU',
        fine: '2393328.835',
        fineUnit: 'g',
        tokenUnitBasis: '1 KAU = 1 g fine gold',
        statedTokens: '2391328.834',
        statedLedger: 40147667,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (28 November 2025)',
          quote: 'KAU: 2,391,328.834 (as of ledger number 40147667, Fri, 17 Oct 2025)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Gold (9999 fine equivalent): 2,393,328.835g',
        },
      },
      KAG: {
        metal: 'KAG',
        fine: '3729719.331',
        fineUnit: 'ozt',
        tokenUnitBasis: '1 KAG = 1 troy ounce fine silver',
        statedTokens: '3724726.860',
        statedLedger: 40186308,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (28 November 2025)',
          quote: 'KAG: 3,724,726.860 (as of ledger number 40186308, Fri, 17 Oct 2025)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Silver (999 fine equivalent): 3,729,719.331ozt',
        },
      },
    },
    documents: [
      {
        page: 1,
        title: 'Kinesis letter to the community — inventory dates, stated token circulation and audit-confirmed weights',
        image: '/audit/2025-10/page-1.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2025/11/audit-october-2025_page-0001-1.jpg',
        sha256: '5b39b47233fb2fec8449285aca3401357110860905700ab1f9eb4ec3c846c16a',
      },
      {
        page: 5,
        title: 'Bureau Veritas — Description of Activity: reconciled fine weights at the Audit Reference Date',
        image: '/audit/2025-10/page-5.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2025/11/audit-october-2025_page-0005-1.jpg',
        sha256: '0e9fdbd0d93bfc6f1983636ee166190512eb6cdbe2e358757d111aef890d9ca7',
      },
    ],
  },
  {
    id: '2025-04',
    label: 'April 2025',
    auditPageUrl: 'https://kinesis.money/audit-april-2025/',
    inventoryDate: '2025-04-16',
    attendance: '21–24 April 2025',
    auditReferenceDate: '2025-04-21',
    kinesisLetterDate: '2025-06-06',
    auditor: 'Bureau Veritas Commodities UK Ltd (Inspectorate International)',
    bvLetterDate: '2025-06-03',
    bvReportRef: null,
    reserveNote: RESERVE_NOTE,
    vaultLocations: [
      'Brink’s Brisbane', 'Brink’s Sydney', 'Malca-Amit New York', 'Atlas Panama', 'Kinesis Batam (Indonesia)',
      'Malca-Amit, Brink’s and Loomis Singapore', 'Malca-Amit and Loomis Zurich', 'Brink’s and Malca-Amit Hong Kong',
      'Kinesis Istanbul', 'Malca-Amit Toronto', 'OZL Liechtenstein',
    ],
    sampledPct: 'More than 5.0% of total weight was weighed during the audit.',
    metals: {
      KAU: {
        metal: 'KAU',
        fine: '1510101.495',
        fineUnit: 'g',
        tokenUnitBasis: '1 KAU = 1 g fine gold',
        statedTokens: '1508101.495',
        statedLedger: 37189876,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (6 June 2025)',
          quote: 'KAU: 1,508,101.495 (as of ledger number 37189876, Wed, 16 Apr 2025)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Gold (9999 fine equivalent): 1,510,101.495g',
        },
      },
      KAG: {
        metal: 'KAG',
        fine: '3700707.704',
        fineUnit: 'ozt',
        tokenUnitBasis: '1 KAG = 1 troy ounce fine silver',
        statedTokens: '3695715.133',
        statedLedger: 37227501,
        tokenQuote: {
          page: 1,
          label: 'Kinesis letter to the community (6 June 2025)',
          quote: 'KAG: 3,695,715.133 (as of ledger number 37227501, Wed, 16 Apr 2025)',
        },
        fineQuote: {
          page: 1,
          label: 'Kinesis letter — audit-confirmed physical holdings',
          quote: 'Silver (999 fine equivalent): 3,700,707.704ozt',
        },
      },
    },
    documents: [
      {
        page: 1,
        title: 'Kinesis letter to the community — inventory dates, stated token circulation and audit-confirmed weights',
        image: '/audit/2025-04/page-1.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2025/06/audit-april-2025_page-0001.jpg',
        sha256: 'd7f8dab1a792ecb4b410cc24d719310422da75c8ea3abe0856dc3dbaebb872b6',
      },
      {
        page: 5,
        title: 'Bureau Veritas — Description of Activity: reconciled fine weights at the Audit Reference Date',
        image: '/audit/2025-04/page-5.jpg',
        officialUrl: 'https://kinesis.money/wp-content/uploads/2025/06/audit-april-2025_page-0005.jpg',
        sha256: 'ffdcd17c8f8cfa640e82eedb66c6826db79b411cf9520192c3d215d5e8989ca8',
      },
    ],
  },
];

/** Additional verbatim evidence shown in the sources panel (page 1 / page 5). */
export const BACKING_SUPPORTING_QUOTES: Record<string, string[]> = {
  '2026-10': [
    'It should be noted that Kinesis carries an additional 3 x 1kg 9999 gold bars and 5 x ~1000ozt 999 silver bars as reserve, which is reflected in the total metal holdings. (Kinesis letter, page 1)',
    'Total items for Gold: 5,209 · Total items for Silver: 30,291 · Total Quantity: 35,500 (Bureau Veritas inventory summary, page 4)',
    'A sample of no less than 5.0% of the total weight of the gold and silver items were weighed during the audit. (Bureau Veritas, page 5)',
    'Bureau Veritas confirms a sample of over 5.0% of the total weight of the gold and silver items were weighed during the audit. There were no non-conformities concerning the items that were weighed during the audits. (Bureau Veritas letter, page 3)',
  ],
  '2026-04': [
    RESERVE_PAGE_QUOTE,
    'Total items for Gold: 6,051 · Total items for Silver: 34,263 · Total Quantity: 40,314 (Bureau Veritas summary, page 5)',
    'A sample of no less than 5.0% of the total weight of the gold and silver items were weighed during the audit. (Bureau Veritas summary, page 5)',
  ],
  '2025-10': [
    RESERVE_PAGE_QUOTE,
    'The independent audit confirmed the physical gold and silver holdings equate to the following weights as at Friday, 17th October 2025. (Kinesis letter, page 1)',
  ],
  '2025-04': [
    RESERVE_PAGE_QUOTE,
    'The independent audit confirmed the physical gold and silver holdings equate to the following weights as at Wednesday, 16th April 2025. (Kinesis letter, page 1)',
  ],
};
