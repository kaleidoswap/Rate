import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'

export type SwapAsset = 'BTC' | 'USDT-RGB'

/** The maker's terms for USDT locked in a swap, checked when the swap was created. */
export interface RgbLockTerms {
  assetId: string
  amount: number
  recipientId: string
  /** A u64 as a decimal string. */
  blinding: string
  htlcSat: number
  minConfirmations: number
  claimFeeRate?: number
  cooperativeRefund: boolean
}

/** One swap with the maker. Holds no secret: those are in SecureStore (`SwapSecret`). */
export interface MakerSwap {
  id: string
  /** submarine: on-chain → Lightning. reverse: Lightning → on-chain. */
  kind: 'submarine' | 'reverse'
  asset: SwapAsset
  network: string
  makerUrl: string
  invoice: string
  invoiceSat: number
  /** What is locked on chain, in the asset's smallest unit. */
  amount: number
  /** reverse, bitcoin: what reaches this wallet after the claim's network fee. An estimate until the claim is signed. */
  arrives?: number
  address: string
  timeoutHeight: number
  /** submarine: about when `timeoutHeight` comes, while a failed swap waits for it. */
  refundAt?: number
  keyIndex: number
  /** The maker's create response, as `encodeResponse` writes it. */
  response: string
  rgb?: RgbLockTerms
  /** reverse: the claim preimage is derived from the seed and this nonce. */
  preimageNonce?: string
  preimageHash?: string
  createdAt: number
  status: string
  /** The other half of an on-chain to on-chain swap. */
  pairedWith?: string
  /** The half that is paid: what the whole swap costs, in sats, as shown when it was reviewed. */
  costSat?: number
  /** reverse: this wallet was asked to pay the invoice. */
  paidAt?: number
  /**
   * The Lightning side is this wallet's Arkade account (services/arkadeSwaps.ts): reverse, `attemptId`
   * paid `sats` in all; submarine, `rfqId` receives them.
   */
  arkade?: { sats: number; attemptId?: string; rfqId?: string; arrivedAt?: number; returnedAt?: number }
  /** submarine: the lock send started; without `lockTxid` its outcome is unknown. */
  fundingStartedAt?: number
  lockTxid?: string
  lockConfirmations?: number
  lockPostedAt?: number
  lockPostAttempts?: number
  lockPostNextAt?: number
  lockAcceptedAt?: number
  /** The maker spent the lock. submarine: it paid the invoice. reverse: it took its side back. */
  lockTakenAt?: number
  payoutAddress?: string
  /** The claim (reverse) or refund (submarine) of this wallet. */
  settleTxid?: string
  settleBroadcastAt?: number
  settleRecordedAt?: number
  settledAt?: number
  /** submarine: the send never reached the chain before the timeout. */
  closedAt?: number
  lastError?: string
}

export type SwapSecret = 'auth' | 'settleTx'

const listKey = (walletId: number) => `rate-maker-swaps:v1:${walletId}`
const indexKey = (walletId: number) => `rate-maker-swaps:next-key:v1:${walletId}`
const secretKey = (id: string, name: SwapSecret) => `rate.makerswap.${name}.${id.replace(/[^A-Za-z0-9._-]/g, '_')}`

// Reads and writes of the list run one at a time, so no update is lost.
let turn: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work)
  turn = run.catch(() => undefined)
  return run
}

async function read(walletId: number): Promise<MakerSwap[]> {
  const raw = await AsyncStorage.getItem(listKey(walletId))
  if (!raw) return []
  const swaps: unknown = JSON.parse(raw)
  if (!Array.isArray(swaps)) throw new Error('The saved swaps could not be read.')
  return swaps as MakerSwap[]
}

/** Newest first. */
export function listSwaps(walletId: number): Promise<MakerSwap[]> {
  return inTurn(() => read(walletId))
}

export async function getSwap(walletId: number, id: string): Promise<MakerSwap> {
  const swap = (await listSwaps(walletId)).find((s) => s.id === id)
  if (!swap) throw new Error('This swap is not in the active wallet.')
  return swap
}

export function addSwap(walletId: number, swap: MakerSwap): Promise<void> {
  return inTurn(async () => {
    const swaps = await read(walletId)
    if (swaps.some((s) => s.id === swap.id)) throw new Error('The maker reused a swap id. Try again.')
    await AsyncStorage.setItem(listKey(walletId), JSON.stringify([swap, ...swaps]))
  })
}

/** A function patch sees the swap as it is saved and may throw to refuse the change. */
export function updateSwap(walletId: number, id: string, patch: Partial<MakerSwap> | ((swap: MakerSwap) => Partial<MakerSwap>)): Promise<MakerSwap> {
  return inTurn(async () => {
    const swaps = await read(walletId)
    const at = swaps.findIndex((s) => s.id === id)
    if (at < 0) throw new Error('This swap is not in the active wallet.')
    swaps[at] = { ...swaps[at], ...(typeof patch === 'function' ? patch(swaps[at]) : patch) }
    await AsyncStorage.setItem(listKey(walletId), JSON.stringify(swaps))
    return swaps[at]
  })
}

/** The stored key counter, or null on a wallet that never made a swap here. */
export async function storedKeyIndex(walletId: number): Promise<number | null> {
  const raw = await AsyncStorage.getItem(indexKey(walletId))
  return raw && /^\d+$/.test(raw) ? Number(raw) : null
}

/** Takes the next key index, never below `floor`, and burns it before returning. */
export function takeKeyIndex(walletId: number, floor: number): Promise<number> {
  return inTurn(async () => {
    const used = (await read(walletId)).reduce((max, s) => Math.max(max, s.keyIndex), -1)
    const index = Math.max((await storedKeyIndex(walletId)) ?? 0, floor, used + 1)
    if (index > 2 ** 31 - 1) throw new Error('This wallet has no swap keys left.')
    await AsyncStorage.setItem(indexKey(walletId), String(index + 1))
    return index
  })
}

export function putSecret(id: string, name: SwapSecret, value: string): Promise<void> {
  return SecureStore.setItemAsync(secretKey(id, name), value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
}

export function readSecret(id: string, name: SwapSecret): Promise<string | null> {
  return SecureStore.getItemAsync(secretKey(id, name))
}

/** JSON that keeps the SDK's 64-bit integers. */
export function encodeResponse(value: unknown): string {
  return JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? { $bigint: v.toString() } : v))
}

export function decodeResponse<T>(raw: string): T {
  return JSON.parse(raw, (_, v) => (v && typeof v === 'object' && typeof v.$bigint === 'string' ? BigInt(v.$bigint) : v)) as T
}
