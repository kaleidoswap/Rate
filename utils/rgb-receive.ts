/**
 * RGB on-chain receive: the invoice options the RGB account supports, the params
 * they map to, and its UTXOs. Pure apart from the adapter calls in the UTXO helpers.
 */
import { rgbWalletErrorMessage } from './rgb-wallet';

/** Sentinel asset id for an invoice that accepts any RGB asset (no asset id). */
export const ANY_RGB_ASSET_ID = 'RGB_NEW';

export type RgbInvoiceKind = 'witness' | 'blinded';

export interface RgbReceiveOptions {
  kind: RgbInvoiceKind;
  /** null keeps the request's own expiry. */
  durationSeconds: number | null;
  minConfirmations: number;
}

/** Today's invoice: witness, the request's expiry, one confirmation. */
export const DEFAULT_RGB_RECEIVE_OPTIONS: RgbReceiveOptions = { kind: 'witness', durationSeconds: null, minConfirmations: 1 };

export interface RgbReceiveSupport {
  invoiceKind: boolean;
  expiry: boolean;
  minConfirmations: boolean;
  listUtxos: boolean;
  createUtxos: boolean;
}

export const NO_RGB_RECEIVE_SUPPORT: RgbReceiveSupport = {
  invoiceKind: false, expiry: false, minConfirmations: false, listUtxos: false, createUtxos: false,
};

interface RgbAdapterLike {
  protocolName?: string;
  walletType?: () => string;
  hasRlnMethod?: (method: string) => boolean;
  listUnspents?: () => Promise<unknown>;
  createRgbUtxos?: (params: { num?: number; size?: number; feeRate?: number; upTo?: boolean }) => Promise<unknown>;
  executeProtocolOperation?: (operation: string, params: unknown) => Promise<unknown>;
  allowPrivilegedOps?: boolean;
}

/** Only the upgraded native RGB wallet creates invoices for a v1 proxy. */
export function rgbReceiveUsesProxyV1(adapter: unknown, nativeSupportsBfa: () => boolean): boolean {
  if ((adapter as RgbAdapterLike | undefined)?.protocolName !== 'RGB_L1') return false;
  try {
    return nativeSupportsBfa();
  } catch {
    return false;
  }
}

/**
 * What the RGB account's adapter accepts. RGB on this phone takes everything. The
 * node through the engine takes the invoice options and lists UTXOs, but creates
 * them only when privileged ops are enabled. The node paired over NWC forwards
 * the invoice options through its RLN request mapping,
 * and lists or creates UTXOs only when the connection advertises those methods.
 */
export function rgbReceiveSupport(adapter: unknown): RgbReceiveSupport {
  const a = adapter as RgbAdapterLike | null | undefined;
  if (!a) return NO_RGB_RECEIVE_SUPPORT;
  if (typeof a.walletType === 'function') {
    const has = (m: string) => a.hasRlnMethod?.(m) === true;
    return { invoiceKind: a.walletType() === 'rln', expiry: true, minConfirmations: true, listUtxos: has('rln_list_unspents'), createUtxos: has('rln_create_utxos') };
  }
  const onDevice = a.protocolName === 'RGB_L1';
  const engineNode = a.protocolName === 'RGB_LN' && typeof a.executeProtocolOperation === 'function';
  return {
    invoiceKind: onDevice || engineNode,
    expiry: true,
    minConfirmations: true,
    listUtxos: typeof a.listUnspents === 'function' || engineNode,
    createUtxos: typeof a.createRgbUtxos === 'function' || (engineNode && a.allowPrivilegedOps === true),
  };
}

/** The createRgbInvoice params for an on-chain RGB receive. Defaults match the invoice Receive always made. */
export function rgbInvoiceParams({ assetId, amount, expirySeconds, options = DEFAULT_RGB_RECEIVE_OPTIONS, support = NO_RGB_RECEIVE_SUPPORT, proxyV1 = false, allowOpenAssetAmount = false }: {
  assetId: string;
  /** Exact amount in the asset's smallest units. Omit for an open invoice. */
  amount?: number;
  expirySeconds: number;
  options?: RgbReceiveOptions;
  support?: RgbReceiveSupport;
  proxyV1?: boolean;
  /** Allow encoding a fungible amount even without asset_id (e.g. preinstalled USDT before first receipt). */
  allowOpenAssetAmount?: boolean;
}): Record<string, unknown> {
  const specificAsset = assetId !== ANY_RGB_ASSET_ID;
  const includeAmount = (specificAsset || allowOpenAssetAmount) && amount !== undefined;
  if (includeAmount && (!Number.isSafeInteger(amount) || amount <= 0)) {
    throw new Error('The RGB invoice amount must be a positive integer in asset units.');
  }
  const durationSeconds = support.expiry && options.durationSeconds ? options.durationSeconds : expirySeconds;
  return {
    ...(specificAsset ? { asset_id: assetId } : {}),
    ...(includeAmount ? { amount } : {}),
    min_confirmations: support.minConfirmations ? options.minConfirmations : 1,
    duration_seconds: rgbReceiveExpiry(durationSeconds, proxyV1),
    ...(support.invoiceKind && options.kind === 'blinded' ? { witness: false } : {}),
  };
}

/** A short form of a contract id for labels: rgb:CJkb4YZw…wTfvRZ8. */
export function shortContractId(id: string): string {
  return id.length > 22 ? `${id.slice(0, 12)}…${id.slice(-6)}` : id;
}

export interface RgbAllocation {
  assetId?: string;
  /** Base units. */
  amount: number;
  settled: boolean;
}

export interface RgbUtxo {
  outpoint: string;
  sats: number;
  colorable: boolean;
  allocations: number;
  pending: number;
  assets: RgbAllocation[];
}

