import type { ActivityItem } from '../services/ActivityService';
import type { Move } from '../services/moveFunds';
import { MOVE_KIND } from './activity-story';
import { moveRow } from './move-progress';

/** The rows the two accounts list for a move: by transaction or payment hash, never by amount alone. */
function partOf(move: Move, item: ActivityItem): boolean {
  if (item.assetTicker !== 'sats' || item.status === 'failed') return false;
  const hash = (item.paymentHash ?? item.lightningHash)?.toLowerCase();
  if (move.paymentHash && hash === move.paymentHash.toLowerCase()) return true;
  if (!item.txid) return false;
  if (item.type === 'send') return item.txid === move.reference;
  // One Arkade transaction can settle several deposits.
  return item.type === 'receive' && (item.txid === move.reference || item.txid === move.arrivalTxid) && item.rawSats === move.sats;
}

/** Shows each move between the wallet's own accounts as one row, in place of what the accounts list. */
export function foldMoves(items: ActivityItem[], moves: Move[]): ActivityItem[] {
  let rest = items;
  const rows: ActivityItem[] = [];
  for (const move of moves) {
    if (move.state === 'returned') continue; // the account's own rows tell what came back
    const others = rest.filter(item => !partOf(move, item));
    // Without a row of its own the payment is unproven, or on a network that is not shown.
    if (others.length === rest.length) continue;
    rest = others;
    const { pay, receive, label, detail, txid } = moveRow(move);
    const layer = txid ? 'L1' : 'LN';
    rows.push({
      id: move.id, type: 'swap', source: 'payment', kind: MOVE_KIND, asset: 'BTC', assetName: `${pay.network} → ${receive.network}`,
      assetTicker: 'sats', assetPrecision: 0, amount: move.sats.toLocaleString('en-US'), status: move.state === 'arrived' ? 'confirmed' : 'pending',
      timestamp: move.createdAt, txid: txid ?? '', layer, account: layer, network: move.network,
      swap: { pay, receive, label, detail, costSat: move.feeSat, txids: [] },
    });
  }
  return [...rest, ...rows];
}
