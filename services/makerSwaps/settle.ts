import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { paidOut, RefusedTransaction, spentOutpoints, type EsploraTx } from './chain'
import { masterKey, sdkChain, sdkNetwork, type SwapContext } from './context'
import { reversePreimage } from './create'
import { isSwapDone, MAKER_FAILED } from './phase'
import { swapErrorText, type SwapSdk } from './sdk'
import { claimFeeRate, refundFeeRate } from './terms'
import { decodeResponse, getSwap, putSecret, readSecret, updateSwap, type MakerSwap } from './store'

/** A claim shows the preimage, so the lock must be past any likely reorganisation. */
const CLAIM_CONFIRMATIONS = 3
/** No claim starts this close to the block from which the maker can take its lock back. */
const CLAIM_MARGIN_BLOCKS = 6
/** How long past the timeout a payment whose transaction was never found is still looked for: about a week. */
const LOST_LOCK_BLOCKS = 1_008
const REPOST_BASE_MS = 30_000
const REPOST_MAX_MS = 30 * 60_000

interface Lock { txid: string; vout: number; hex: string; confirmations: number }

/** The swap's output in `txid`, holding exactly what was agreed, or null while the indexer lacks it. */
async function findLock(ctx: SwapContext, swap: MakerSwap, txid: string, tip: number): Promise<Lock | null> {
  const tx: EsploraTx | null = await ctx.esplora.tx(txid)
  if (!tx) return null
  const sats = swap.rgb ? swap.rgb.htlcSat : swap.amount
  const vout = (tx.vout ?? []).findIndex((o) => o.scriptpubkey_address === swap.address && o.value === sats)
  if (vout < 0) throw new Error('The transaction for this swap does not hold the agreed amount.')
  const height = tx.status?.confirmed ? tx.status.block_height : undefined
  return { txid, vout, hex: await ctx.esplora.txHex(txid), confirmations: height ? Math.max(0, tip - height + 1) : 0 }
}

/** Takes the lock's USDT into the RGB wallet's view. False while it needs more confirmations. */
async function acceptLock(ctx: SwapContext, swap: MakerSwap, lock: Lock, consignment: () => Promise<string>): Promise<boolean> {
  const { rgb } = swap
  if (!rgb || swap.lockAcceptedAt) return true
  const accepted = await ctx.rgb.acceptHtlcLock({
    consignment: await consignment(), txid: lock.txid, vout: lock.vout, recipientId: rgb.recipientId, blinding: rgb.blinding,
    minConfirmations: rgb.minConfirmations, assetId: rgb.assetId, assetSchema: 'BFA', amount: rgb.amount,
  })
  if (accepted) await updateSwap(ctx.walletId, swap.id, { lockAcceptedAt: Date.now() })
  return accepted
}

async function payoutAddress(ctx: SwapContext, swap: MakerSwap): Promise<string> {
  if (swap.payoutAddress) return swap.payoutAddress
  const address = swap.rgb ? await ctx.rgb.htlcPayoutAddress(swap.rgb.assetId) : await ctx.rgb.getAddress()
  await updateSwap(ctx.walletId, swap.id, { payoutAddress: address })
  return address
}

function chainClient(ctx: SwapContext): SwapSdk.ChainClientInterface {
  return new ctx.sdk.ChainClient({
    network: sdkNetwork(ctx),
    bitcoin: ctx.sdk.ClientConnection.Esplora.new({ url: ctx.esplora.url, timeout: 20n }),
    liquid: undefined,
  })
}

/** Saves the signed transaction, then sends it: a restart repeats the same one, never another. */
async function send(ctx: SwapContext, swap: MakerSwap, tx: SwapSdk.BtcLikeTransactionInterface, lock: Lock, operation?: { operationId: string; txid: string }): Promise<void> {
  const txid = tx.txid()
  const hex = tx.hex()
  const spends = spentOutpoints(hex)
  if (spends.length !== 1 || spends[0] !== `${lock.txid}:${lock.vout}` || (operation && operation.txid !== txid)) {
    throw new Error('The swap transaction does not spend this swap’s lock. It was not sent.')
  }
  await putSecret(swap.id, 'settleTx', hex)
  await updateSwap(ctx.walletId, swap.id, {
    settleTxid: txid, settleBroadcastAt: undefined, ...(swap.kind === 'reverse' && !swap.rgb ? { arrives: paidOut(hex) } : {}),
  })
  await followSettlement(ctx, swap.id)
}

