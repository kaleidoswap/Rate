/**
 * Activity shows a swap with the maker as one row. The accounts list what it moved as separate
 * payments, on-chain transactions and RGB transfers; these are matched to the swap and left out.
 */
import type { ActivityItem, ActivityLayer, ActivityStatus } from '../services/ActivityService';
import { swapPhase } from '../services/makerSwaps/phase';
import type { MakerSwap } from '../services/makerSwaps/store';
import type { MakerV2SwapRecord } from '../services/makerV2';
import { arkadeSwapProgress, arkadeSwapSides, makerPairProgress, makerSwapProgress, type SwapSide } from './maker-swap-progress';
import { formatSwapAmount } from './swap-amount';

/** What an account did for a swap over Lightning. Its record has the invoice, not the account's own id. */
type LightningLeg =
  | { type: 'send'; hash?: string; sats: number; from: number; until: number }
  | { type: 'receive'; hash: string };

export interface ActivitySwap {
  pay: SwapSide;
  receive: SwapSide;
  /** Where the swap is, in the words its own screen uses. */
  label: string;
  detail?: string;
  costSat?: number;
  /** The transactions this wallet made for the swap. Never an id only the maker gave: it could name, and hide, any other. */
  txids: string[];
  /** A payment whose id the maker may have given: it counts only as an on-chain send of exactly this much. */
  lock?: { txid: string; sats: number };
  lightning?: LightningLeg;
  /** Shown only once an account lists a part of it: the record alone does not prove a payment, or whose it was. */
  needsMatch?: boolean;
}

const MINUTE = 60_000;
/** The most a provider adds to a Lightning payment. */
const FEE_SHARE = 0.02;
const LAYER_NETWORK: Partial<Record<ActivityLayer, string>> = { LN: 'Lightning', Spark: 'Spark', Arkade: 'Arkade', Bark: 'Bark', 'Bark Signet': 'Bark' };

const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;
const present = (...txids: (string | undefined)[]) => txids.filter((t): t is string => !!t);
const onchain = (asset: MakerSwap['asset'], amount: number): SwapSide =>
  ({ ticker: asset === 'BTC' ? 'BTC' : 'USDT', network: asset === 'BTC' ? 'On-chain' : 'RGB', text: formatSwapAmount(asset, amount) });
const lightning = (amount: number | null): SwapSide => ({ ticker: 'BTC', network: 'Lightning', text: amount ? sats(amount) : 'Bitcoin' });

function row(id: string, timestamp: number, status: ActivityStatus, txid: string | undefined, network: string | undefined, swap: ActivitySwap): ActivityItem {
  // A swap that did not go through is about what was paid.
  const shown = status === 'failed' ? swap.pay : swap.receive;
  const [amount, ...unit] = shown.text.split(' ');
  return {
    id: `maker-swap-${id}`, type: 'swap', source: 'swap', asset: swap.receive.ticker,
    assetName: `${swap.pay.text} → ${swap.receive.text}`, assetTicker: unit.join(' '), assetPrecision: 0, amount,
    status, timestamp, txid: txid ?? '', layer: 'Swap', account: 'KaleidoSwap', network, swap,
  };
}

function pairRow(into: MakerSwap, out: MakerSwap): ActivityItem | null {
  const progress = makerPairProgress(into, out);
  const [paid, receiving] = [swapPhase(into), swapPhase(out)];
  if (paid === 'closed') return null; // nothing left the wallet
  const status: ActivityStatus = receiving === 'received' ? 'confirmed'
    : paid === 'refunded' ? 'failed'
    : progress.tone === 'active' || paid === 'refund-wait' || paid === 'refunding' ? 'pending' : 'unknown';
  return row(into.id, into.fundingStartedAt!, status, out.settleTxid ?? into.settleTxid ?? into.lockTxid, into.network, {
    pay: onchain(into.asset, into.amount), receive: onchain(out.asset, out.arrives ?? out.amount),
    label: progress.label, detail: progress.detail, costSat: into.costSat,
    txids: present(into.lockTxid, into.settleTxid, out.settleTxid),
  });
}

function arkadeRow(swap: MakerSwap): ActivityItem | null {
  const phase = swapPhase(swap);
  if (phase === 'closed' && (swap.kind === 'submarine' || !swap.arkade!.returnedAt)) return null; // nothing left, or it comes back on its own
  const progress = arkadeSwapProgress(swap);
  const status: ActivityStatus = progress.completed ? 'confirmed' : progress.tone === 'done' ? 'failed' : 'pending';
  const paidAt = swap.paidAt ?? swap.fundingStartedAt!;
  return row(swap.id, paidAt, status, swap.settleTxid ?? swap.lockTxid, swap.network, {
    ...arkadeSwapSides(swap), label: progress.label, detail: progress.detail, costSat: swap.costSat,
    txids: present(swap.settleTxid, swap.kind === 'submarine' ? swap.lockTxid : undefined), needsMatch: swap.kind === 'reverse' && phase === 'waiting',
    lightning: swap.kind === 'submarine' ? { type: 'receive', hash: swap.preimageHash! }
      : { type: 'send', hash: swap.preimageHash, sats: swap.invoiceSat, from: paidAt - MINUTE, until: paidAt + 3 * MINUTE },
  });
}

