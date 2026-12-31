import { classifyMakerV2Status, type MakerV2SwapRecord } from '../services/makerV2';

export interface MakerSwapProgress { label: string; detail?: string; tone: 'active' | 'done' | 'attention' }

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a paid maker swap is, in plain words. */
export function makerSwapProgress(swap: MakerV2SwapRecord): MakerSwapProgress {
  const phase = classifyMakerV2Status(swap.kind, swap.status);
  if (swap.kind === 'submarine') {
    if (swap.refundTxid) return swap.settledAt ? { label: 'Refunded', tone: 'done' } : { label: 'Refund on its way', tone: 'attention' };
    if (phase === 'settled') return { label: 'Completed', tone: 'done' };
    if (phase === 'refundable') {
      if (!swap.txid) return { label: 'Not completed', detail: 'The maker received no payment for this swap.', tone: 'attention' };
      return { label: 'Not completed', detail: `Your bitcoin comes back by itself from block ${swap.timeoutBlockHeight.toLocaleString('en-US')}. Open the app then.`, tone: 'attention' };
    }
    if (phase === 'failed') return { label: 'Not completed', tone: 'attention' };
    if (swap.status === 'transaction.mempool') return { label: 'Sent, waiting for the network', tone: 'active' };
    return swap.txid ? { label: 'The maker is paying you', tone: 'active' } : { label: 'Waiting for your payment', tone: 'active' };
  }
  if (swap.settledAt || phase === 'settled') return { label: 'Completed', tone: 'done' };
  if (swap.claimTxid) return { label: 'Arriving, waiting for the network', tone: 'active' };
  if (phase === 'failed') return { label: 'Not completed', detail: 'If you paid, your Lightning payment comes back by itself.', tone: 'attention' };
  if (phase === 'ready_to_claim') return { label: 'Waiting for confirmations', detail: 'Keep the app open: it collects your bitcoin when they arrive.', tone: 'active' };
  return { label: 'Waiting for the payment', tone: 'active' };
}

/** How long the maker waits for a payment: its invoices expire after 30 minutes. */
const PAY_WINDOW_MS = 29 * 60 * 1000;
/** What the user still has to pay from another wallet, or null once it is paid or too old to pay. */
export function makerSwapToPay(swap: MakerV2SwapRecord, now: number): string | null {
  const waiting = swap.kind === 'submarine' ? ['invoice.set', 'swap.created'] : ['swap.created'];
  if (!swap.external || swap.txid || now - swap.createdAt > PAY_WINDOW_MS || !waiting.includes(swap.status)) return null;
  return swap.kind === 'submarine' ? swap.address : swap.invoice;
}

/** The swaps worth showing: paid ones on this network, still open or from the last day. */
export function visibleMakerSwaps(swaps: MakerV2SwapRecord[], network: string, now: number): MakerV2SwapRecord[] {
  return swaps.filter(swap => {
    if (swap.network !== network || (!swap.startedAt && !swap.txid)) return false;
    return now - swap.createdAt < DAY_MS || (makerSwapProgress(swap).tone !== 'done' && !!swap.txid && !swap.settledAt);
  });
}
