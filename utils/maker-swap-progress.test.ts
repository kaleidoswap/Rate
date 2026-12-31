import { makerSwapProgress, makerSwapToPay, visibleMakerSwaps } from './maker-swap-progress';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const NOW = 10 * 24 * 60 * 60 * 1000;
const into = (over: object = {}) => ({ id: 'a', kind: 'submarine', status: 'invoice.set', network: 'mutinynet', createdAt: NOW, startedAt: NOW, timeoutBlockHeight: 3_721_000, ...over }) as any;
const out = (over: object = {}) => into({ kind: 'reverse', status: 'swap.created', ...over });

test.each([
  [into(), 'Waiting for your payment'],
  [into({ status: 'transaction.mempool', txid: 'x' }), 'Sent, waiting for the network'],
  [into({ status: 'invoice.pending', txid: 'x' }), 'The maker is paying you'],
  [into({ status: 'transaction.claimed', txid: 'x' }), 'Completed'],
  [into({ status: 'invoice.failedToPay', txid: 'x' }), 'Not completed'],
  [into({ status: 'invoice.failedToPay', txid: 'x', refundTxid: 'r' }), 'Refund on its way'],
  [into({ status: 'invoice.failedToPay', txid: 'x', refundTxid: 'r', settledAt: 1 }), 'Refunded'],
  [out(), 'Waiting for the payment'],
  [out({ status: 'transaction.mempool' }), 'Waiting for confirmations'],
  [out({ status: 'transaction.confirmed', claimTxid: 'c' }), 'Arriving, waiting for the network'],
  [out({ status: 'invoice.settled' }), 'Completed'],
  [out({ status: 'swap.expired' }), 'Not completed'],
])('%#: says where a swap is', (swap, label) => { expect(makerSwapProgress(swap).label).toBe(label); });

test('a failed swap says when the bitcoin comes back, only if it was sent', () => {
  expect(makerSwapProgress(into({ status: 'swap.expired', txid: 'x' })).detail).toContain('from block 3,721,000');
  expect(makerSwapProgress(into({ status: 'swap.expired' })).detail).toContain('received no payment');
});

test('offers the invoice or address again only while the user still has to pay it elsewhere', () => {
  expect(makerSwapToPay(out({ external: true, invoice: 'lntbs1' }), NOW)).toBe('lntbs1');
  expect(makerSwapToPay(into({ external: true, address: 'tb1' }), NOW)).toBe('tb1');
  expect(makerSwapToPay(out({ invoice: 'lntbs1' }), NOW)).toBeNull();
  expect(makerSwapToPay(out({ external: true, invoice: 'lntbs1', status: 'transaction.mempool' }), NOW)).toBeNull();
  expect(makerSwapToPay(into({ external: true, address: 'tb1', txid: 'x' }), NOW)).toBeNull();
  expect(makerSwapToPay(out({ external: true, invoice: 'lntbs1' }), NOW + 30 * 60 * 1000)).toBeNull();
});

test('shows paid swaps of this network: recent ones, and older ones still open', () => {
  const old = NOW - 3 * 24 * 60 * 60 * 1000;
  const swaps = [
    into({ id: 'recent' }), into({ id: 'unpaid', startedAt: undefined }), into({ id: 'elsewhere', network: 'mainnet' }),
    into({ id: 'old-done', createdAt: old, txid: 'x', status: 'transaction.claimed' }), into({ id: 'old-refund', createdAt: old, txid: 'x', status: 'swap.expired' }),
  ];
  expect(visibleMakerSwaps(swaps, 'mutinynet', NOW).map(s => s.id)).toEqual(['recent', 'old-refund']);
});
