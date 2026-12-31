/**
 * KaleidoSwap Maker v2 HTTP client for mobile (parity with rate-extension/src/background/maker-v2.ts).
 *
 * Pure TypeScript over fetch + @noble/hashes + @noble/curves + @scure/bip32 so it runs
 * natively on React Native (Hermes) without browser WASM.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { secp256k1 } from '@noble/curves/secp256k1';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { decode as decodeBolt11Raw } from 'light-bolt11-decoder';
import { btcNetworkOf, makerSwapTree } from './makerV2Settle';
import type { Network } from './kaleidoPay';

const NEXT_ORIGIN_ALIAS = 'https://maker-next.mutinynet.kaleidoswap.com';
const LEGACY_NEXT_ORIGIN = 'https://maker.signet.kaleidoswap.com';

export const DEFAULT_MAKER_ORIGIN =
  process.env.EXPO_PUBLIC_MUTINYNET_MAKER_ALIASES === '1' ? NEXT_ORIGIN_ALIAS : LEGACY_NEXT_ORIGIN;

export const DEFAULT_MAKER_V2_URL = `${DEFAULT_MAKER_ORIGIN}/v2`;

const SWAPS_STORAGE_KEY = 'rate-maker-v2-swaps:v1';
const KEY_INDEX_STORAGE_KEY = 'rate-maker-v2-key-index:v1';

export type MakerV2SwapKind = 'submarine' | 'reverse';
export type MakerV2Phase = 'pending' | 'ready_to_claim' | 'refundable' | 'settled' | 'failed';

export const SUBMARINE_REFUNDABLE_STATUSES = new Set([
  'swap.expired',
  'invoice.failedToPay',
  'transaction.lockupFailed',
  'transaction.refunded',
]);

export const SUBMARINE_SETTLED_STATUSES = new Set([
  'transaction.claimed',
  'invoice.settled',
]);

export const REVERSE_CLAIMABLE_STATUSES = new Set([
  'transaction.mempool',
  'transaction.confirmed',
]);

export const REVERSE_SETTLED_STATUSES = new Set([
  'invoice.settled',
  'transaction.claimed',
]);

export const REVERSE_FAILED_STATUSES = new Set([
  'swap.expired',
  'transaction.failed',
  'transaction.refunded',
  'invoice.expired',
]);

export function classifyMakerV2Status(kind: MakerV2SwapKind, status: string): MakerV2Phase {
  if (kind === 'reverse') {
    if (REVERSE_SETTLED_STATUSES.has(status)) return 'settled';
    if (REVERSE_CLAIMABLE_STATUSES.has(status)) return 'ready_to_claim';
    if (REVERSE_FAILED_STATUSES.has(status)) return 'failed';
    return 'pending';
  }
  if (SUBMARINE_SETTLED_STATUSES.has(status)) return 'settled';
  if (SUBMARINE_REFUNDABLE_STATUSES.has(status)) return 'refundable';
  if (status === 'transaction.failed' || status === 'invoice.expired') return 'failed';
  return 'pending';
}

export interface MakerV2SubmarineQuote {
  id: string;
  kind: 'submarine';
  makerUrl: string;
  from: string;
  to: string;
  invoice: string;
  address: string;
  expectedAmount: number;
  timeoutBlockHeight: number;
  refundPublicKey: string;
  keyIndex: number;
  status: string;
  createdAt: number;
  /** When its payment was started or handed to the user. Unset: the swap was only agreed, and never paid. */
  startedAt?: number;
  /** The user pays it from another wallet. */
  external?: boolean;
  txid?: string;
  swapTree?: unknown;
  redeemScript?: string;
  /** The maker's key in the lockup (it claims), for rebuilding the swap's script. */
  makerPublicKey?: string;
  network?: Network;
  /** The maker's token for a cooperative refund of this swap. */
  swapAuth?: string;
  /** The refund this wallet signed, kept before it is broadcast so it can be sent again. */
  refundTxid?: string;
  refundHex?: string;
  settleError?: string;
  /** When the refund was seen confirmed: nothing is left to do for this swap. */
  settledAt?: number;
}

