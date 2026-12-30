/** Utexo BFA RGB contract IDs are case-sensitive and scoped to the Bitcoin network. */
export const UTEXO_USDT = {
  signet: 'rgb:uVMNCuVU-U00Y_wv-6~7ZbW7-tEuUMcE-pB0wDzC-nt7Qsdc',
  mainnet: 'rgb:A6Nr_ndv-Cx_t3_i-YfPXoL6-pT8ibp3-CR6LH5q-fQvTsp8',
} as const;

/** Default Mutinynet RGB USDT contract (BFA faucet / signet maker, matching rate-extension). */
export const MUTINYNET_RGB_USDT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';

/** Official preinstalled RGB USDT contract per Bitcoin network (mirrors rate-extension). */
export const PREINSTALLED_RGB_USDT = {
  mainnet: UTEXO_USDT.mainnet,
  signet: UTEXO_USDT.signet,
  mutinynet: MUTINYNET_RGB_USDT,
} as const;

const KNOWN_RGB_USDT_IDS = new Set<string>([
  UTEXO_USDT.mainnet,
  UTEXO_USDT.signet,
  MUTINYNET_RGB_USDT,
]);

export function utexoUsdtContract(network: string): string | undefined {
  if (network === 'signet' || network === 'mainnet') return UTEXO_USDT[network];
  return undefined;
}

export function preinstalledRgbUsdtContract(network?: string | null): string | undefined {
  const n = (network ?? '').toLowerCase();
  if (n === 'mainnet' || n === 'signet' || n === 'mutinynet') return PREINSTALLED_RGB_USDT[n];
  return undefined;
}

export function isKnownRgbUsdtAsset(assetId?: string | null): boolean {
  return Boolean(assetId && KNOWN_RGB_USDT_IDS.has(assetId));
}

export interface PreinstalledRgbAsset {
  asset_id: string;
  ticker: string;
  name: string;
  precision: number;
  protocol: 'RGB';
}

/** Preinstalled RGB contracts available for receiving immediately on this network. */
export function preinstalledRgbAssets(network?: string | null): PreinstalledRgbAsset[] {
  const contractId = preinstalledRgbUsdtContract(network);
  if (!contractId) return [];
  return [{
    asset_id: contractId,
    ticker: 'USDT',
    name: 'Tether USD',
    precision: 6,
    protocol: 'RGB',
  }];
}
