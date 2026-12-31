/**
 * What this wallet accepts from a maker. A create response is the maker's word:
 * everything the wallet pays or receives is checked here against the invoice,
 * the published price and limits of its own.
 */
import { decode } from 'light-bolt11-decoder'
import { MAX_SWAP_SAT } from '../makerPairs'
import type { RgbLockTerms, SwapAsset } from './store'

const MAX_FEE_BPS = 500
const MAX_PARTNER_FEE_BPS = 1_000
const FLAT_FEE_SAT = 2_000
/** Bitcoin the wallet puts next to USDT it locks; it pays the refund's fee. */
export const MAX_HTLC_SAT = 5_000
const U64_MAX = 18_446_744_073_709_551_615n

export interface PairTerms {
  hash: string
  /** submarine: sats per unit locked. reverse: units per sat. */
  rate: number
  min: number
  max: number
  feePercent: number
  partnerFeeBps: number
  /** submarine: sats. reverse: units of the locked asset. */
  networkFee: number
}

export type PairPrice = Pick<PairTerms, 'rate' | 'feePercent' | 'networkFee'>

interface SdkPair {
  hash: string
  rate: number
  limits: { minimal: bigint; maximal: bigint }
  fees: { percentage: number; minerFees: bigint | { lockup: bigint }; partnerPercentage?: number }
}

export function pairTerms(pair: SdkPair | undefined): PairTerms {
  if (!pair) throw new Error('KaleidoSwap cannot take this swap right now. Try again in a minute.')
  const { minerFees, percentage, partnerPercentage } = pair.fees
  const terms: PairTerms = {
    hash: pair.hash,
    rate: pair.rate,
    min: Number(pair.limits.minimal),
    max: Number(pair.limits.maximal),
    feePercent: percentage,
    partnerFeeBps: partnerPercentage && partnerPercentage > 0 ? Math.round(partnerPercentage * 100) : 0,
    networkFee: Number(typeof minerFees === 'bigint' ? minerFees : minerFees.lockup),
  }
  if (!terms.hash || !(terms.rate > 0) || !Number.isFinite(terms.rate) || !(terms.networkFee >= 0) || !(terms.feePercent >= 0)) {
    throw new Error('The maker published an unusable price.')
  }
  return terms
}

const maxFee = (partnerFeeBps: number) => (MAX_FEE_BPS + Math.min(Math.max(partnerFeeBps, 0), MAX_PARTNER_FEE_BPS)) / 10_000

export interface Invoice { sats: number; paymentHash: string }

/** A BOLT11 invoice of the swap's network with an amount in whole sats. */
export function readInvoice(invoice: string, network: string): Invoice {
  const prefix = /^ln(bcrt|tbs|bc|tb|sb)(?=\d)/i.exec(invoice)?.[1]?.toLowerCase()
  if (!prefix) throw new Error('Use a Lightning invoice that includes an amount.')
  if (prefix !== (network === 'mainnet' ? 'bc' : 'tbs')) throw new Error('This Lightning invoice is for another network.')
  let sections: { name: string; value?: unknown }[]
  try {
    sections = decode(invoice).sections as { name: string; value?: unknown }[]
  } catch {
    throw new Error('This Lightning invoice could not be read.')
  }
  const value = (name: string) => String(sections.find((s) => s.name === name)?.value ?? '')
  const msat = value('amount')
  const paymentHash = value('payment_hash').toLowerCase()
  if (!/^\d+$/.test(msat) || !/^[0-9a-f]{64}$/.test(paymentHash)) throw new Error('This Lightning invoice could not be read.')
  const sats = Number(msat) / 1000
  if (!Number.isSafeInteger(sats) || sats <= 0) throw new Error('Use a Lightning invoice for a whole number of sats.')
  return { sats, paymentHash }
}

/** About what a submarine swap locks for an invoice of `sats`. */
export function expectedLock(sats: number, pair: PairPrice): number {
  return Math.ceil((sats + Math.ceil((sats * pair.feePercent) / 100) + pair.networkFee) / pair.rate)
}

/** About what a reverse swap locks for a payment of `sats`. */
export function expectedPayout(sats: number, pair: PairPrice): number {
  return Math.max(0, Math.floor(sats * pair.rate * (1 - pair.feePercent / 100)) - pair.networkFee)
}

function checkSwapSize(sats: number): void {
  if (sats > MAX_SWAP_SAT) throw new Error(`Swaps are limited to ${MAX_SWAP_SAT.toLocaleString('en-US')} sats for now.`)
}

