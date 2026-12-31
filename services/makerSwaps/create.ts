import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { mnemonicToSeedSync } from '@scure/bip39'
import { normalizeMakerV2Url } from '../makerUrl'
import { masterKey, sdkChain, type SwapContext } from './context'
import {
  addSwap, decodeResponse, encodeResponse, getSwap, putSecret, readSecret, storedKeyIndex, takeKeyIndex, updateSwap, type MakerSwap, type SwapAsset,
} from './store'
import { swapErrorText, type SwapSdk } from './sdk'
import { btcClaimFee, checkRefundable, checkReversePayout, claimFeeRate, checkSubmarineLock, expectedLock, MAX_HTLC_SAT, pairTerms, readInvoice, rgbTerms, type PairTerms } from './terms'

/** Blocks a reverse swap must leave for the lock to confirm and the claim to go out. */
const MIN_CLAIM_BLOCKS = 12
/** The largest key index jump a maker's answer may cause. */
const MAX_INDEX_GAP = 100_000

const currency = (ctx: SwapContext, asset: SwapAsset) => (asset === 'BTC' ? ctx.sdk.Currency.Btc : ctx.sdk.Currency.UsdtRgb)

function usdtContract(ctx: SwapContext, asset: SwapAsset): string | undefined {
  if (asset === 'BTC') return undefined
  if (!ctx.usdt || !ctx.rgb.supportsHtlc()) throw new Error('Update the app to swap USDT on RGB.')
  return ctx.usdt
}

/**
 * A swap key never used before. A wallet with no local counter (a reinstall)
 * asks the maker which keys its seed already used, and stops if it can't tell.
 */
async function nextKeyIndex(ctx: SwapContext, client: SwapSdk.SwapClientInterface, master: SwapSdk.SwapMasterKeyInterface): Promise<number> {
  let floor = 0
  if ((await storedKeyIndex(ctx.walletId)) === null) {
    floor = Number((await client.swapRestoreIndex(master.masterXpub(), 'm', undefined)).index) + 1
    if (!Number.isSafeInteger(floor) || floor < 0 || floor > MAX_INDEX_GAP) throw new Error('The maker sent an unusable answer about this wallet’s earlier swaps.')
  }
  return takeKeyIndex(ctx.walletId, floor)
}

/** Unique per swap whatever the key index: a preimage used twice could pay the maker twice. */
export function reversePreimage(mnemonic: string, nonceHex: string): Uint8Array {
  const key = hmac(sha256, utf8ToBytes('kaleidoswap/maker-v2/reverse-preimage/v1'), mnemonicToSeedSync(mnemonic))
  return hmac(sha256, key, hexToBytes(nonceHex))
}

export async function submarineTerms(ctx: SwapContext, makerUrl: string, asset: SwapAsset): Promise<PairTerms> {
  const { pairs } = await ctx.client(makerUrl).getSubmarinePairs()
  return pairTerms(pairs.get(asset)?.get('BTC'))
}

export async function reverseTerms(ctx: SwapContext, makerUrl: string, asset: SwapAsset): Promise<PairTerms> {
  const { pairs } = await ctx.client(makerUrl).getReversePairs()
  return pairTerms(pairs.get('BTC')?.get(asset))
}

/** The swap is saved, and its credential with it, before anything can be paid. */
async function save(ctx: SwapContext, swap: MakerSwap, auth: string | undefined): Promise<MakerSwap> {
  if (auth) await putSecret(swap.id, 'auth', auth)
  else if (swap.rgb) throw new Error('The maker sent no credential for this swap. The swap was not started.')
  await addSwap(ctx.walletId, swap)
  return swap
}

