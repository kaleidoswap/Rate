/**
 * Arkade's history lists every transaction of the account, so a Lightning
 * payment through a swap reads as "Payment", its refund as an unrelated
 * "Received", and a Lightning receive as a plain "Received". The swap client
 * knows what each of those was. This gives the rows their real names and folds
 * a refund into the payment it undoes.
 *
 * A row is matched to a swap by the swap's funding transaction where there is
 * one, else by its exact amount inside the swap's own lifetime. A row that
 * matches nothing is left as it is.
 */
import type { ActivityItem } from '../services/ActivityService';

export interface ArkadeSwapSummary {
  id: string;
  /** 'send': the wallet paid Lightning. 'receive': Lightning paid the wallet. */
  direction: 'send' | 'receive';
  /** What left the wallet (send) or what the payer paid (receive), in sats. */
  giveSats: number;
  /** What the recipient got (send) or what landed in the wallet (receive), in sats. */
  takeSats: number;
  outcome: string;
  fundingTxid?: string;
  /** Of the Lightning invoice behind the swap. */
  paymentHash?: string;
  /** Unix seconds. */
  createdAt: number;
  updatedAt: number;
}

export const LIGHTNING_PAYMENT_KIND = 'arkade-lightning-payment';
export const LIGHTNING_REFUNDED_KIND = 'arkade-lightning-refunded';
/** Bitcoin moved between the wallet's own accounts. */
export const MOVE_KIND = 'move-funds';
export const LIGHTNING_RECEIVE_KIND = 'arkade-lightning-receive';

/** How long after a swap's last change its settling transaction may still appear. */
const SETTLE_WINDOW_MS = 10 * 60 * 1000;
/** How far before the swap's record a funding transaction may be dated (clock differences). */
const EARLY_MS = 60 * 1000;

export function tellArkadeSwaps(items: ActivityItem[], swaps: ArkadeSwapSummary[]): ActivityItem[] {
  if (!swaps.length) return items;
  const out = items.map(item => ({ ...item }));
  const used = new Set<ActivityItem>();
  const gone = new Set<ActivityItem>();
  const arkade = (type: 'send' | 'receive') => out.filter(i => i.account === 'ARKADE' && i.type === type && i.source === 'payment' && !used.has(i));
  const within = (item: ActivityItem, swap: ArkadeSwapSummary) =>
    item.timestamp !== undefined && item.timestamp >= swap.createdAt * 1000 - EARLY_MS && item.timestamp <= swap.updatedAt * 1000 + SETTLE_WINDOW_MS;

  for (const swap of [...swaps].sort((a, b) => a.createdAt - b.createdAt)) {
    if (swap.direction === 'send') {
      const paid = arkade('send').find(i => !!swap.fundingTxid && i.txid === swap.fundingTxid)
        ?? arkade('send').find(i => i.rawSats === swap.giveSats && within(i, swap));
      if (!paid) continue;
      used.add(paid);
      paid.kind = LIGHTNING_PAYMENT_KIND;
      paid.lightningHash = swap.paymentHash;
      if (swap.outcome !== 'refunded') continue;
      // The sats came back: one row that says so, in place of a payment and an unrelated receipt.
      paid.kind = LIGHTNING_REFUNDED_KIND;
      paid.status = 'failed';
      const back = arkade('receive').find(i => i.rawSats === swap.giveSats && within(i, swap) && (i.timestamp ?? 0) >= (paid.timestamp ?? 0));
      if (back) { used.add(back); gone.add(back); }
    } else if (['claimed', 'paid', 'filled'].includes(swap.outcome)) {
      const landed = arkade('receive').find(i => i.rawSats === swap.takeSats && within(i, swap));
      if (!landed) continue;
      used.add(landed);
      landed.kind = LIGHTNING_RECEIVE_KIND;
      landed.lightningHash = swap.paymentHash;
    }
  }
  return out.filter(item => !gone.has(item));
}
