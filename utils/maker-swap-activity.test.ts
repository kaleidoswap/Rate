import type { ActivityItem } from '../services/ActivityService';
import type { MakerSwap } from '../services/makerSwaps/store';
import type { MakerV2SwapRecord } from '../services/makerV2';
import { activityAmountPrefix } from './activity-presentation';
import { LIGHTNING_RECEIVE_KIND } from './activity-story';
import { activityExplorerUrl } from './explorer';
import { foldMakerSwaps, makerSwapActivity } from './maker-swap-activity';

const T = 1_798_724_000_000;
const tx = (c: string) => c.repeat(64);
const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: over.txid ?? 'x', type: 'send', source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: '1',
  status: 'confirmed', timestamp: T, txid: '', layer: 'Arkade', ...over,
});
const half = (over: Partial<MakerSwap>): MakerSwap => ({
  id: 'out', kind: 'reverse', asset: 'USDT-RGB', network: 'mutinynet', makerUrl: '', invoice: '', invoiceSat: 59_000, amount: 27_528_694,
  address: '', timeoutHeight: 100, keyIndex: 0, response: '', createdAt: T, status: 'swap.created', ...over,
});
const fold = (items: ActivityItem[], onchain: MakerSwap[], bitcoin: MakerV2SwapRecord[] = [], invoice: { sats: number | null; hash?: string } = { sats: null }) =>
  foldMakerSwaps(items, makerSwapActivity({ onchain, bitcoin, network: 'mutinynet', invoiceOf: () => invoice }));

describe('USDT paid for from another account', () => {
  const claimed = half({ paidAt: T, lockTxid: tx('a'), settleTxid: tx('b'), settledAt: T + 9 });
  const paid = item({ id: 'arkade', txid: tx('c'), rawSats: 59_295, timestamp: T + 11_000 });
  const claim = item({ id: 'claim', txid: tx('b'), layer: 'RGB-L1', source: 'transfer' });
  const receipt = item({ id: 'receipt', txid: tx('b'), layer: 'RGB-L1', source: 'transfer', type: 'receive' });

  test('is one row with both sides, in place of the payment and the claim', () => {
    const other = item({ id: 'other', txid: tx('d') });
    const rows = fold([paid, claim, receipt, other], [claimed]);
    expect(rows.map(r => r.id)).toEqual(['other', 'maker-swap-out']);
    expect(rows[1]).toMatchObject({
      type: 'swap', status: 'confirmed', amount: '27.528694', assetTicker: 'USDT', assetName: '59,295 sats → 27.528694 USDT', txid: tx('b'),
      swap: { label: 'Completed', pay: { ticker: 'BTC', network: 'Arkade', text: '59,295 sats' }, receive: { network: 'RGB' } },
    });
    expect(activityAmountPrefix(rows[1])).toBe('+');
    expect(activityExplorerUrl(rows[1])).toContain(tx('b'));
  });

  test('leaves payments alone when two could be the one', () => {
    const twin = item({ id: 'twin', txid: tx('e'), rawSats: 59_100, timestamp: T + 20_000 });
    const rows = fold([paid, twin, claim], [claimed]);
    expect(rows.map(r => r.id)).toEqual(['arkade', 'twin', 'maker-swap-out']);
    expect(rows[2].swap!.pay).toMatchObject({ network: 'Lightning', text: '59,000 sats' });
  });

  test.each([
    ['another size', { rawSats: 70_000 }], ['less than the invoice', { rawSats: 58_999 }], ['another time', { timestamp: T + 10 * 60_000 }],
    ['a failed payment', { status: 'failed' as const }], ['another invoice', { paymentHash: tx('9') }], ['another Arkade swap', { lightningHash: tx('9') }],
  ])('keeps a payment of %s', (_name, over) => {
    expect(fold([{ ...paid, ...over }], [claimed])).toHaveLength(2);
  });

  test('a payment hash settles which payment it was', () => {
    const exact = { ...paid, id: 'exact', paymentHash: tx('f'), timestamp: undefined };
    expect(fold([paid, exact], [{ ...claimed, preimageHash: tx('F') }]).map(r => r.id)).toEqual(['arkade', 'maker-swap-out']);
  });

  test('an attempt no account paid is not shown', () => {
    expect(fold([], [half({ paidAt: T })])).toEqual([]);
    expect(fold([paid], [half({ paidAt: T })])[0]).toMatchObject({ status: 'pending', swap: { label: 'Waiting for the maker' } });
    expect(fold([paid], [half({ paidAt: T, status: 'swap.expired' })])).toEqual([paid]);
    expect(fold([paid], [half({})])).toEqual([paid]);
  });
});

