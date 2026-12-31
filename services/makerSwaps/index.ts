/**
 * Swaps with KaleidoSwap's maker that move this phone's bitcoin and USDT on RGB. The wallet
 * holds every key; the maker can neither take a payment without paying out nor keep a lock
 * past its timeout.
 */
import DatabaseService from '../DatabaseService'
import { swapContext } from './context'
import { isSwapDone, swapPhase } from './phase'
import { advanceSwap } from './settle'
import { listSwaps, type MakerSwap } from './store'

export { swapAssets, swapContext, type SwapContext } from './context'
export { btcClaimFee } from './terms'
export { createPair, payPair, type SwapPair } from './pair'
export { swapErrorText } from './sdk'
export { swapPhase, type SwapPhase } from './phase'
export { type MakerSwap, type SwapAsset } from './store'

/** What the wallet receives from a swap, in the asset's smallest unit. */
export const swapReceives = (swap: MakerSwap): number => swap.arrives ?? swap.amount

export const needsWork = (swap: MakerSwap) => !isSwapDone(swap) && swapPhase(swap) !== 'unpaid'

/** The active wallet's swaps, newest first. */
export async function activeWalletSwaps(): Promise<MakerSwap[]> {
  const wallet = await DatabaseService.getInstance().getActiveWallet().catch(() => null)
  return wallet?.id == null ? [] : listSwaps(wallet.id)
}

let running: Promise<void> | null = null

/** Claims, refunds and follows the paid swaps of the active wallet. No network call without one. */
export function advanceOpenSwaps(): Promise<void> {
  running ??= (async () => {
    const open = (await activeWalletSwaps()).filter(needsWork)
    if (!open.length) return
    const ctx = await swapContext()
    // The sides that deliver go first, so a claim is never held back.
    for (const swap of [...open.filter((s) => s.kind === 'reverse'), ...open.filter((s) => s.kind === 'submarine')]) await advanceSwap(ctx, swap.id)
  })().finally(() => { running = null })
  return running
}