export interface MakerV2ReverseQuote {
  id: string;
  kind: 'reverse';
  makerUrl: string;
  from: string;
  to: string;
  invoice: string;
  invoiceAmount: number;
  lockupAddress: string;
  onchainAmount: number;
  timeoutBlockHeight: number;
  claimPublicKey: string;
  preimageHash: string;
  keyIndex: number;
  status: string;
  createdAt: number;
  /** When its payment was started or handed to the user. Unset: the swap was only agreed, and never paid. */
  startedAt?: number;
  /** The user pays it from another wallet. */
  external?: boolean;
  txid?: string;
  swapTree?: unknown;
  redeemScript?: string;
  /** The maker's key in the lockup (it refunds), for rebuilding the swap's script. */
  makerPublicKey?: string;
  network?: Network;
  swapAuth?: string;
  /** Random part of this swap's preimage derivation, so a reinstall can never repeat a preimage. */
  preimageNonce?: string;
  /** The claim this wallet signed, kept before it is broadcast so it can be sent again. */
  claimTxid?: string;
  claimHex?: string;
  /** Set once the network has the claim, and so its preimage. Unset: not known to be public. */
  claimBroadcastAt?: number;
  settleError?: string;
  /** When the claim was seen confirmed: nothing is left to do for this swap. */
  settledAt?: number;
}

export type MakerV2SwapRecord = MakerV2SubmarineQuote | MakerV2ReverseQuote;

export function normalizeMakerV2Url(raw: string): string {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS maker URL without credentials.');
  }
  const clean = url.href.replace(/\/+$/, '');
  return clean.endsWith('/v2') ? clean : `${clean}/v2`;
}

export function resolveDefaultMakerV2Url(network: Network, overrideUrl?: string | null): string | null {
  if (overrideUrl?.trim()) return normalizeMakerV2Url(overrideUrl);
  const envUrl = process.env.EXPO_PUBLIC_MAKER_URL?.trim();
  if (envUrl) return normalizeMakerV2Url(envUrl);
  if (network === 'mutinynet' || network === 'signet') return DEFAULT_MAKER_V2_URL;
  return null;
}

function partnerHeaders(makerV2Url: string): Record<string, string> {
  const key = process.env.EXPO_PUBLIC_SIGNET_PARTNER_API_KEY?.trim();
  if (!key) return {};
  const normalized = makerV2Url.replace(/\/+$/, '');
  if (normalized === `${LEGACY_NEXT_ORIGIN}/v2` || normalized === `${NEXT_ORIGIN_ALIAS}/v2`) {
    return { 'X-Api-Key': key };
  }
  return {};
}

/** Deterministic secp256k1 compressed pubkey for a swap key index, derived from the wallet seed. */
export function deriveSwapPublicKey(mnemonic: string, index: number): string {
  const seed = mnemonicToSeedSync(mnemonic);
  const root = HDKey.fromMasterSeed(seed);
  // Dedicated BIP-44-like swap branch (purpose 9145' for KaleidoSwap v2)
  const child = root.derive(`m/9145'/1'/0'/0/${index}`);
  if (!child.privateKey) throw new Error('Could not derive swap key.');
  return bytesToHex(secp256k1.getPublicKey(child.privateKey, true));
}

/** The private key behind `deriveSwapPublicKey`, for signing this swap's claim or refund. */
export function deriveSwapPrivateKey(mnemonic: string, index: number): string {
  const child = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic)).derive(`m/9145'/1'/0'/0/${index}`);
  if (!child.privateKey) throw new Error('Could not derive swap key.');
  return bytesToHex(child.privateKey);
}

/**
 * Deterministic 32-byte reverse preimage + SHA-256 hash, so a claim can be rebuilt from the seed
 * and the swap's record. The nonce is random per swap: the key counter restarts on a reinstall,
 * and a preimage must never be used for two invoices.
 */
export function deriveReversePreimage(mnemonic: string, index: number, nonce?: string): { preimageHex: string; hashHex: string } {
  const seed = mnemonicToSeedSync(mnemonic);
  const preimage = hmac(sha256, seed, utf8ToBytes(`kaleidoswap-maker-v2-preimage:${index}${nonce ? `:${nonce}` : ''}`));
  return {
    preimageHex: bytesToHex(preimage),
    hashHex: bytesToHex(sha256(preimage)),
  };
}

/** A swap's keys come from the wallet's seed, or the swap could never be claimed or refunded. */
function requireMnemonic(mnemonic: string | null | undefined): string {
  if (!mnemonic?.trim()) throw new Error('Unlock your wallet to start a swap.');
  return mnemonic;
}

