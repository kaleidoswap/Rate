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
  txid?: string;
  swapTree?: unknown;
  redeemScript?: string;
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
  txid?: string;
  swapTree?: unknown;
  redeemScript?: string;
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

/** Deterministic 32-byte reverse preimage + SHA-256 hash so claims remain recoverable from seed + index. */
export function deriveReversePreimage(mnemonic: string, index: number): { preimageHex: string; hashHex: string } {
  const seed = mnemonicToSeedSync(mnemonic);
  const preimage = hmac(sha256, seed, utf8ToBytes(`kaleidoswap-maker-v2-preimage:${index}`));
  return {
    preimageHex: bytesToHex(preimage),
    hashHex: bytesToHex(sha256(preimage)),
  };
}

/** Fallback ephemeral key/preimage when testing without a mnemonic in memory (e.g. read-only / demo). */
function ephemeralSwapKey(): string {
  return bytesToHex(secp256k1.getPublicKey(randomBytes(32), true));
}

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
    pairHash?: string;
    mnemonic?: string | null;
  },
  fetcher: typeof fetch = fetch,
): Promise<MakerV2SubmarineQuote> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  const keyIndex = await nextKeyIndex();
  const refundPublicKey = params.mnemonic ? deriveSwapPublicKey(params.mnemonic, keyIndex) : ephemeralSwapKey();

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

  const record: MakerV2SubmarineQuote = {
    id,
    kind: 'submarine',
    makerUrl: makerV2Url,
    from: params.from,
    to: params.to,
    invoice: params.invoice.trim(),
    address,
    expectedAmount: Number(created.expectedAmount ?? 0),
    timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0),
    refundPublicKey,
    keyIndex,
    status: String(created.status ?? 'invoice.set'),
    createdAt: Date.now(),
    ...(created.swapTree ? { swapTree: created.swapTree } : {}),
    ...(typeof created.redeemScript === 'string' ? { redeemScript: created.redeemScript } : {}),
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
    pairHash?: string;
    mnemonic?: string | null;
  },
  fetcher: typeof fetch = fetch,
): Promise<MakerV2ReverseQuote> {
  const makerV2Url = normalizeMakerV2Url(params.makerUrl);
  if (!Number.isSafeInteger(params.invoiceAmount) || params.invoiceAmount <= 0) {
    throw new Error('Enter a valid whole-satoshi amount.');
  }
  const keyIndex = await nextKeyIndex();
  const claimPublicKey = params.mnemonic ? deriveSwapPublicKey(params.mnemonic, keyIndex) : ephemeralSwapKey();
  const preimage = params.mnemonic
    ? deriveReversePreimage(params.mnemonic, keyIndex)
    : (() => {
        const raw = randomBytes(32);
        return { preimageHex: bytesToHex(raw), hashHex: bytesToHex(sha256(raw)) };
      })();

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

  const record: MakerV2ReverseQuote = {
    id,
    kind: 'reverse',
    makerUrl: makerV2Url,
    from: params.from ?? 'BTC',
    to: params.to,
    invoice,
    invoiceAmount: params.invoiceAmount,
    lockupAddress,
    onchainAmount: Number(created.onchainAmount ?? 0),
    timeoutBlockHeight: Number(created.timeoutBlockHeight ?? 0),
    claimPublicKey,
    preimageHash: preimage.hashHex,
    keyIndex,
    status: String(created.status ?? 'swap.created'),
    createdAt: Date.now(),
    ...(created.swapTree ? { swapTree: created.swapTree } : {}),
    ...(typeof created.redeemScript === 'string' ? { redeemScript: created.redeemScript } : {}),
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

export async function saveMakerV2Swap(record: MakerV2SwapRecord): Promise<void> {
  const existing = await loadMakerV2Swaps();
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(0, 50);
  await AsyncStorage.setItem(SWAPS_STORAGE_KEY, JSON.stringify(next));
}

export async function updateMakerV2SwapStatus(id: string, status: string, txid?: string): Promise<void> {
  const existing = await loadMakerV2Swaps();
  const next = existing.map((item) =>
    item.id === id ? { ...item, status, ...(txid ? { txid } : {}) } : item,
  );
  await AsyncStorage.setItem(SWAPS_STORAGE_KEY, JSON.stringify(next));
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

const ESPLORA_BY_NETWORK: Record<Network, string> = {
  mainnet: 'https://blockstream.info/api',
  mutinynet: 'https://mutinynet.com/api',
  signet: 'https://mempool.space/signet/api',
  testnet: 'https://mempool.space/testnet/api',
  regtest: 'http://localhost:3000',
};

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
  const { preimageHex, hashHex } = deriveReversePreimage(mnemonic, record.keyIndex);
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

/** Estimate output amount after maker percentage fee (mirrors rate-extension's maker-routes math). */
export function estimateMakerRouteOutput(amount: number, rate: number, feePercent: number): { fee: number; receive: number } {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(rate) || rate <= 0) {
    return { fee: 0, receive: 0 };
  }
  const gross = amount * rate;
  const fee = gross * (feePercent / 100);
  return { fee, receive: Math.max(0, gross - fee) };
}