/** Sends (again) and follows this wallet's own claim or refund until it confirms. */
async function followSettlement(ctx: SwapContext, id: string): Promise<void> {
  let swap = await getSwap(ctx.walletId, id)
  const txid = swap.settleTxid!
  let onChain = await ctx.esplora.tx(txid)
  if (!onChain) {
    const hex = await readSecret(id, 'settleTx')
    if (!hex) throw new Error('The signed transaction of this swap is missing from this phone.')
    const [lockTxid, vout] = spentOutpoints(hex)[0].split(':')
    const other = await ctx.esplora.spender(lockTxid, Number(vout))
    if (other && other.txid !== txid) {
      if (!other.confirmed) throw new Error('The maker is spending this swap’s lock. Waiting for the network to confirm it.')
      await updateSwap(ctx.walletId, id, { lockTakenAt: Date.now(), settleTxid: undefined })
      return
    }
    if (swap.kind === 'reverse' && !swap.settleBroadcastAt) await checkClaimable(ctx, swap)
    if (swap.rgb) {
      const operation = await ctx.rgb.htlcOperation(txid)
      if (operation?.broadcast === 'NOT_ATTEMPTED') await ctx.rgb.markHtlcBroadcast(operation.operationId)
    }
    await ctx.esplora.broadcast(hex, txid).catch(async (error) => {
      // From here holding a claim back protects nothing: it is sent until the lock is spent.
      if (error instanceof RefusedTransaction) await updateSwap(ctx.walletId, id, { settleBroadcastAt: Date.now() })
      throw error
    })
    onChain = await ctx.esplora.tx(txid)
  }
  if (!swap.settleBroadcastAt) swap = await updateSwap(ctx.walletId, id, { settleBroadcastAt: Date.now() })
  if (swap.rgb && !swap.settleRecordedAt) {
    await ctx.rgb.finishHtlcSpend(txid, swap.rgb.assetId)
    swap = await updateSwap(ctx.walletId, id, { settleRecordedAt: Date.now() })
  }
  if (onChain?.status?.confirmed) await updateSwap(ctx.walletId, id, { settledAt: Date.now() })
}

async function checkClaimable(ctx: SwapContext, swap: MakerSwap): Promise<void> {
  if ((await ctx.esplora.tip()) + CLAIM_MARGIN_BLOCKS >= swap.timeoutHeight) {
    throw new Error('It is too late to claim this swap safely. The Lightning payment returns to the sender.')
  }
}

/** Colors, signs and sends a USDT spend that moves the whole lock to this wallet. */
async function spendUsdt(
  ctx: SwapContext, swap: MakerSwap, lock: Lock, spend: SwapSdk.PreparedRgbSpendInterface,
  finalize: (colored: SwapSdk.ColoredRgbPsbt) => Promise<SwapSdk.FinalizedRgbSpend> | SwapSdk.FinalizedRgbSpend,
): Promise<void> {
  const rgb = swap.rgb!
  const template = spend.template()
  if (template.assetId !== rgb.assetId || Number(template.amount) !== rgb.amount || template.swapOutpoint !== `${lock.txid}:${lock.vout}`) {
    throw new Error('The swap transaction does not match this swap.')
  }
  const operation = await ctx.rgb.prepareHtlcSpend({
    psbt: template.psbt, assetId: rgb.assetId, outputIndex: template.paymentOutputIndex, amount: rgb.amount, txid: lock.txid, vout: lock.vout,
  })
  let tx: SwapSdk.BtcLikeTransactionInterface | undefined
  try {
    tx = (await finalize({
      psbt: operation.coloredPsbt,
      allocations: [{ assetId: rgb.assetId, vout: template.paymentOutputIndex, amount: BigInt(rgb.amount) }],
    })).transaction
    if (!tx) throw new Error('The swap transaction could not be completed.')
  } catch (error) {
    await ctx.rgb.abortHtlcSpend(operation.operationId)
    throw error
  }
  await send(ctx, swap, tx, lock, operation)
}