/** Which Bitcoin network an address of a lockup is on, for records saved before the network was. */
export function networkOfAddress(address: string): Network | undefined {
  if (address.startsWith('bc1')) return 'mainnet';
  if (address.startsWith('bcrt1')) return 'regtest';
  return address.startsWith('tb1') ? 'mutinynet' : undefined;
}

/**
 * The maker's lockup address must be the one this swap's own keys, hash and timeout produce.
 * Anything else is an output this wallet could not spend: refuse before any money moves.
 */
function assertLockupAddress(tree: Parameters<typeof makerSwapTree>[0], address: string): void {
  if (makerSwapTree(tree).address !== address) {
    throw new Error('The maker returned a lockup address that does not match this swap. Nothing was paid.');
  }
}

/** The whole-satoshi amount of a BOLT11 invoice, or null. */
export function lightningInvoiceSats(invoice: string): number | null {
  try {
    const msat = Number((decodeBolt11Raw(invoice) as any).sections?.find((x: any) => x.name === 'amount')?.value);
    return Number.isSafeInteger(msat) && msat > 0 && msat % 1000 === 0 ? msat / 1000 : null;
  } catch { return null; }
}

/** How far the maker's figure may be from its own published price: 1% plus 100 units. */
const priceSlack = (expected: number) => Math.ceil(expected / 100) + 100;

async function nextKeyIndex(): Promise<number> {
  const raw = await AsyncStorage.getItem(KEY_INDEX_STORAGE_KEY).catch(() => null);
  const next = raw && /^\d+$/.test(raw) ? Number(raw) + 1 : 1;
  await AsyncStorage.setItem(KEY_INDEX_STORAGE_KEY, String(next));
  return next;
}