/** On-chain BTC or USDT → Lightning. Nothing moves until `fundSubmarine`. */
export async function createSubmarine(ctx: SwapContext, params: { makerUrl: string; asset: SwapAsset; invoice: string }): Promise<MakerSwap> {
  const makerUrl = normalizeMakerV2Url(params.makerUrl)
  const invoice = params.invoice.trim()
  const { sats, paymentHash } = readInvoice(invoice, ctx.network)
  const contract = usdtContract(ctx, params.asset)
  const client = ctx.client(makerUrl)
  const pair = await submarineTerms(ctx, makerUrl, params.asset)
  const about = expectedLock(sats, pair)
  if (about < pair.min || about > pair.max) throw new Error('This amount is outside the maker’s limits.')

  const master = masterKey(ctx)
  const keyIndex = await nextKeyIndex(ctx, client, master)
  const chain = sdkChain(ctx)
  const { swapAuth, ...created } = await client.createSwap({
    from: chain, to: chain,
    fromCurrency: currency(ctx, params.asset), toCurrency: ctx.sdk.Currency.Btc,
    invoice, refundPublicKey: master.deriveSwapKey(BigInt(keyIndex)).public_(),
    pairHash: pair.hash, referralId: undefined, lusdtAssetId: undefined,
    rgbContractId: contract, rgbMaxHtlcSat: contract ? BigInt(MAX_HTLC_SAT) : undefined,
  })
  // The SDK has rebuilt the script: the address, the hash and the RGB recipient are this swap's.
  const amount = Number(created.expectedAmount)
  checkSubmarineLock(amount, sats, pair)
  ctx.sdk.validateSubmarineRefundTimeout({ ...created, swapAuth: undefined }, chain, await ctx.esplora.tip())
  const rgb = contract ? rgbTerms(created.rgb, contract, amount, MAX_HTLC_SAT) : undefined
  if (rgb) checkRefundable(rgb)
  return save(ctx, {
    id: created.id, kind: 'submarine', asset: params.asset, network: ctx.network, makerUrl, invoice, invoiceSat: sats,
    amount, address: created.address, timeoutHeight: Number(created.timeoutBlockHeight), keyIndex,
    response: encodeResponse(created), preimageHash: paymentHash, createdAt: Date.now(), status: 'swap.created',
    ...(rgb ? { rgb } : {}),
  }, swapAuth)
}

/** Lightning → on-chain BTC or USDT. The returned swap's invoice is what to pay. */
export async function createReverse(ctx: SwapContext, params: { makerUrl: string; asset: SwapAsset; sats: number }): Promise<MakerSwap> {
  const makerUrl = normalizeMakerV2Url(params.makerUrl)
  const { sats } = params
  if (!Number.isSafeInteger(sats) || sats <= 0) throw new Error('Enter a whole number of sats.')
  const contract = usdtContract(ctx, params.asset)
  const client = ctx.client(makerUrl)
  const pair = await reverseTerms(ctx, makerUrl, params.asset)
  if (sats < pair.min || sats > pair.max) throw new Error('This amount is outside the maker’s limits.')

  const master = masterKey(ctx)
  const keyIndex = await nextKeyIndex(ctx, client, master)
  const preimageNonce = bytesToHex(randomBytes(32))
  const preimageHash = bytesToHex(sha256(reversePreimage(ctx.mnemonic, preimageNonce)))
  const chain = sdkChain(ctx)
  const { swapAuth, ...created } = await client.createReverseSwap({
    from: chain, to: chain,
    fromCurrency: ctx.sdk.Currency.Btc, toCurrency: currency(ctx, params.asset),
    preimageHash, claimPublicKey: master.deriveSwapKey(BigInt(keyIndex)).public_(),
    invoiceAmount: BigInt(sats), onchainAmount: undefined, pairHash: pair.hash,
    description: undefined, descriptionHash: undefined, address: undefined, addressSignature: undefined,
    referralId: undefined, lusdtAssetId: undefined, rgbContractId: contract,
  })
  const invoice = readInvoice(created.invoice ?? '', ctx.network)
  if (invoice.sats !== sats || invoice.paymentHash !== preimageHash) throw new Error('The maker sent an invoice for another payment. The swap was not started.')
  const amount = Number(created.onchainAmount)
  checkReversePayout(amount, sats, pair, params.asset)
  ctx.sdk.validateReverseTimeoutHeadroom({ ...created, swapAuth: undefined }, await ctx.esplora.tip(), MIN_CLAIM_BLOCKS)
  // The maker pays for this output, so its size is not this wallet's to cap. It pays the claim's fee, so it can be too small.
  const rgb = contract ? rgbTerms(created.rgb, contract, amount, Number.MAX_SAFE_INTEGER) : undefined
  const floor = rgb ? await ctx.esplora.claimFloor(created.timeoutBlockHeight - await ctx.esplora.tip()) : 0
  if (rgb && claimFeeRate(rgb, floor) < floor) throw new Error('The maker left too little bitcoin to collect the USDT at today’s network fee. The swap was not started.')
  return save(ctx, {
    id: created.id, kind: 'reverse', asset: params.asset, network: ctx.network, makerUrl, invoice: created.invoice!, invoiceSat: sats,
    amount, ...(rgb ? {} : { arrives: Math.max(0, amount - btcClaimFee(await ctx.esplora.feeRate())) }), address: created.lockupAddress, timeoutHeight: created.timeoutBlockHeight, keyIndex,
    response: encodeResponse(created), preimageNonce, preimageHash, createdAt: Date.now(), status: 'swap.created',
    ...(rgb ? { rgb } : {}),
  }, swapAuth)
}

