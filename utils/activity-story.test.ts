import { LIGHTNING_PAYMENT_KIND, LIGHTNING_RECEIVE_KIND, LIGHTNING_REFUNDED_KIND, tellArkadeSwaps, type ArkadeSwapSummary } from './activity-story';
import type { ActivityItem } from '../services/ActivityService';

const T = 1_800_000_000; // seconds
const row = (id: string, type: 'send' | 'receive', sats: number, atSec: number, over: Partial<ActivityItem> = {}): ActivityItem => ({
  id, type, source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: String(sats), rawSats: sats,
  status: 'confirmed', timestamp: atSec * 1000, txid: id, layer: 'Arkade', account: 'ARKADE', ...over,
});
const swap = (over: Partial<ArkadeSwapSummary>): ArkadeSwapSummary => ({
  id: 'rfq:1', direction: 'send', giveSats: 3_060, takeSats: 3_000, outcome: 'paid', createdAt: T, updatedAt: T + 30, ...over,
});

test('without swaps nothing changes, and the input is never mutated', () => {
  const items = [row('a', 'send', 3_060, T)];
  expect(tellArkadeSwaps(items, [])).toBe(items);
  const told = tellArkadeSwaps(items, [swap({ fundingTxid: 'a' })]);
  expect(told[0].kind).toBe(LIGHTNING_PAYMENT_KIND);
  expect(items[0].kind).toBeUndefined();
});

test('a payment is recognised by the swap\'s funding transaction, or by its exact amount inside the swap\'s lifetime', () => {
  const byTx = tellArkadeSwaps([row('fund', 'send', 9_999, T - 5_000)], [swap({ fundingTxid: 'fund' })]);
  expect(byTx[0].kind).toBe(LIGHTNING_PAYMENT_KIND);
  const byAmount = tellArkadeSwaps([row('x', 'send', 3_060, T + 5)], [swap({})]);
  expect(byAmount[0].kind).toBe(LIGHTNING_PAYMENT_KIND);
  // Same amount long before or after the swap, or another amount, is another payment.
  for (const other of [row('x', 'send', 3_060, T - 3_600), row('x', 'send', 3_060, T + 3_600), row('x', 'send', 3_061, T + 5)]) {
    expect(tellArkadeSwaps([other], [swap({})])[0].kind).toBeUndefined();
  }
});

test('a refunded payment is one failed row: the sats coming back are folded into it', () => {
  const told = tellArkadeSwaps(
    [row('back', 'receive', 3_060, T + 25), row('fund', 'send', 3_060, T + 2), row('gift', 'receive', 3_060, T + 4_000)],
    [swap({ fundingTxid: 'fund', outcome: 'refunded' })],
  );
  expect(told.map(i => i.id)).toEqual(['fund', 'gift']);
  expect(told[0]).toMatchObject({ kind: LIGHTNING_REFUNDED_KIND, status: 'failed' });
  expect(told[1].kind).toBeUndefined(); // an equal amount received outside the swap's lifetime is someone else's
});

test('a receipt before the payment it would refund is not taken for the refund', () => {
  const told = tellArkadeSwaps([row('earlier', 'receive', 3_060, T - 20), row('fund', 'send', 3_060, T + 2)], [swap({ fundingTxid: 'fund', outcome: 'refunded' })]);
  expect(told.map(i => i.id)).toEqual(['earlier', 'fund']);
});

test('a claimed Lightning receive names the row that landed; an unpaid one names nothing', () => {
  const landed = tellArkadeSwaps([row('in', 'receive', 3_000, T + 40)], [swap({ direction: 'receive', giveSats: 3_058, takeSats: 3_000, outcome: 'claimed' })]);
  expect(landed[0].kind).toBe(LIGHTNING_RECEIVE_KIND);
  const open = tellArkadeSwaps([row('in', 'receive', 3_000, T + 40)], [swap({ direction: 'receive', giveSats: 3_058, takeSats: 3_000, outcome: 'open' })]);
  expect(open[0].kind).toBeUndefined();
});

test('each row tells one swap, and rows of other accounts are never touched', () => {
  const items = [row('a', 'send', 3_060, T + 1), row('b', 'send', 3_060, T + 2), row('spark', 'send', 3_060, T + 1, { account: 'SPARK', layer: 'Spark' })];
  const told = tellArkadeSwaps(items, [swap({ id: 'rfq:1' }), swap({ id: 'rfq:2', createdAt: T + 1 })]);
  expect(told.map(i => i.kind)).toEqual([LIGHTNING_PAYMENT_KIND, LIGHTNING_PAYMENT_KIND, undefined]);
});

test('a row carries the payment hash of its swap', () => {
  const receive = swap({ direction: 'receive', giveSats: 3_058, takeSats: 3_000, outcome: 'claimed', paymentHash: 'ab' });
  expect(tellArkadeSwaps([row('in', 'receive', 3_000, T + 40)], [receive])[0].lightningHash).toBe('ab');
  expect(tellArkadeSwaps([row('fund', 'send', 3_060, T)], [swap({ fundingTxid: 'fund', paymentHash: 'cd' })])[0].lightningHash).toBe('cd');
});