async function claim(ctx: SwapContext, swap: MakerSwap, tip: number): Promise<void> {
  const client = ctx.client(swap.makerUrl)
  let lockTxid = swap.lockTxid
  if (!lockTxid) {
    // The maker only names the transaction; what it holds is read from the chain.
    lockTxid = await client.getReverseTx(swap.id).then((tx) => tx.id, () => undefined)
    if (!lockTxid || !/^[0-9a-f]{64}$/.test(lockTxid)) lockTxid = await lockAtAddress(ctx, swap)
    if (!lockTxid) return
  }
  const lock = await findLock(ctx, swap, lockTxid, tip)
  if (!lock) {
    // Dropped or replaced before this wallet took it in: look it up again.
    if (swap.lockTxid && !swap.lockAcceptedAt) await updateSwap(ctx.walletId, swap.id, { lockTxid: undefined, lockConfirmations: undefined })
    return
  }
  swap = await updateSwap(ctx.walletId, swap.id, { lockTxid, lockConfirmations: lock.confirmations })
  if (lock.confirmations < Math.max(CLAIM_CONFIRMATIONS, swap.rgb?.minConfirmations ?? 0)) return
  const spender = await ctx.esplora.spender(lock.txid, lock.vout)
  if (spender) {
    if (spender.confirmed) await updateSwap(ctx.walletId, swap.id, { lockTakenAt: Date.now() })
    return
  }
  await checkClaimable(ctx, swap)

  const auth = (await readSecret(swap.id, 'auth')) ?? undefined
  const accepted = await acceptLock(ctx, swap, lock, async () => {
    const handed = await client.getReverseRgbLock(swap.id, auth ?? '')
    if (handed.txid !== lock.txid || handed.vout !== lock.vout) throw new Error('The maker sent the USDT proof of another transaction.')
    return handed.consignment
  })
  if (!accepted) return

  const preimageBytes = reversePreimage(ctx.mnemonic, swap.preimageNonce ?? '')
  if (bytesToHex(sha256(preimageBytes)) !== swap.preimageHash) throw new Error('This swap belongs to another wallet.')
  const preimage = ctx.sdk.Preimage.fromBytes(new Uint8Array(preimageBytes).buffer)
  const keys = masterKey(ctx).deriveSwapKey(BigInt(swap.keyIndex))
  const script = ctx.sdk.SwapScript.fromReverse(sdkChain(ctx), decodeResponse<SwapSdk.CreateReverseResponse>(swap.response), keys.public_())
  const outputAddress = await payoutAddress(ctx, swap)
  const common = { outputAddress, swapId: swap.id, chainClient: chainClient(ctx), boltzApi: client }
  const floor = await ctx.esplora.claimFloor(swap.timeoutHeight - tip)
  const networkRate = Math.max(floor, await ctx.esplora.feeRate())
  const feeRate = swap.rgb ? claimFeeRate(swap.rgb, networkRate) : networkRate
  // An unclaimed swap is undone and costs nothing; a claim too cheap to confirm would show the preimage for nothing.
  if (feeRate < floor) throw new Error('Network fees are too high to collect the USDT right now. Trying again soon.')
  if (swap.rgb) {
    const spend = await script.prepareRgbClaim({
      ...common, funding: ctx.sdk.RgbSpendFunding.HtlcValue.new({ feeRateSatVb: BigInt(feeRate) }),
      maxFee: BigInt(swap.rgb.htlcSat), lockupTx: ctx.sdk.BtcLikeTransaction.fromHexBitcoin(lock.hex),
    })
    await spendUsdt(ctx, swap, lock, spend, (colored) => spend.finalizeClaim(colored, keys, preimage))
    return
  }
  // Never with the maker's help: that would show it the preimage before the claim is out.
  await send(ctx, swap, await script.constructClaim(preimage, {
    ...common, keys, fee: ctx.sdk.Fee.Relative.new(feeRate),
    options: {
      cooperative: false, chainClaim: undefined, swapAuth: auth, minConfirmations: CLAIM_CONFIRMATIONS, allowZeroConf: false,
      claimSafetyMarginBlocks: CLAIM_MARGIN_BLOCKS, allowConflictingSpend: false,
    },
  }), lock)
}

