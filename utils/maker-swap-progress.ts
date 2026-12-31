import { classifyMakerV2Status, type MakerV2SwapRecord } from '../services/makerV2';
import { swapPhase } from '../services/makerSwaps/phase';
import type { MakerSwap } from '../services/makerSwaps/store';
import { formatSwapAmount } from './swap-amount';

export interface MakerSwapProgress { label: string; detail?: string; tone: 'active' | 'done' | 'attention' }
/** One swap as "Your swaps" shows it. */
export interface MakerSwapRow extends MakerSwapProgress { id: string; summary: string; createdAt: number; txid?: string; error?: string }

const DAY_MS = 24 * 60 * 60 * 1000;
const sats = (n: number) => n.toLocaleString('en-US');
const fromBlock = (what: string, height: number) => `Your ${what} comes back by itself from block ${sats(height)}. Open the app then.`;

/** Where a paid maker swap is, in plain words. */
export function makerSwapProgress(swap: MakerV2SwapRecord): MakerSwapProgress {
  const phase = classifyMakerV2Status(swap.kind, swap.status);
  if (swap.kind === 'submarine') {
    if (swap.refundTxid) return swap.settledAt ? { label: 'Refunded', tone: 'done' } : { label: 'Refund on its way', tone: 'attention' };
    if (phase === 'settled') return { label: 'Completed', tone: 'done' };
    if (phase === 'refundable') {
      if (!swap.txid) return { label: 'Not completed', detail: 'The maker received no payment for this swap.', tone: 'attention' };
      return { label: 'Not completed', detail: fromBlock('bitcoin', swap.timeoutBlockHeight), tone: 'attention' };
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

/** Where a paid on-chain to on-chain swap is: `into` holds what was paid, `out` what arrives. */
export function makerPairProgress(into: MakerSwap, out: MakerSwap): MakerSwapProgress {
  const paid = into.asset === 'BTC' ? 'bitcoin' : 'USDT';
  const arrives = out.asset === 'BTC' ? 'bitcoin' : 'USDT';
  const receiving = swapPhase(out);
  if (receiving === 'received') return { label: 'Completed', tone: 'done' };
  if (receiving === 'claiming') return { label: 'Arriving, waiting for the network', tone: 'active' };
  switch (swapPhase(into)) {
    case 'refunded': return { label: 'Refunded', detail: `The swap did not complete. Your ${paid} is back in this wallet.`, tone: 'done' };
    case 'refunding': return { label: 'Refund on its way', tone: 'attention' };
    case 'refund-wait': return { label: 'Not completed', detail: fromBlock(paid, into.timeoutHeight), tone: 'attention' };
    case 'closed': return { label: 'Not completed', detail: 'Nothing left your wallet.', tone: 'attention' };
    case 'checking': return { label: 'Checking your payment', detail: 'Do not start it again: it may have been sent.', tone: 'attention' };
    case 'paid': if (receiving === 'closed') return { label: 'Not completed', tone: 'attention' };
  }
  if (receiving === 'confirming') return { label: 'Waiting for confirmations', detail: `Keep the app open: it collects your ${arrives} when they arrive.`, tone: 'active' };
  if (!into.lockConfirmations) return { label: 'Sent, waiting for the network', tone: 'active' };
  return { label: 'Waiting for the maker', detail: `It sends your ${arrives} once your payment is confirmed.`, tone: 'active' };
}

/** The swaps worth showing: paid ones on this network, still open or from the last day. */
export function visibleMakerSwaps(swaps: MakerV2SwapRecord[], network: string, now: number): MakerV2SwapRecord[] {
  return swaps.filter(swap => {
    if (swap.network !== network || (!swap.startedAt && !swap.txid)) return false;
    return now - swap.createdAt < DAY_MS || (makerSwapProgress(swap).tone !== 'done' && !!swap.txid && !swap.settledAt);
  });
}

/** What a swap moves: "26,160 sats on-chain → 25,000 sats over Lightning". */
export function makerSwapSummary(swap: MakerV2SwapRecord, lightningSats?: number | null): string {
  if (swap.kind === 'reverse') return `${sats(swap.invoiceAmount)} sats over Lightning → ${sats(swap.onchainAmount)} sats on-chain`;
  return `${sats(swap.expectedAmount)} sats on-chain → ${lightningSats ? `${sats(lightningSats)} sats over ` : ''}Lightning`;
}

/** Everything "Your swaps" lists on this network, newest first. */
export function makerSwapRows(
  { lightning, onchain, network, now, lightningSatsOf }:
  { lightning: MakerV2SwapRecord[]; onchain: MakerSwap[]; network: string; now: number; lightningSatsOf: (swap: MakerV2SwapRecord) => number | null },
): MakerSwapRow[] {
  const rows: MakerSwapRow[] = visibleMakerSwaps(lightning, network, now).map(swap => ({
    ...makerSwapProgress(swap), id: swap.id, summary: makerSwapSummary(swap, lightningSatsOf(swap)), createdAt: swap.createdAt,
    txid: swap.kind === 'reverse' ? swap.claimTxid : swap.refundTxid ?? swap.txid, error: swap.settleError,
  }));
  for (const into of onchain) {
    const out = into.kind === 'submarine' && into.fundingStartedAt && into.network === network ? onchain.find(s => s.id === into.pairedWith) : undefined;
    if (!out) continue;
    const progress = makerPairProgress(into, out);
    if (now - into.createdAt >= DAY_MS && (progress.tone === 'done' || into.closedAt)) continue;
    rows.push({
      ...progress, id: into.id, createdAt: into.createdAt,
      summary: `${formatSwapAmount(into.asset, into.amount)} → ${formatSwapAmount(out.asset, out.arrives ?? out.amount)}`,
      txid: out.settleTxid ?? into.settleTxid ?? into.lockTxid, error: out.lastError ?? into.lastError,
    });
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}