async function makerPost<T>(makerV2Url: string, path: string, body: Record<string, unknown>, fetcher: typeof fetch = fetch): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetcher(`${makerV2Url}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...partnerHeaders(makerV2Url),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    if (!res.ok) {
      const code = json?.error || json?.message || text || `HTTP ${res.status}`;
      const detail = typeof json?.details === 'string' && json.details && json.details !== code
        ? `${code}: ${json.details}`
        : code;
      throw new Error(`Maker swap rejected: ${detail}`);
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function createMakerV2SubmarineSwap(
  params: {
    makerUrl: string;
    from: string;
    to: string;
    invoice: string;
    /** What the published price asks for this invoice. A maker asking for more is refused. */
    expected: number;
    pairHash?: string;
    mnemonic?: string | null;
    network?: Network;
  },
  fetcher: typeof fetch = fetch,
): Promise<MakerV2SubmarineQuote> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  const mnemonic = requireMnemonic(params.mnemonic);
  const keyIndex = await nextKeyIndex();
  const refundPublicKey = deriveSwapPublicKey(mnemonic, keyIndex);

  const created = await makerPost<Record<string, any>>(
    makerV2Url,
    '/swap/submarine',
    {
      from: params.from,
      to: params.to,
      invoice: params.invoice.trim(),
      refundPublicKey,
      ...(params.pairHash ? { pairHash: params.pairHash } : {}),
    },
    fetcher,
  );

  const id = String(created?.id ?? '');
  const address = String(created?.address ?? '');
  if (!id || !address) {
    throw new Error('The maker response did not include a swap id or lockup address.');
  }
  const asked = Number(created.expectedAmount);
  if (!Number.isSafeInteger(asked) || asked <= 0 || asked > params.expected + priceSlack(params.expected)) {
    throw new Error('The maker asked for more than its published price. Nothing was paid.');
  }
  const network = params.network ?? networkOfAddress(address);
  const makerPublicKey = typeof created.claimPublicKey === 'string' ? created.claimPublicKey : undefined;
  // A bitcoin lockup is checked against the swap's own script. (An RGB lockup carries more than this script.)
  if (params.from === 'BTC') {
    const paymentHash = String((decodeBolt11Raw(params.invoice.trim()) as any).sections?.find((x: any) => x.name === 'payment_hash')?.value ?? '');
    if (!makerPublicKey || !network || !/^[0-9a-f]{64}$/i.test(paymentHash)) throw new Error('The maker response is missing what is needed to check the lockup address. Nothing was paid.');
    assertLockupAddress({ kind: 'submarine', makerPublicKey, ourPublicKey: refundPublicKey, paymentHash, timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0), network: btcNetworkOf(network) }, address);
  }

  const record: MakerV2SubmarineQuote = {
    id,
    kind: 'submarine',
    makerUrl: makerV2Url,
    from: params.from,
    to: params.to,
    invoice: params.invoice.trim(),
    address,
    expectedAmount: asked,
    timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0),
    refundPublicKey,
    keyIndex,
    status: String(created.status ?? 'invoice.set'),
    createdAt: Date.now(),
    ...(created.swapTree ? { swapTree: created.swapTree } : {}),
    ...(typeof created.redeemScript === 'string' ? { redeemScript: created.redeemScript } : {}),
    ...(makerPublicKey ? { makerPublicKey } : {}),
    ...(network ? { network } : {}),
    ...(typeof created.swapAuth === 'string' ? { swapAuth: created.swapAuth } : {}),
  };
  await saveMakerV2Swap(record);
  return record;
}

export async function createMakerV2ReverseSwap(
  params: {
    makerUrl: string;
    from?: string;
    to: string;
    invoiceAmount: number;
    /** What the published price pays for this amount. A maker paying less is refused. */
    expected: number;
    pairHash?: string;
    mnemonic?: string | null;
    network?: Network;
  },
  fetcher: typeof fetch = fetch,
): Promise<MakerV2ReverseQuote> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  if (!Number.isSafeInteger(params.invoiceAmount) || params.invoiceAmount <= 0) {
    throw new Error('Enter a valid whole-satoshi amount.');
  }
  const mnemonic = requireMnemonic(params.mnemonic);
  const keyIndex = await nextKeyIndex();
  const claimPublicKey = deriveSwapPublicKey(mnemonic, keyIndex);
  const preimageNonce = bytesToHex(randomBytes(16));
  const preimage = deriveReversePreimage(mnemonic, keyIndex, preimageNonce);

  const created = await makerPost<Record<string, any>>(
    makerV2Url,
    '/swap/reverse',
    {
      from: params.from ?? 'BTC',
      to: params.to,
      preimageHash: preimage.hashHex,
      claimPublicKey,
      invoiceAmount: params.invoiceAmount,
      ...(params.pairHash ? { pairHash: params.pairHash } : {}),
    },
    fetcher,
  );

  const id = String(created?.id ?? '');
  const invoice = String(created?.invoice ?? '');
  const lockupAddress = String(created?.lockupAddress ?? '');
  if (!id || !invoice || !lockupAddress) {
    throw new Error('The maker response did not include a swap id, invoice, or lockup address.');
  }
  const network = params.network ?? networkOfAddress(lockupAddress);
  const makerPublicKey = typeof created.refundPublicKey === 'string' ? created.refundPublicKey : undefined;
  // The invoice must be locked to this wallet's preimage, and a bitcoin lockup to this swap's own script.
  const invoiceHash = String((decodeBolt11Raw(invoice) as any).sections?.find((x: any) => x.name === 'payment_hash')?.value ?? '');
  if (invoiceHash.toLowerCase() !== preimage.hashHex) throw new Error('The maker returned an invoice for another payment hash. Nothing was paid.');
  if (lightningInvoiceSats(invoice) !== params.invoiceAmount) throw new Error('The maker returned an invoice for another amount. Nothing was paid.');
  const paidOut = Number(created.onchainAmount);
  if (!Number.isSafeInteger(paidOut) || paidOut <= 0 || paidOut < params.expected - priceSlack(params.expected)) {
    throw new Error('The maker offered less than its published price. Nothing was paid.');
  }
  if (params.to === 'BTC') {
    if (!makerPublicKey || !network) throw new Error('The maker response is missing what is needed to check the lockup address. Nothing was paid.');
    assertLockupAddress({ kind: 'reverse', makerPublicKey, ourPublicKey: claimPublicKey, paymentHash: preimage.hashHex, timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0), network: btcNetworkOf(network) }, lockupAddress);
  }

  const record: MakerV2ReverseQuote = {
    id,
    kind: 'reverse',
    makerUrl: makerV2Url,
    from: params.from ?? 'BTC',
    to: params.to,
    invoice,
    invoiceAmount: params.invoiceAmount,
    lockupAddress,
    onchainAmount: paidOut,
    timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0),
    claimPublicKey,
    preimageHash: preimage.hashHex,
    keyIndex,
    status: String(created.status ?? 'swap.created'),
    createdAt: Date.now(),
    ...(created.swapTree ? { swapTree: created.swapTree } : {}),
    ...(typeof created.redeemScript === 'string' ? { redeemScript: created.redeemScript } : {}),
    ...(makerPublicKey ? { makerPublicKey } : {}),
    ...(network ? { network } : {}),
    ...(typeof created.swapAuth === 'string' ? { swapAuth: created.swapAuth } : {}),
    preimageNonce,
  };
  await saveMakerV2Swap(record);
  return record;
}

export async function fetchMakerV2SwapStatus(
  makerUrl: string,
  swapId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ status: string; txid?: string }> {
  const makerV2Url = normalizeMakerV2Url(makerUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetcher(`${makerV2Url}/swap/${encodeURIComponent(swapId)}`, {
      headers: partnerHeaders(makerV2Url),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Maker status unavailable (${res.status}).`);
    const data: any = await res.json();
    const status = String(data?.status ?? 'unknown');
    const txid = typeof data?.transaction?.id === 'string' ? data.transaction.id : undefined;
    return { status, txid };
  } finally {
    clearTimeout(timer);
  }
}