describe('on-chain to on-chain', () => {
  const into = half({ id: 'into', kind: 'submarine', asset: 'BTC', amount: 59_722, pairedWith: 'out', fundingStartedAt: T, lockTxid: tx('1'), costSat: 900 });
  const out = half({ pairedWith: 'into', paidAt: T });
  const lock = item({ id: 'lock', txid: tx('1'), layer: 'L1', source: 'onchain' });
  const back = item({ id: 'back', txid: tx('2'), layer: 'L1', source: 'onchain', type: 'receive' });

  test('a refund is one row about what was paid', () => {
    const rows = fold([lock, back], [{ ...into, status: 'invoice.failedToPay', settleTxid: tx('2'), settledAt: T }, { ...out, status: 'transaction.failed' }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'failed', amount: '59,722', assetTicker: 'sats', swap: { label: 'Refunded' } });
    expect(activityAmountPrefix(rows[0])).toBe('');
  });

  test('follows the swap from payment to arrival', () => {
    expect(fold([lock], [into, out])).toMatchObject([{ status: 'pending', swap: { label: 'Sent, waiting for the network' } }]);
    expect(fold([lock], [{ ...into, status: 'swap.expired' }, out])).toMatchObject([{ status: 'pending', swap: { label: 'Not completed' } }]);
    expect(fold([], [{ ...into, lockTxid: undefined }, out])).toMatchObject([{ status: 'unknown', swap: { label: 'Checking your payment' } }]);
    expect(fold([lock], [into, { ...out, lockTxid: tx('3'), settleTxid: tx('4'), settledAt: T }])).toMatchObject([{ status: 'confirmed', swap: { costSat: 900 } }]);
  });

  test('a swap that never left the wallet, was never paid or is on another network is not shown', () => {
    expect(fold([], [{ ...into, lockTxid: undefined, closedAt: T }, out])).toEqual([]);
    expect(fold([], [{ ...into, fundingStartedAt: undefined }, { ...out, paidAt: undefined }])).toEqual([]);
    expect(fold([lock], [{ ...into, network: 'mainnet' }, { ...out, network: 'mainnet' }])).toEqual([lock]);
  });
});