/** A swap paid over Lightning, from whichever account paid the invoice. */
function paidByInvoiceRow(swap: MakerSwap): ActivityItem | null {
  const phase = swapPhase(swap);
  if (phase === 'closed') return null; // the payment, if any, comes back on its own
  const label = phase === 'received' ? 'Completed' : phase === 'claiming' ? 'Arriving, waiting for the network'
    : phase === 'confirming' ? 'Waiting for confirmations' : 'Waiting for the maker';
  return row(swap.id, swap.paidAt!, phase === 'received' ? 'confirmed' : 'pending', swap.settleTxid ?? swap.lockTxid, swap.network, {
    pay: lightning(swap.invoiceSat), receive: onchain(swap.asset, swap.arrives ?? swap.amount), label,
    txids: present(swap.settleTxid), needsMatch: phase === 'waiting',
    lightning: { type: 'send', hash: swap.preimageHash, sats: swap.invoiceSat, from: swap.paidAt! - MINUTE, until: swap.paidAt! + 3 * MINUTE },
  });
}

function bitcoinRow(swap: MakerV2SwapRecord, invoice: { sats: number | null; hash?: string }): ActivityItem | null {
  const progress = makerSwapProgress(swap);
  const paidAt = swap.startedAt ?? swap.createdAt;
  const refunded = swap.kind === 'submarine' && !!swap.refundTxid;
  const failed = progress.label === 'Not completed';
  if (failed && (swap.kind === 'reverse' || !swap.txid)) return null; // the payment, if any, comes back on its own
  const status: ActivityStatus = refunded ? (swap.settledAt ? 'failed' : 'pending')
    : progress.tone === 'done' ? 'confirmed' : progress.tone === 'active' || failed ? 'pending' : 'unknown';
  const base = { label: progress.label, detail: progress.detail, needsMatch: true };
  if (swap.kind === 'reverse') {
    return row(swap.id, paidAt, status, swap.claimTxid ?? swap.txid, swap.network, {
      ...base, pay: lightning(swap.invoiceAmount), receive: onchain('BTC', swap.onchainAmount), txids: present(swap.claimTxid),
      lightning: { type: 'send', hash: swap.preimageHash, sats: swap.invoiceAmount, from: paidAt - MINUTE, until: paidAt + 3 * MINUTE },
    });
  }
  return row(swap.id, paidAt, status, swap.refundTxid ?? swap.txid, swap.network, {
    ...base, pay: onchain('BTC', swap.expectedAmount), receive: lightning(invoice.sats), txids: present(swap.refundTxid),
    lock: swap.txid ? { txid: swap.txid, sats: swap.expectedAmount } : undefined,
    lightning: invoice.hash && !refunded ? { type: 'receive', hash: invoice.hash } : undefined,
  });
}

/** The paid swaps on `network`, one row each. */
export function makerSwapActivity({ onchain: swaps, bitcoin, network, invoiceOf }: {
  onchain: MakerSwap[]; bitcoin: MakerV2SwapRecord[]; network: string;
  invoiceOf: (invoice: string) => { sats: number | null; hash?: string };
}): ActivityItem[] {
  const rows: (ActivityItem | null)[] = [];
  for (const swap of swaps) {
    if (swap.network !== network) continue;
    const out = swap.kind === 'submarine' && swap.fundingStartedAt ? swaps.find(s => s.id === swap.pairedWith) : undefined;
    if (out) rows.push(pairRow(swap, out));
    else if (swap.arkade && (swap.paidAt || swap.fundingStartedAt)) rows.push(arkadeRow(swap));
    else if (swap.kind === 'reverse' && swap.paidAt && !swap.pairedWith) rows.push(paidByInvoiceRow(swap));
  }
  for (const swap of bitcoin) {
    if (swap.network === network && (swap.startedAt || swap.txid)) rows.push(bitcoinRow(swap, invoiceOf(swap.invoice)));
  }
  return rows.filter((r): r is ActivityItem => !!r);
}

/**
 * The account's row for a swap's Lightning side, by payment hash. A payment without one may be the
 * only one of that size at that time; a receipt never, as any other would pass for the swap's.
 */
function lightningMatch(items: ActivityItem[], leg: LightningLeg): ActivityItem | undefined {
  const rows = items.filter(i => i.type === leg.type && i.source === 'payment' && i.status !== 'failed' && i.layer in LAYER_NETWORK);
  const hashOf = (i: ActivityItem) => (i.paymentHash ?? i.lightningHash)?.toLowerCase();
  const exact = leg.hash ? rows.find(i => hashOf(i) === leg.hash!.toLowerCase()) : undefined;
  if (exact || leg.type === 'receive') return exact;
  const near = rows.filter(i => !hashOf(i) && i.rawSats !== undefined && i.rawSats >= leg.sats && i.rawSats <= leg.sats + Math.ceil(leg.sats * FEE_SHARE)
    && i.timestamp !== undefined && i.timestamp >= leg.from && i.timestamp <= leg.until);
  return near.length === 1 ? near[0] : undefined;
}

/** Puts each swap in place of the movements it made. */
export function foldMakerSwaps(items: ActivityItem[], swaps: ActivityItem[]): ActivityItem[] {
  let rest = items;
  const rows: ActivityItem[] = [];
  for (const item of swaps) {
    const swap = item.swap!;
    const leg = swap.lightning && lightningMatch(rest, swap.lightning);
    const isLock = (i: ActivityItem) => i.txid === swap.lock?.txid && i.type === 'send' && i.layer === 'L1' && i.rawSats === swap.lock.sats;
    const others = rest.filter(i => i !== leg && !swap.txids.includes(i.txid) && !isLock(i));
    if (swap.needsMatch && others.length === rest.length) continue;
    rest = others;
    if (!leg || leg.rawSats === undefined) { rows.push(item); continue; }
    const side: SwapSide = { ticker: 'BTC', network: LAYER_NETWORK[leg.layer]!, text: sats(leg.rawSats) };
    const known = leg.type === 'send' ? { ...swap, pay: side } : { ...swap, receive: side };
    rows.push(row(item.id.replace('maker-swap-', ''), item.timestamp!, item.status, item.txid, item.network, known));
  }
  return [...rest, ...rows];
}
