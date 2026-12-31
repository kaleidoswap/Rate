import type { PaymentAttempt } from '../services/kaleidoPay/attempts';

/** How long a payment is re-checked on its own after it starts. */
export const STATUS_POLL_LIMIT_MS = 10 * 60_000;

/** A payment that never left: refused before sending, or an RGB transfer that was never broadcast. */
export function paymentNotSent(a: PaymentAttempt): boolean {
  return a.status === 'failed' && a.resolution !== 'refunded'
    && (!!a.notSent || a.sourceId === 'rgb-asset' || !!a.recovery || /Nothing was sent\.$/.test(a.detail ?? ''));
}
/** Its record stays put while automatic checks can still settle it; afterwards the user may clear it. */
export function paymentRecordRemovable(createdAt: number | undefined, now = Date.now()): boolean {
  return paymentPollingRemaining(createdAt ?? 0, now, STATUS_POLL_LIMIT_MS) === 0;
}
export function isOnchainPayment(a: PaymentAttempt): boolean {
  return a.destinationRail?.split(':')[0] === 'btc'
    || ['bark-onchain', 'arkade-onchain', 'rgb-btc'].includes(a.sourceId)
    || a.sourceId.startsWith('spark-wallet-');
}
export function awaitingOnchainConfirmation(a: PaymentAttempt | null): boolean {
  return !!a && isOnchainPayment(a) && a.status === 'completed' && !a.onchainConfirmed;
}
export function paymentPresentation(a: PaymentAttempt): { title: string; detail: string } {
  if (a.status === 'failed' && a.resolution === 'refunded') return { title: 'Swap refunded', detail: a.detail || 'Funds were returned to your wallet. The recipient was not paid.' };
  if (a.sourceId === 'rgb-asset' && a.status === 'pending' && a.reference) {
    return { title: a.awaitingRecipient ? 'Waiting for recipient' : 'RGB transfer in progress', detail: a.detail || 'Waiting for the recipient to accept and Bitcoin to confirm. Keep this wallet open.' };
  }
  if (isOnchainPayment(a) && a.status !== 'failed' && a.status !== 'unknown') {
    if (a.onchainConfirmed) return { title: 'Confirmed on-chain', detail: 'Your transaction is included in a Bitcoin block.' };
    if (a.status === 'completed' || (a.reference && ['rgb-btc'].includes(a.sourceId))) {
      return { title: 'Sent to the network', detail: 'Broadcast. A Bitcoin block will confirm it shortly.' };
    }
    return { title: 'Sending', detail: 'Broadcasting to the Bitcoin network…' };
  }
  if (paymentNotSent(a)) return { title: 'Not sent', detail: a.detail || 'Nothing left your wallet. You can try again.' };
  return a.status === 'completed' ? { title: 'Payment completed', detail: 'Your payment is complete.' }
    : a.status === 'failed' ? { title: 'Payment failed', detail: a.detail || 'This payment was not sent, or the provider confirmed it failed. Review a new quote before trying again.' }
    : a.status === 'unknown' ? { title: 'Still checking', detail: a.detail || 'We can’t confirm yet whether this payment went through. Don’t send it again until we know.' }
    : { title: 'Confirming', detail: 'Checking automatically.' };
}

/** Bound polling to the original attempt, including after app restarts. */
export function paymentPollingRemaining(createdAt: number, now: number, limit: number): number {
  if (!Number.isFinite(createdAt)) return 0;
  return Math.max(0, Math.min(limit, createdAt + limit - now));
}

export const ESTIMATED_FEE_LABEL = 'Estimated network fee';

/** An RGB transfer records the fee it was quoted, marked "~"; other routes record the fee they charge. */
export function feeLabel(attempt: Pick<PaymentAttempt, 'feeDisplay'>): string {
  return attempt.feeDisplay?.startsWith('~') ? ESTIMATED_FEE_LABEL : 'Fee';
}