/** A transaction paying the swap's address exactly what was agreed. */
async function lockAtAddress(ctx: SwapContext, swap: MakerSwap): Promise<string | undefined> {
  const sats = swap.rgb ? swap.rgb.htlcSat : swap.amount
  return (await ctx.esplora.addressTxs(swap.address)).find((tx) => tx.vout?.some((o) => o.scriptpubkey_address === swap.address && o.value === sats))?.txid
}

/** Finds a lock whose send was interrupted before its transaction was saved. */
async function recoverLockTxid(ctx: SwapContext, swap: MakerSwap): Promise<string | undefined> {
  if (swap.rgb) return (await ctx.rgb.htlcLockTxid(swap.rgb.assetId, swap.rgb.recipientId)) ?? undefined
  return lockAtAddress(ctx, swap)
}

/** Gives the maker the proof of this wallet's USDT lock; repeated until it takes it. */
async function postLock(ctx: SwapContext, swap: MakerSwap, lock: Lock): Promise<void> {
  if (!swap.rgb || swap.lockPostedAt || (swap.lockPostNextAt ?? 0) > Date.now()) return
  const attempts = (swap.lockPostAttempts ?? 0) + 1
  try {
    const consignment = await ctx.rgb.sentConsignment(swap.rgb.assetId, lock.txid)
    await ctx.client(swap.makerUrl).postSubmarineRgbLock(swap.id, { consignment, txid: lock.txid, vout: lock.vout }, (await readSecret(swap.id, 'auth')) ?? '')
  } catch (error) {
    await updateSwap(ctx.walletId, swap.id, {
      lockPostAttempts: attempts, lockPostNextAt: Date.now() + Math.min(REPOST_BASE_MS * 2 ** (attempts - 1), REPOST_MAX_MS),
    })
    throw error
  }
  await updateSwap(ctx.walletId, swap.id, { lockPostedAt: Date.now() })
}

async function refund(ctx: SwapContext, swap: MakerSwap, lock: Lock, cooperative: boolean): Promise<void> {
  const client = ctx.client(swap.makerUrl)
  // Without its consignment a refund would destroy the USDT, so this throws first.
  if (!await acceptLock(ctx, swap, lock, () => ctx.rgb.sentConsignment(swap.rgb!.assetId, lock.txid))) return
  const auth = (await readSecret(swap.id, 'auth')) ?? undefined
  const keys = masterKey(ctx).deriveSwapKey(BigInt(swap.keyIndex))
  const script = ctx.sdk.SwapScript.fromSubmarine(sdkChain(ctx), decodeResponse<SwapSdk.CreateSubmarineResponse>(swap.response), keys.public_())
  const common = { outputAddress: await payoutAddress(ctx, swap), swapId: swap.id, chainClient: chainClient(ctx), boltzApi: client }
  const networkRate = await ctx.esplora.feeRate()
  const feeRate = swap.rgb ? refundFeeRate(swap.rgb.htlcSat, networkRate) : networkRate
  if (swap.rgb) {
    const params = {
      ...common, funding: ctx.sdk.RgbSpendFunding.HtlcValue.new({ feeRateSatVb: BigInt(feeRate) }),
      maxFee: BigInt(swap.rgb.htlcSat), lockupTx: ctx.sdk.BtcLikeTransaction.fromHexBitcoin(lock.hex),
    }
    const spend = cooperative ? await script.prepareRgbCooperativeRefund(params) : await script.prepareRgbRefund(params)
    await spendUsdt(ctx, swap, lock, spend, async (colored) => {
      if (!cooperative) return spend.finalizeRefund(colored, keys)
      const session = spend.beginCooperativeRefund(colored, keys, swap.id)
      return session.complete(await client.getRgbRefundPartialSig(swap.id, session.request(), auth ?? ''), keys)
    })
    return
  }
  const tx = await script.constructRefund({
    ...common, keys, fee: ctx.sdk.Fee.Relative.new(feeRate),
    options: {
      cooperative, chainClaim: undefined, swapAuth: auth, minConfirmations: 0, allowZeroConf: false,
      claimSafetyMarginBlocks: undefined, allowConflictingSpend: false,
    },
  })
  await send(ctx, swap, tx, lock)
}

