import type { MakerSwap } from './store'

export const MAKER_FAILED = new Set(['invoice.failedToPay', 'swap.expired', 'transaction.failed', 'transaction.lockupFailed'])
const REVERSE_CLOSED = new Set(['invoice.expired', 'swap.expired', 'transaction.failed', 'transaction.refunded'])

export type SwapPhase =
  | 'unpaid' | 'checking' | 'locking' | 'paying' | 'paid'
  | 'waiting' | 'confirming' | 'claiming' | 'received'
  | 'refund-wait' | 'refunding' | 'refunded' | 'closed'

/** What a swap is doing, for the screens. */
export function swapPhase(swap: MakerSwap): SwapPhase {
  if (swap.kind === 'reverse') {
    if (swap.settledAt) return 'received'
    if (swap.settleTxid) return 'claiming'
    if (swap.lockTakenAt) return 'closed'
    if (swap.lockTxid) return 'confirming'
    if (REVERSE_CLOSED.has(swap.status)) return 'closed'
    return swap.paidAt ? 'waiting' : 'unpaid'
  }
  if (swap.settledAt) return 'refunded'
  if (swap.settleTxid) return 'refunding'
  if (swap.lockTakenAt) return 'paid'
  if (swap.closedAt) return 'closed'
  if (!swap.fundingStartedAt) return MAKER_FAILED.has(swap.status) ? 'closed' : 'unpaid'
  if (!swap.lockTxid) return 'checking'
  if (MAKER_FAILED.has(swap.status)) return 'refund-wait'
  return swap.status === 'invoice.pending' || swap.status === 'invoice.paid' || swap.status === 'transaction.claim.pending' ? 'paying' : 'locking'
}

/** Nothing is left to watch. An unpaid swap stays open until the maker closes it. */
export function isSwapDone(swap: MakerSwap): boolean {
  return ['paid', 'received', 'refunded', 'closed'].includes(swapPhase(swap))
}