export async function loadMakerV2Swaps(): Promise<MakerV2SwapRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(SWAPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

let writing: Promise<unknown> = Promise.resolve();
/** One change to the saved swaps at a time: two overlapping ones would lose the first. */
function changeSwaps(change: (swaps: MakerV2SwapRecord[]) => MakerV2SwapRecord[]): Promise<void> {
  const run = writing.then(async () => AsyncStorage.setItem(SWAPS_STORAGE_KEY, JSON.stringify(change(await loadMakerV2Swaps()))));
  writing = run.catch(() => undefined);
  return run;
}

const MAX_FINISHED_SWAPS = 50;
/** Paid and still open: forgetting it would lose the way to its claim or refund. */
export const isMakerSwapOpen = (swap: MakerV2SwapRecord): boolean => {
  if (swap.settledAt || (!swap.startedAt && !swap.txid)) return false;
  if (swap.kind === 'submarine' || swap.claimTxid) return true; // until the chain says it is over
  const phase = classifyMakerV2Status(swap.kind, swap.status);
  return phase !== 'failed' && phase !== 'settled';
};

export function saveMakerV2Swap(record: MakerV2SwapRecord): Promise<void> {
  return changeSwaps(existing => [record, ...existing.filter(item => item.id !== record.id)]
    .filter((item, index) => index < MAX_FINISHED_SWAPS || isMakerSwapOpen(item)));
}

export function updateMakerV2SwapStatus(id: string, status: string, txid?: string): Promise<void> {
  return patchMakerV2Swap(id, { status, ...(txid ? { txid } : {}) });
}

/**
 * Fetch the maker's lockup transaction hex for a reverse swap (needed to verify
 * the lockup output before releasing the preimage or building a claim tx).
 */
export async function fetchReverseLockupTx(
  makerUrl: string,
  swapId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ id: string; hex: string; timeoutBlockHeight?: number }> {
  const makerV2Url = normalizeMakerV2Url(makerUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetcher(`${makerV2Url}/swap/reverse/${encodeURIComponent(swapId)}/transaction`, {
      headers: partnerHeaders(makerV2Url),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Lockup transaction unavailable (${res.status}).`);
    const data: any = await res.json();
    if (!data?.id || !data?.hex) throw new Error('Maker returned an incomplete lockup transaction.');
    return {
      id: String(data.id),
      hex: String(data.hex),
      timeoutBlockHeight: typeof data.timeoutBlockHeight === 'number' ? data.timeoutBlockHeight : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Request cooperative claim partial signature from the maker for a Reverse swap
 * once the lockup transaction is verified on-chain.
 */
export async function requestCooperativeReverseClaim(
  params: {
    makerUrl: string;
    swapId: string;
    preimageHex: string;
    pubNonce: string;
    transactionHex: string;
    index?: number;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ pubNonce: string; partialSignature: string }> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  const data = await makerPost<Record<string, any>>(
    makerV2Url,
    `/swap/reverse/${encodeURIComponent(params.swapId)}/claim`,
    {
      preimage: params.preimageHex,
      pubNonce: params.pubNonce,
      transaction: params.transactionHex,
      index: params.index ?? 0,
    },
    fetcher,
  );
  if (!data?.pubNonce || !data?.partialSignature) {
    throw new Error('Maker returned an incomplete cooperative claim signature.');
  }
  return {
    pubNonce: String(data.pubNonce),
    partialSignature: String(data.partialSignature),
  };
}

/**
 * Request cooperative refund partial signature from the maker for a failed/expired Submarine swap.
 */
export async function requestCooperativeSubmarineRefund(
  params: {
    makerUrl: string;
    swapId: string;
    pubNonce: string;
    transactionHex: string;
    index?: number;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ pubNonce: string; partialSignature: string }> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  const data = await makerPost<Record<string, any>>(
    makerV2Url,
    `/swap/submarine/${encodeURIComponent(params.swapId)}/refund`,
    {
      pubNonce: params.pubNonce,
      transaction: params.transactionHex,
      index: params.index ?? 0,
    },
    fetcher,
  );
  if (!data?.pubNonce || !data?.partialSignature) {
    throw new Error('Maker returned an incomplete cooperative refund signature.');
  }
  return {
    pubNonce: String(data.pubNonce),
    partialSignature: String(data.partialSignature),
  };
}

/** Change a saved swap. Fields set to undefined are removed. */
export function patchMakerV2Swap(id: string, patch: Partial<MakerV2SubmarineQuote> & Partial<MakerV2ReverseQuote>): Promise<void> {
  return changeSwaps(current => current.map(item => (item.id === id ? ({ ...item, ...patch } as MakerV2SwapRecord) : item)));
}

export const ESPLORA_BY_NETWORK: Record<Network, string> = {
  mainnet: 'https://blockstream.info/api',
  mutinynet: 'https://mutinynet.com/api',
  signet: 'https://mempool.space/signet/api',
  testnet: 'https://mempool.space/testnet/api',
  regtest: 'http://localhost:3000',
};

/** The current block height, from the wallet's own block explorer. */
export async function blockHeight(network: Network, fetcher: typeof fetch = fetch): Promise<number> {
  const res = await fetcher(`${ESPLORA_BY_NETWORK[network]}/blocks/tip/height`);
  const height = res.ok ? Number(await res.text()) : NaN;
  if (!Number.isSafeInteger(height) || height <= 0) throw new Error('The block explorer returned no block height.');
  return height;
}

/** Broadcast a signed raw Bitcoin transaction hex via Esplora (for claim/refund settlement). */
export async function broadcastBitcoinTx(
  network: Network,
  txHex: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const base = ESPLORA_BY_NETWORK[network];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetcher(`${base}/tx`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: txHex.trim(),
      signal: controller.signal,
    });
    const text = (await res.text()).trim();
    if (!res.ok) throw new Error(`Broadcast failed (${res.status}): ${text}`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Request cooperative refund details from the maker for a failed/expired submarine swap.
 */
export async function fetchSubmarineRefundInfo(
  makerUrl: string,
  swapId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ status: string; txid?: string; refundable: boolean }> {
  const st = await fetchMakerV2SwapStatus(makerUrl, swapId, fetcher);
  return {
    ...st,
    refundable: classifyMakerV2Status('submarine', st.status) === 'refundable',
  };
}

/**
 * Deterministically recover and verify the reverse swap preimage from the wallet seed.
 * Throws if the derived preimage does not hash to the swap's committed `preimageHash`.
 */
export function recoverReversePreimage(mnemonic: string, record: MakerV2ReverseQuote): string {
  const { preimageHex, hashHex } = deriveReversePreimage(mnemonic, record.keyIndex, record.preimageNonce);
  if (hashHex !== record.preimageHash) {
    throw new Error('Derived preimage does not match this swap’s payment hash.');
  }
  return preimageHex;
}

/**
 * Refresh every non-terminal persisted Maker v2 swap (auto-resume on screen focus / app reopen).
 */
export async function resumePendingMakerV2Swaps(fetcher: typeof fetch = fetch): Promise<MakerV2SwapRecord[]> {
  const swaps = await loadMakerV2Swaps();
  const updated: MakerV2SwapRecord[] = [];
  for (const sw of swaps) {
    const phase = classifyMakerV2Status(sw.kind, sw.status);
    if (phase === 'settled' || phase === 'failed') {
      updated.push(sw);
      continue;
    }
    try {
      const res = await fetchMakerV2SwapStatus(sw.makerUrl, sw.id, fetcher);
      const next: MakerV2SwapRecord = { ...sw, status: res.status, ...(res.txid ? { txid: res.txid } : {}) };
      await updateMakerV2SwapStatus(sw.id, res.status, res.txid);
      updated.push(next);
    } catch {
      updated.push(sw);
    }
  }
  return updated;
}