const REFUND_DRIFT_MS = 5 * 60_000

async function settleSubmarine(ctx: SwapContext, swap: MakerSwap, tip: number): Promise<void> {
  if (!swap.fundingStartedAt) return
  let { lockTxid } = swap
  if (!lockTxid) {
    lockTxid = await recoverLockTxid(ctx, swap)
    if (!lockTxid) {
      if (tip >= swap.timeoutHeight + LOST_LOCK_BLOCKS) await updateSwap(ctx.walletId, swap.id, { closedAt: Date.now() })
      return
    }
    swap = await updateSwap(ctx.walletId, swap.id, { lockTxid })
  }
  const lock = await findLock(ctx, swap, lockTxid, tip)
  if (!lock) return
  if (swap.lockConfirmations !== lock.confirmations) swap = await updateSwap(ctx.walletId, swap.id, { lockConfirmations: lock.confirmations })
  const spender = await ctx.esplora.spender(lock.txid, lock.vout)
  if (spender) {
    if (spender.confirmed) await updateSwap(ctx.walletId, swap.id, { lockTakenAt: Date.now() })
    return
  }
  // The lock is still there. From the timeout it is this wallet's, whatever the maker says.
  if (tip >= swap.timeoutHeight) return refund(ctx, swap, lock, false)
  if (!MAKER_FAILED.has(swap.status)) return postLock(ctx, swap, lock)
  const refundAt = Date.now() + (swap.timeoutHeight - tip) * (ctx.network === 'mutinynet' ? 30_000 : 600_000)
  if (Math.abs(refundAt - (swap.refundAt ?? 0)) > REFUND_DRIFT_MS) swap = await updateSwap(ctx.walletId, swap.id, { refundAt })
  if (swap.rgb && !swap.rgb.cooperativeRefund) return
  // Refused: nothing was sent, and the timeout refund needs no maker.
  await refund(ctx, swap, lock, true)
}

const running = new Map<string, Promise<MakerSwap>>()

/** Moves one swap as far as it can go now. Safe to call at any time and to repeat. */
export function advanceSwap(ctx: SwapContext, id: string): Promise<MakerSwap> {
  const key = `${ctx.walletId}:${id}`
  let run = running.get(key)
  if (!run) {
    run = advance(ctx, id).finally(() => running.delete(key))
    running.set(key, run)
  }
  return run
}

async function advance(ctx: SwapContext, id: string): Promise<MakerSwap> {
  let swap = await getSwap(ctx.walletId, id)
  // The lock and the payout live on the swap's own network.
  if (isSwapDone(swap) || swap.network !== ctx.network) return swap
  try {
    if (swap.settleTxid) {
      await followSettlement(ctx, id)
    } else {
      // A maker that can't be reached never blocks a claim or a refund.
      const status = await ctx.client(swap.makerUrl).getSwap(id).then((s) => s.status, () => swap.status)
      const tip = await ctx.esplora.tip()
      if (swap.kind === 'reverse') {
        // Before a swap closes on the maker's word, the chain is checked for a lock to claim.
        await claim(ctx, swap, tip)
        if (status !== swap.status) await updateSwap(ctx.walletId, id, { status })
      } else {
        if (status !== swap.status) swap = await updateSwap(ctx.walletId, id, { status })
        await settleSubmarine(ctx, swap, tip)
      }
    }
  } catch (error) {
    return updateSwap(ctx.walletId, id, { lastError: swapErrorText(error) })
  }
  swap = await getSwap(ctx.walletId, id)
  return swap.lastError ? updateSwap(ctx.walletId, id, { lastError: undefined }) : swap
}