describe('bitcoin between on-chain and Lightning', () => {
  const base = { makerUrl: '', from: 'BTC', to: 'BTC', invoice: 'lnbc', timeoutBlockHeight: 100, keyIndex: 0, createdAt: T, startedAt: T, network: 'mutinynet' as const };
  const toLightning = { ...base, id: 's', kind: 'submarine', address: '', expectedAmount: 26_160, refundPublicKey: '', status: 'invoice.settled', txid: tx('1') } as MakerV2SwapRecord;
  const toChain = { ...base, id: 'r', kind: 'reverse', invoiceAmount: 26_000, lockupAddress: '', onchainAmount: 25_000, claimPublicKey: '', preimageHash: tx('f'), status: 'invoice.settled', claimTxid: tx('2'), settledAt: T + 9 } as MakerV2SwapRecord;
  const lock = item({ id: 'lock', txid: tx('1'), layer: 'L1', source: 'onchain', rawSats: 26_160 });

  test('joins the receipt of its own invoice, and no other', () => {
    const invoice = { sats: 25_000, hash: tx('e') };
    const receipt = item({ id: 'in', type: 'receive', rawSats: 24_950, kind: LIGHTNING_RECEIVE_KIND, lightningHash: tx('e') });
    expect(fold([lock, receipt], [], [toLightning], invoice)).toMatchObject([{ status: 'confirmed', swap: { pay: { text: '26,160 sats' }, receive: { network: 'Arkade', text: '24,950 sats' } } }]);
    for (const other of [{ ...receipt, lightningHash: undefined }, { ...receipt, lightningHash: tx('9') }]) {
      expect(fold([lock, other], [], [toLightning], invoice)).toEqual([lock, other]);
    }
  });

  test('joins a Spark payment and its on-chain arrival', () => {
    const spark = item({ id: 'spark', layer: 'Spark', paymentHash: tx('f'), rawSats: 26_010 });
    const arrival = item({ id: 'arrival', type: 'receive', layer: 'L1', source: 'onchain', txid: tx('2') });
    expect(fold([spark, arrival], [], [toChain])).toMatchObject([{ id: 'maker-swap-r', swap: { pay: { network: 'Spark', text: '26,010 sats' } } }]);
  });

  test('a refund is one row', () => {
    const refunded = { ...toLightning, status: 'swap.expired', refundTxid: tx('3'), settledAt: T } as MakerV2SwapRecord;
    expect(fold([lock, item({ txid: tx('3'), type: 'receive', layer: 'L1', source: 'onchain' })], [], [refunded], { sats: 25_000 })).toMatchObject([{ status: 'failed', amount: '26,160' }]);
  });

  test('a record no account of this wallet knows is not shown', () => {
    expect(fold([], [], [toLightning, toChain])).toEqual([]);
    expect(fold([lock], [], [{ ...toLightning, startedAt: undefined, txid: undefined } as MakerV2SwapRecord])).toEqual([lock]);
  });

  test.each([
    ['a receipt', { type: 'receive' as const }], ['another amount', { rawSats: 50_000 }], ['another account', { layer: 'Spark' as const }],
  ])('a txid from the maker cannot hide %s', (_name, over) => {
    const mine = { ...lock, ...over };
    expect(fold([mine], [], [toLightning], { sats: 25_000 })).toEqual([mine]);
  });

  test('the maker\'s own lock never hides a movement', () => {
    const mine = item({ id: 'mine', type: 'receive', txid: tx('7'), layer: 'L1', source: 'onchain' });
    expect(fold([mine], [], [{ ...toChain, txid: tx('7') } as MakerV2SwapRecord])).toEqual([mine]);
    expect(fold([mine], [half({ paidAt: T, lockTxid: tx('7'), settleTxid: tx('b'), settledAt: T })])[0]).toBe(mine);
  });

  test('the maker saying it is finished does not complete a swap', () => {
    const spark = item({ id: 'spark', layer: 'Spark', paymentHash: tx('f'), rawSats: 26_010 });
    expect(fold([spark], [], [{ ...toChain, settledAt: undefined } as MakerV2SwapRecord])).toMatchObject([{ status: 'pending', swap: { label: 'Arriving, waiting for the network' } }]);
    expect(fold([spark], [], [{ ...toChain, settledAt: undefined, claimTxid: undefined } as MakerV2SwapRecord])).toMatchObject([{ status: 'unknown', swap: { label: 'Needs checking' } }]);
    expect(fold([lock], [], [toLightning], { sats: 25_000 })).toEqual([lock]);
    const arriving = item({ id: 'in', type: 'receive', rawSats: 25_000, paymentHash: tx('e'), status: 'pending' });
    expect(fold([lock, arriving], [], [toLightning], { sats: 25_000, hash: tx('e') })).toEqual([lock, arriving]);
  });

  test('a failed payment keeps its own row', () => {
    const failed = item({ id: 'spark', layer: 'Spark', paymentHash: tx('f'), rawSats: 26_010, status: 'failed' });
    expect(fold([failed], [], [{ ...toChain, status: 'swap.created', claimTxid: undefined, settledAt: undefined } as MakerV2SwapRecord])).toEqual([failed]);
  });
});
