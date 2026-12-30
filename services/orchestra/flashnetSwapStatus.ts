/**
 * What became of a Flashnet (Orchestra) swap whose outcome the app did not see.
 *
 * A swap is two calls after the quote: send the deposit, then register the
 * order with its proof. When the second call is lost (no network, app closed),
 * the funds are with the provider but the app only knows "not confirmed yet".
 * Registering is idempotent for a quote and its deposit, so asking again
 * returns the same order; its status says whether the swap completed, is still
 * moving or was returned. Read-only for the wallet: nothing is sent from here.
 */
import { getStatus, submitOrder } from './client';

export interface ProviderOrder { quoteId?: string; depositTxid?: string; orderId?: string; readToken?: string }

export interface FlashnetSwapCheck {
  status: 'completed' | 'failed' | 'pending';
  /** For a swap that did not complete: what happened, in the user's terms. */
  message?: string;
  /** The references to keep, with the order's id and read token once known. */
  order: ProviderOrder;
  /** The provider's exact output in smallest units, when it reports one. */
  amountOut?: string;
}

/** True when the record carries enough to ask the provider about it. */
export function canCheckFlashnetSwap(order: ProviderOrder | undefined): order is ProviderOrder {
  return !!order && (!!order.orderId || !!order.quoteId);
}

export async function checkFlashnetSwap(saved: ProviderOrder): Promise<FlashnetSwapCheck> {
  let order = { ...saved };
  if (!order.orderId && order.quoteId && order.depositTxid) {
    const submitted = await submitOrder({ quoteId: order.quoteId, sparkTxHash: order.depositTxid });
    order = { ...order, orderId: submitted.orderId, ...(submitted.readToken ? { readToken: submitted.readToken } : {}) };
  }
  // Without a deposit id the quote is all there is: the provider has an order for it only if the deposit arrived.
  const found = order.orderId
    ? await getStatus({ id: order.orderId, readToken: order.readToken })
    : await getStatus({ quoteId: order.quoteId });
  if (!found?.status) {
    return { status: 'pending', order, message: 'The provider has not received a deposit for this swap. If your balance did not change, nothing was sent and you can remove this record.' };
  }
  if (!order.orderId && found.id) order = { ...order, orderId: found.id, ...(found.readToken ? { readToken: found.readToken } : {}) };
  if (found.status === 'completed') return { status: 'completed', order, amountOut: found.amountOut };
  if (found.status === 'refunded') return { status: 'failed', order, message: 'The provider returned the funds for this swap.' };
  if (found.status === 'failed') return { status: 'failed', order, message: 'The provider could not complete this swap. Check your balance: the amount is returned when a swap fails.' };
  return { status: 'pending', order, message: found.status === 'refunding' ? 'The provider is returning the funds for this swap.' : undefined };
}
