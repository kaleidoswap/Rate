import { classifyMakerV2Status, type MakerV2SwapRecord } from '../services/makerV2';
import { canSettle } from '../services/makerV2Settlement';
import { swapPhase } from '../services/makerSwaps/phase';
import type { MakerSwap } from '../services/makerSwaps/store';
import { formatSwapAmount } from './swap-amount';

export interface MakerSwapProgress { label: string; detail?: string; tone: 'active' | 'done' | 'attention' }
export interface SwapSide { ticker: string; network: string; text: string }
/** One swap as "Your swaps" and its own screen show it. */
export interface MakerSwapRow extends MakerSwapProgress {
  id: string; summary: string; createdAt: number; txid?: string; error?: string
  pay: SwapSide; receive: SwapSide
  /** The swap delivered, rather than ending in a refund. */
  completed?: boolean
  /** The way to the end while it is running, and which step it is on. */
  steps?: { title: string; detail?: string }[]
  step?: number
  minutesLeft?: number
  tookMs?: number
  costSat?: number
}

const DAY_MS = 24 * 60 * 60 * 1000;
const sats = (n: number) => n.toLocaleString('en-US');
const fromBlock = (what: string, height: number) => `Your ${what} comes back by itself from block ${sats(height)}. Open the app then.`;


const clock = (at: number, now: number) => {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date(now).toDateString() ? time : `${time} on ${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
};

/** The maker did not deliver, and what was paid waits on chain for its timeout. */
function refundWait(what: string, swap: MakerSwap, now: number): MakerSwapProgress {
  const label = 'Waiting for your refund';
  if (!swap.refundAt) return { label, detail: fromBlock(what, swap.timeoutHeight), tone: 'attention' };
  return {
    label, tone: 'attention',
    detail: swap.refundAt > now
      ? `KaleidoSwap could not complete this swap. Your ${what} comes back by itself around ${clock(swap.refundAt, now)}. Open the app then.`
      : `KaleidoSwap could not complete this swap. Your ${what} is due back now. Keep the app open.`,
  };
}

/** An error from before the refund was possible says nothing the wait does not. */
const shownError = (swap: MakerSwap, now: number) =>
  (swapPhase(swap) === 'refund-wait' && (swap.refundAt ?? 0) > now ? undefined : swap.lastError);

/**
 * Where a paid maker swap is, in plain words. `settledAt` is this wallet's own reading of the chain,
 * and only that completes a swap: its claim is confirmed, or the maker took the lock, which it can
 * do only with the preimage it gets by paying this wallet's invoice.
 */
export function makerSwapProgress(swap: MakerV2SwapRecord): MakerSwapProgress {
  const phase = classifyMakerV2Status(swap.kind, swap.status);
  if (swap.kind === 'submarine') {
    if (swap.refundTxid) return swap.settledAt ? { label: 'Refunded', tone: 'done' } : { label: 'Refund on its way', tone: 'attention' };
    if (swap.settledAt) return { label: 'Completed', tone: 'done' };
    if (phase === 'settled') return { label: 'Confirming on the network', detail: 'The maker says it paid you. Your wallet is checking.', tone: 'active' };
    if (phase === 'refundable') {
      if (!swap.txid) return { label: 'Not completed', detail: 'The maker received no payment for this swap.', tone: 'attention' };
      return { label: 'Not completed', detail: fromBlock('bitcoin', swap.timeoutBlockHeight), tone: 'attention' };
    }
    if (phase === 'failed') return { label: 'Not completed', tone: 'attention' };
    if (swap.status === 'transaction.mempool') return { label: 'Sent, waiting for the network', tone: 'active' };
    if (swap.txid) return { label: 'The maker is paying you', tone: 'active' };
    return { label: 'Checking your payment', detail: 'Do not start it again: it may have been sent.', tone: 'attention' };
  }
  if (swap.settledAt) return { label: 'Completed', tone: 'done' };
  if (swap.claimTxid) return { label: 'Arriving, waiting for the network', tone: 'active' };
  if (phase === 'settled') return { label: 'Needs checking', detail: 'The maker says this swap is finished, but your bitcoin has not arrived.', tone: 'attention' };
  if (phase === 'failed') return { label: 'Not completed', detail: 'If you paid, your Lightning payment comes back by itself.', tone: 'attention' };
  if (phase === 'ready_to_claim') return { label: 'Waiting for confirmations', detail: 'Keep the app open: it collects your bitcoin when they arrive.', tone: 'active' };
  return { label: 'Waiting for the payment', tone: 'active' };
}

/** Where a paid on-chain to on-chain swap is: `into` holds what was paid, `out` what arrives. */
export function makerPairProgress(into: MakerSwap, out: MakerSwap, now = Date.now()): MakerSwapProgress {
  const paid = into.asset === 'BTC' ? 'bitcoin' : 'USDT';
  const arrives = out.asset === 'BTC' ? 'bitcoin' : 'USDT';
  const receiving = swapPhase(out);
  if (receiving === 'received') return { label: 'Completed', tone: 'done' };
  if (receiving === 'claiming') return { label: 'Arriving, waiting for the network', tone: 'active' };
  switch (swapPhase(into)) {
    case 'refunded': return { label: 'Refunded', detail: `The swap did not complete. Your ${paid} is back in this wallet${paid === 'bitcoin' ? ', less network fees' : ''}.`, tone: 'done' };
    case 'refunding': return { label: 'Refund on its way', tone: 'attention' };
    case 'refund-wait': return refundWait(paid, into, now);
    case 'closed': return { label: 'Not completed', detail: 'Nothing left your wallet.', tone: 'attention' };
    case 'checking': return { label: 'Checking your payment', detail: 'Do not start it again: it may have been sent.', tone: 'attention' };
    case 'paid': if (receiving === 'closed') return { label: 'Not completed', tone: 'attention' };
  }
  if (receiving === 'confirming') return { label: 'Waiting for confirmations', detail: `Keep the app open: it collects your ${arrives} when they arrive.`, tone: 'active' };
  if (!into.lockConfirmations) return { label: 'Sent, waiting for the network', tone: 'active' };
  return { label: 'Waiting for the maker', detail: `It sends your ${arrives} once your payment is confirmed.`, tone: 'active' };
}

/** Which of the four steps a running on-chain to on-chain swap is on; undefined once it stopped or finished. */
export function makerPairStep(into: MakerSwap, out: MakerSwap): number | undefined {
  if (makerPairProgress(into, out).tone !== 'active') return undefined;
  if (swapPhase(out) === 'claiming') return 3;
  return into.lockConfirmations || out.lockTxid ? 2 : 1;
}

function pairSteps(out: MakerSwap): { title: string; detail?: string }[] {
  const arrives = out.asset === 'BTC' ? 'bitcoin' : 'USDT';
  return [
    { title: 'Payment sent', detail: 'From your wallet' },
    { title: 'Payment confirmed', detail: 'On the Bitcoin network' },
    { title: `KaleidoSwap is sending your ${arrives}`, detail: 'Usually the longest step' },
    { title: `${out.asset === 'BTC' ? 'Bitcoin' : 'USDT'} in your wallet`, detail: 'Collected while the app is open' },
  ];
}

/** Where a paid swap between Arkade and USDT is. Only this wallet's own readings complete it. */
export function arkadeSwapProgress(swap: MakerSwap, now = Date.now()): MakerSwapProgress & { step?: number; completed?: boolean } {
  const phase = swapPhase(swap);
  if (swap.kind === 'reverse') {
    switch (phase) {
      case 'received': return { label: 'Completed', tone: 'done', completed: true };
      case 'claiming': return { label: 'Arriving, waiting for the network', tone: 'active', step: 2 };
      case 'confirming': return { label: 'Waiting for confirmations', detail: 'Keep the app open: it collects your USDT when they arrive.', tone: 'active', step: 1 };
      case 'closed': return swap.arkade?.returnedAt
        ? { label: 'Refunded', detail: 'The swap did not complete. Your bitcoin is back in Arkade.', tone: 'done' }
        : { label: 'Not completed', detail: 'Your bitcoin comes back to Arkade by itself. Open the app to collect it.', tone: 'attention' };
      default: return { label: 'KaleidoSwap is sending your USDT', tone: 'active', step: 1 };
    }
  }
  // The maker can take the USDT only with the secret Arkade shows as it collects the bitcoin.
  if (swap.arkade?.arrivedAt || phase === 'paid') return { label: 'Completed', tone: 'done', completed: true };
  switch (phase) {
    case 'refunded': return { label: 'Refunded', detail: 'The swap did not complete. Your USDT is back in this wallet.', tone: 'done' };
    case 'refunding': return { label: 'Refund on its way', tone: 'attention' };
    case 'refund-wait': return refundWait('USDT', swap, now);
    case 'closed': return { label: 'Not completed', detail: 'Nothing left your wallet.', tone: 'attention' };
    case 'checking': return { label: 'Checking your payment', detail: 'Do not start it again: it may have been sent.', tone: 'attention' };
    default: return swap.lockConfirmations ? { label: 'KaleidoSwap is paying Arkade', tone: 'active', step: 2 } : { label: 'Sent, waiting for the network', tone: 'active', step: 1 };
  }
}

export function arkadeSwapSides(swap: MakerSwap): { pay: SwapSide; receive: SwapSide } {
  const bitcoin: SwapSide = { ticker: 'BTC', network: 'Arkade', text: formatSwapAmount('BTC', swap.arkade!.sats) };
  const usdt = onchainSide(swap.asset, swap.arrives ?? swap.amount);
  return swap.kind === 'reverse' ? { pay: bitcoin, receive: usdt } : { pay: usdt, receive: bitcoin };
}

const arkadeSteps = (swap: MakerSwap) => (swap.kind === 'reverse' ? [
  { title: 'Paid from Arkade', detail: formatSwapAmount('BTC', swap.arkade!.sats) },
  { title: 'KaleidoSwap is sending your USDT', detail: 'Usually the longest step' },
  { title: 'USDT in your wallet', detail: 'Collected while the app is open' },
] : [
  { title: 'USDT sent', detail: 'From your RGB wallet' },
  { title: 'USDT confirmed', detail: 'On the Bitcoin network' },
  { title: 'Bitcoin in Arkade', detail: 'Collected while the app is open' },
]);

/** About how long `steps` more on-chain confirmations take on this network, in minutes. */
export const makerMinutes = (steps: number, network: string): number => steps * (network === 'mainnet' ? 10 : 2);

const onchainSide = (asset: MakerSwap['asset'], amount: number): SwapSide =>
  ({ ticker: asset === 'BTC' ? 'BTC' : 'USDT', network: asset === 'BTC' ? 'On-chain' : 'RGB', text: formatSwapAmount(asset, amount) });

/** The swaps worth showing: paid ones on this network, still open or from the last day. */
export function visibleMakerSwaps(swaps: MakerV2SwapRecord[], network: string, now: number): MakerV2SwapRecord[] {
  return swaps.filter(swap => {
    if (swap.network !== network || (!swap.startedAt && !swap.txid)) return false;
    if (now - swap.createdAt < DAY_MS) return true;
    // Records of earlier versions this wallet has no way to check.
    if (!canSettle(swap) && classifyMakerV2Status(swap.kind, swap.status) === 'settled') return false;
    return (makerSwapProgress(swap).tone !== 'done' && !!swap.txid && !swap.settledAt);
  });
}

/** What a swap moves: "26,160 sats on-chain → 25,000 sats over Lightning". */
export function makerSwapSummary(swap: MakerV2SwapRecord, lightningSats?: number | null): string {
  if (swap.kind === 'reverse') return `${sats(swap.invoiceAmount)} sats over Lightning → ${sats(swap.onchainAmount)} sats on-chain`;
  return `${sats(swap.expectedAmount)} sats on-chain → ${lightningSats ? `${sats(lightningSats)} sats over ` : ''}Lightning`;
}

function lightningSides(swap: MakerV2SwapRecord, lightningSats: number | null): { pay: SwapSide; receive: SwapSide } {
  const side = (network: string, amount: number | null): SwapSide => ({ ticker: 'BTC', network, text: amount ? `${sats(amount)} sats` : 'Bitcoin' });
  return swap.kind === 'reverse'
    ? { pay: side('Lightning', swap.invoiceAmount), receive: side('On-chain', swap.onchainAmount) }
    : { pay: side('On-chain', swap.expectedAmount), receive: side('Lightning', lightningSats) };
}

/** Everything "Your swaps" lists on this network, newest first. */
export function makerSwapRows(
  { lightning, onchain, network, now, lightningSatsOf }:
  { lightning: MakerV2SwapRecord[]; onchain: MakerSwap[]; network: string; now: number; lightningSatsOf: (swap: MakerV2SwapRecord) => number | null },
): MakerSwapRow[] {
  const rows: MakerSwapRow[] = visibleMakerSwaps(lightning, network, now).map(swap => ({
    ...makerSwapProgress(swap), ...lightningSides(swap, lightningSatsOf(swap)), completed: makerSwapProgress(swap).label === 'Completed', id: swap.id, summary: makerSwapSummary(swap, lightningSatsOf(swap)), createdAt: swap.createdAt,
    txid: swap.kind === 'reverse' ? swap.claimTxid : swap.refundTxid ?? swap.txid, error: swap.settleError,
  }));
  for (const into of onchain) {
    const out = into.kind === 'submarine' && into.fundingStartedAt && into.network === network ? onchain.find(s => s.id === into.pairedWith) : undefined;
    if (!out) continue;
    const progress = makerPairProgress(into, out, now);
    if (now - into.createdAt >= DAY_MS && (progress.tone === 'done' || into.closedAt)) continue;
    const step = makerPairStep(into, out);
    const completed = swapPhase(out) === 'received';
    rows.push({
      ...progress, id: into.id, createdAt: into.createdAt, completed,
      pay: onchainSide(into.asset, into.amount), receive: onchainSide(out.asset, out.arrives ?? out.amount),
      ...(step === undefined ? {} : { step, steps: pairSteps(out), minutesLeft: makerMinutes(4 - step, network) }),
      costSat: into.costSat, tookMs: completed ? out.settledAt! - into.fundingStartedAt! : undefined,
      summary: `${formatSwapAmount(into.asset, into.amount)} → ${formatSwapAmount(out.asset, out.arrives ?? out.amount)}`,
      txid: out.settleTxid ?? into.settleTxid ?? into.lockTxid, error: out.lastError ?? shownError(into, now),
    });
  }
  for (const swap of onchain) {
    const startedAt = swap.paidAt ?? swap.fundingStartedAt;
    if (!swap.arkade || swap.network !== network || !startedAt) continue;
    const { step, ...progress } = arkadeSwapProgress(swap, now);
    if (now - swap.createdAt >= DAY_MS && (progress.tone === 'done' || swap.closedAt)) continue;
    const sides = arkadeSwapSides(swap);
    const endedAt = swap.kind === 'reverse' ? swap.settledAt : swap.arkade.arrivedAt ?? swap.lockTakenAt;
    rows.push({
      ...progress, ...sides, id: swap.id, createdAt: swap.createdAt,
      ...(step === undefined ? {} : { step, steps: arkadeSteps(swap), minutesLeft: makerMinutes(3 - step, network) }),
      costSat: swap.costSat, tookMs: progress.completed && endedAt ? endedAt - startedAt : undefined,
      summary: `${sides.pay.text} → ${sides.receive.text}`, txid: swap.settleTxid ?? (swap.kind === 'submarine' ? swap.lockTxid : undefined), error: shownError(swap, now),
    });
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}