/** UTXOs from rgb-lib (camelCase) or the node (snake_case, possibly wrapped in `unspents`). */
export function normalizeUnspents(raw: unknown): RgbUtxo[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.unspents) ? (raw as any).unspents : [];
  return list.map((u: any) => {
    const utxo = u?.utxo ?? {};
    const op = utxo.outpoint;
    const allocations: any[] = u?.rgbAllocations ?? u?.rgb_allocations ?? [];
    return {
      outpoint: typeof op === 'string' ? op : op?.txid ? `${op.txid}:${op.vout}` : '',
      sats: Number(utxo.btcAmount ?? utxo.btc_amount ?? 0),
      colorable: !!utxo.colorable,
      allocations: allocations.length,
      pending: Number(u?.pendingBlinded ?? u?.pending_blinded ?? 0),
      assets: allocations.map((a: any) => ({
        assetId: a?.assetId ?? a?.asset_id ?? undefined,
        amount: Number(a?.assignment?.amount ?? a?.assignment?.value ?? a?.amount ?? 0) || 0,
        settled: a?.settled !== false,
      })),
    };
  }).filter((u: RgbUtxo) => !!u.outpoint);
}

/** Colorable UTXOs, and the free ones a blinded invoice can take. */
export function utxoCounts(utxos: RgbUtxo[]): { colorable: number; free: number } {
  const colorable = utxos.filter(u => u.colorable);
  return { colorable: colorable.length, free: colorable.filter(u => u.allocations === 0 && u.pending === 0).length };
}

export type RgbUtxoClass = 'colored' | 'free' | 'bitcoin';

/** Colored: holds an RGB allocation or is reserved for an incoming one. Free: colorable and empty. Bitcoin: plain sats. */
export function classifyUtxo(u: Pick<RgbUtxo, 'colorable' | 'allocations' | 'pending'>): RgbUtxoClass {
  if (u.allocations > 0 || u.pending > 0) return 'colored';
  return u.colorable ? 'free' : 'bitcoin';
}

export interface RgbUtxoSummary {
  colored: RgbUtxo[];
  free: RgbUtxo[];
  bitcoin: RgbUtxo[];
  /** Sats in plain outputs: what pays fees and funds new colorable UTXOs. */
  bitcoinSats: number;
}

export function summarizeUtxos(utxos: RgbUtxo[]): RgbUtxoSummary {
  const out: RgbUtxoSummary = { colored: [], free: [], bitcoin: [], bitcoinSats: 0 };
  for (const u of utxos) out[classifyUtxo(u)].push(u);
  out.bitcoinSats = out.bitcoin.reduce((sum, u) => sum + u.sats, 0);
  return out;
}

export async function listRgbUtxos(adapter: unknown): Promise<RgbUtxo[]> {
  const a = adapter as RgbAdapterLike;
  if (typeof a?.listUnspents === 'function') return normalizeUnspents(await a.listUnspents());
  if (typeof a?.executeProtocolOperation === 'function') return normalizeUnspents(await a.executeProtocolOperation('listUnspents', { skip_sync: false }));
  return [];
}

/** Plain wording for the errors an RGB receive can fail with. */
export function rgbReceiveErrorMessage(message: string, { advanced, onDevice }: { advanced: boolean; onDevice: boolean }): string {
  if (message.includes(RGB_PROXY_V1_RECEIVE_DURATION_ERROR)) return RGB_PROXY_V1_RECEIVE_DURATION_ERROR;
  if (message.includes(RGB_COLLECTIBLE_RECEIVE_AMOUNT_ERROR)) return RGB_COLLECTIBLE_RECEIVE_AMOUNT_ERROR;
  if (/No uncolored UTXOs|InsufficientAllocationSlots|NoAvailableUtxos/i.test(message)) {
    const where = onDevice ? 'Your RGB wallet' : 'Your RGB Lightning node';
    return advanced
      ? `${where} has no free receive slot for this asset. Create receive slots, or switch to a Standard invoice.`
      : `${where} has no free bitcoin output to receive this asset into. Send a small amount of bitcoin to it on-chain first${onDevice ? '.' : ', or receive over Lightning.'}`;
  }
  // Unmapped adapter errors never reach the user raw: they keep the code for
  // diagnostics and get a plain sentence here.
  if (/ERR_RGB_/i.test(message)) {
    return `Receiving didn't work (${message.split(':')[0]}). Try again — if it keeps failing, share RGB diagnostics from Settings.`;
  }
  return rgbWalletErrorMessage(message, 'receive');
}

export const RGB_PROXY_V1_RECEIVE_DURATION_ERROR = 'Choose an RGB invoice expiry of 30 minutes or longer.';
export const RGB_COLLECTIBLE_RECEIVE_AMOUNT_ERROR = 'Enter 1 unit to request this collectible.';
const PROXY_V1_SHORT_EXPIRY = { label: '30 min', seconds: 1800 };
const STANDARD_SHORT_EXPIRY = { label: '10 min', seconds: 600 };

export function rgbShortExpiryPreset(proxyV1: boolean) {
  return proxyV1 ? PROXY_V1_SHORT_EXPIRY : STANDARD_SHORT_EXPIRY;
}

export function rgbReceiveExpiry(seconds: number, proxyV1: boolean): number {
  return proxyV1 ? Math.max(seconds, PROXY_V1_SHORT_EXPIRY.seconds) : seconds;
}

export function rgbExpiryPresets(proxyV1: boolean) {
  return [
    rgbShortExpiryPreset(proxyV1),
    { label: '1 hour', seconds: 3600 },
    { label: '1 day', seconds: 86_400 },
    { label: '7 days', seconds: 604_800 },
  ];
}

export const RGB_CONFIRMATION_PRESETS = [1, 3, 6] as const;