/** The maker must accept this wallet's USDT consignment, or the lock could only be refunded. */
async function checkMakerTakesLock(swap: MakerSwap, auth: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    // An empty consignment is refused as invalid by a maker that takes them; nothing is stored.
    const res = await fetch(`${swap.makerUrl}/swap/submarine/${encodeURIComponent(swap.id)}/rgb-lock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Swap-Auth': auth },
      body: JSON.stringify({ consignment: '', txid: '', vout: 0 }), signal: controller.signal,
    })
    const body = res.status === 400 ? await res.json().catch(() => null) as { error?: string } | null : null
    if (body?.error !== 'invalid_rgb_lock') throw new Error()
  } catch {
    throw new Error('The maker cannot take USDT for this swap right now. Nothing was sent.')
  } finally {
    clearTimeout(timer)
  }
}

function notYetPaid(swap: MakerSwap): void {
  if (swap.fundingStartedAt || swap.lockTxid) throw new Error('This swap was already paid.')
}

/** Sends what the swap asks for from this wallet. Runs at most once per swap. */
export async function fundSubmarine(ctx: SwapContext, id: string): Promise<MakerSwap> {
  const swap = await getSwap(ctx.walletId, id)
  if (swap.kind !== 'submarine') throw new Error('This swap is paid over Lightning.')
  if (swap.network !== ctx.network) throw new Error('Switch the RGB wallet back to this swap’s network.')
  notYetPaid(swap)
  ctx.sdk.validateSubmarineRefundTimeout(decodeResponse<SwapSdk.CreateSubmarineResponse>(swap.response), sdkChain(ctx), await ctx.esplora.tip())
  const { status } = await ctx.client(swap.makerUrl).getSwap(id)
  if (status !== 'swap.created' && status !== 'invoice.set') throw new Error('The maker closed this swap. Nothing was sent.')
  const feeRate = await ctx.esplora.feeRate()
  if (swap.rgb) await checkMakerTakesLock(swap, (await readSecret(id, 'auth')) ?? '')

  // Checked again as it is written: of two calls at once, only one may send.
  await updateSwap(ctx.walletId, id, (saved) => { notYetPaid(saved); return { fundingStartedAt: Date.now(), lastError: undefined } })
  try {
    const lockTxid = swap.rgb
      ? await ctx.rgb.lockHtlc({ ...swap.rgb, feeRate })
      : await ctx.rgb.sendTransaction({ to: swap.address, value: swap.amount, feeRate })
    return await updateSwap(ctx.walletId, id, { lockTxid })
  } catch (error) {
    // Only a refusal that can't have sent anything reopens the swap; otherwise the chain decides.
    const message = swapErrorText(error)
    if (/insufficient|not enough bitcoin/i.test(`${(error as { code?: string })?.code ?? ''} ${message}`)) {
      await updateSwap(ctx.walletId, id, { fundingStartedAt: undefined })
    }
    throw error
  }
}