/** Refuses to lock more than the invoice, the published price and a fee ceiling justify. */
export function checkSubmarineLock(amount: number, sats: number, pair: PairTerms): void {
  checkSwapSize(sats)
  const ceiling = Math.ceil((Math.floor(sats * (1 + maxFee(pair.partnerFeeBps))) + FLAT_FEE_SAT) / pair.rate)
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > ceiling) {
    throw new Error('The maker asked for more than its published price. The swap was not started.')
  }
}

/** Refuses a payout below the published price less a fee ceiling. */
export function checkReversePayout(amount: number, sats: number, pair: PairTerms, asset: SwapAsset): void {
  checkSwapSize(sats)
  const gross = sats * pair.rate
  const networkFee = asset === 'BTC' ? FLAT_FEE_SAT + pair.networkFee : pair.networkFee
  const floor = Math.floor(gross * (1 - maxFee(pair.partnerFeeBps))) - networkFee
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount < floor || amount > Math.ceil(gross)) {
    throw new Error('The maker offered less than its published price. The swap was not started.')
  }
}

/** Size of a claim of bitcoin from its lock. */
const BTC_CLAIM_VBYTES = 112
/** What collecting bitcoin from a swap costs at `feeRate` sat/vB. */
export const btcClaimFee = (feeRate: number): number => Math.ceil(BTC_CLAIM_VBYTES * feeRate)

/** Size of a claim that pays its fee from the lock, and the least its USDT output may hold. */
const CLAIM_VBYTES = 200
const MIN_COLORED_SAT = 546

/** What a USDT claim pays per vbyte: the network's rate, as far as the lock can fund it, never below the agreed one. */
export function claimFeeRate({ htlcSat, claimFeeRate: agreed }: RgbLockTerms, networkRate: number): number {
  return Math.max(agreed ?? 1, Math.min(networkRate, fundedRate(htlcSat)))
}

/** The least a USDT refund must be able to pay per vbyte for a swap to start. */
const MIN_REFUND_RATE = 2

const fundedRate = (htlcSat: number): number => Math.floor((htlcSat - MIN_COLORED_SAT) / CLAIM_VBYTES)

/** What a USDT refund pays per vbyte. It has no deadline and shows no secret, so it goes out at what the lock can fund. */
export function refundFeeRate(htlcSat: number, networkRate: number): number {
  return Math.max(1, Math.min(networkRate, fundedRate(htlcSat)))
}

/** Refuses to lock USDT next to too little bitcoin to ever take it back. */
export function checkRefundable({ htlcSat }: RgbLockTerms): void {
  if (fundedRate(htlcSat) < MIN_REFUND_RATE) throw new Error('The maker left too little bitcoin to refund the USDT. The swap was not started.')
}

interface SdkRgbLock {
  assetId: string
  amount: bigint
  recipientId: string
  blinding: string
  htlcSat: bigint
  claimFeeRate?: bigint
  minConfirmations: number
  cooperativeRefund?: string
}

/** The USDT half of a create response, held to the pinned contract and the quoted amount. */
export function rgbTerms(lock: SdkRgbLock | undefined, contractId: string, amount: number, maxHtlcSat: number): RgbLockTerms {
  if (!lock || lock.assetId !== contractId) throw new Error('The maker offered a different asset than USDT. The swap was not started.')
  const terms: RgbLockTerms = {
    assetId: lock.assetId,
    amount: Number(lock.amount),
    recipientId: lock.recipientId,
    blinding: lock.blinding,
    htlcSat: Number(lock.htlcSat),
    minConfirmations: Math.max(1, lock.minConfirmations),
    ...(lock.claimFeeRate !== undefined ? { claimFeeRate: Number(lock.claimFeeRate) } : {}),
    cooperativeRefund: !!lock.cooperativeRefund,
  }
  if (terms.amount !== amount || !terms.recipientId || !/^\d{1,20}$/.test(terms.blinding) || BigInt(terms.blinding) > U64_MAX
    || (terms.claimFeeRate !== undefined && !(Number.isSafeInteger(terms.claimFeeRate) && terms.claimFeeRate > 0))
    || !Number.isSafeInteger(terms.htlcSat) || terms.htlcSat <= 0 || terms.htlcSat > maxHtlcSat) {
    throw new Error('The maker sent unusable USDT terms. The swap was not started.')
  }
  return terms
}
