import { makerPairProgress, makerSwapProgress, makerSwapRows, visibleMakerSwaps } from './maker-swap-progress';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const NOW = 10 * 24 * 60 * 60 * 1000;
const into = (over: object = {}) => ({ id: 'a', kind: 'submarine', status: 'invoice.set', network: 'mutinynet', createdAt: NOW, startedAt: NOW, timeoutBlockHeight: 3_721_000, ...over }) as any;
const out = (over: object = {}) => into({ kind: 'reverse', status: 'swap.created', ...over });

test.each([
  [into(), 'Checking your payment'],
  [into({ status: 'transaction.mempool', txid: 'x' }), 'Sent, waiting for the network'],
  [into({ status: 'invoice.pending', txid: 'x' }), 'The maker is paying you'],
  [into({ status: 'transaction.claimed', txid: 'x' }), 'Confirming on the network'],
  [into({ status: 'transaction.claimed', txid: 'x', settledAt: 1 }), 'Completed'],
  [into({ status: 'invoice.failedToPay', txid: 'x' }), 'Not completed'],
  [into({ status: 'invoice.failedToPay', txid: 'x', refundTxid: 'r' }), 'Refund on its way'],
  [into({ status: 'invoice.failedToPay', txid: 'x', refundTxid: 'r', settledAt: 1 }), 'Refunded'],
  [out(), 'Waiting for the payment'],
  [out({ status: 'transaction.mempool' }), 'Waiting for confirmations'],
  [out({ status: 'transaction.confirmed', claimTxid: 'c' }), 'Arriving, waiting for the network'],
  [out({ status: 'invoice.settled' }), 'Needs checking'],
  [out({ status: 'invoice.settled', claimTxid: 'c' }), 'Arriving, waiting for the network'],
  [out({ status: 'invoice.settled', claimTxid: 'c', settledAt: 1 }), 'Completed'],
  [out({ status: 'swap.expired' }), 'Not completed'],
])('%#: says where a swap is', (swap, label) => { expect(makerSwapProgress(swap).label).toBe(label); });

test('a failed swap says when the bitcoin comes back, only if it was sent', () => {
  expect(makerSwapProgress(into({ status: 'swap.expired', txid: 'x' })).detail).toContain('from block 3,721,000');
  expect(makerSwapProgress(into({ status: 'swap.expired' })).detail).toContain('received no payment');
});

describe('on-chain to on-chain', () => {
  const lock = (over: object = {}) => ({ id: 'in', kind: 'submarine', asset: 'BTC', amount: 90_000, network: 'mutinynet', status: 'swap.created', createdAt: NOW, fundingStartedAt: NOW, lockTxid: 'aa', timeoutHeight: 3_721_000, pairedWith: 'out', ...over }) as any;
  const gain = (over: object = {}) => ({ id: 'out', kind: 'reverse', asset: 'USDT-RGB', amount: 41_340_000, network: 'mutinynet', status: 'swap.created', createdAt: NOW, paidAt: NOW, pairedWith: 'in', ...over }) as any;
  test.each([
    [lock(), gain(), 'Sent, waiting for the network'],
    [lock({ lockTxid: undefined }), gain(), 'Checking your payment'],
    [lock({ lockConfirmations: 1 }), gain(), 'Waiting for the maker'],
    [lock({ lockConfirmations: 1 }), gain({ lockTxid: 'bb' }), 'Waiting for confirmations'],
    [lock({ lockConfirmations: 1 }), gain({ lockTxid: 'bb', settleTxid: 'cc' }), 'Arriving, waiting for the network'],
    [lock({ lockTakenAt: 1 }), gain({ settledAt: 1 }), 'Completed'],
    [lock({ status: 'swap.expired' }), gain({ status: 'swap.expired' }), 'Waiting for your refund'],
    [lock({ settleTxid: 'dd' }), gain({ status: 'swap.expired' }), 'Refund on its way'],
    [lock({ settledAt: 1 }), gain({ status: 'swap.expired' }), 'Refunded'],
    [lock({ lockTxid: undefined, closedAt: 1 }), gain({ status: 'swap.expired' }), 'Not completed'],
  ])('%#: says where the swap is', (into, out, label) => { expect(makerPairProgress(into, out).label).toBe(label); });

  test('says which step it is on, how long is left and, at the end, the whole swap', () => {
    const row = (a: object, b: object) => makerSwapRows({ lightning: [], onchain: [lock({ costSat: 8_205, ...a }), gain(b)], network: 'mutinynet', now: NOW, lightningSatsOf: () => null })[0];
    expect(row({}, {})).toMatchObject({ step: 1, minutesLeft: 6 });
    expect(row({ lockConfirmations: 1 }, {})).toMatchObject({ step: 2, minutesLeft: 4 });
    expect(row({ lockConfirmations: 1 }, { lockTxid: 'bb', settleTxid: 'cc' })).toMatchObject({ step: 3, minutesLeft: 2, completed: false });
    expect(row({}, {}).steps!.map(s => s.title)).toEqual(['Payment sent', 'Payment confirmed', 'KaleidoSwap is sending your USDT', 'USDT in your wallet']);
    const done = row({ lockTakenAt: 1 }, { settledAt: NOW + 348_000 });
    expect(done).toMatchObject({ completed: true, tookMs: 348_000, costSat: 8_205, pay: { ticker: 'BTC', network: 'On-chain', text: '90,000 sats' }, receive: { ticker: 'USDT', network: 'RGB', text: '41.34 USDT' } });
    expect(done.steps).toBeUndefined();
    // A refund is over too, but nothing was swapped.
    expect(row({ settledAt: 1 }, { status: 'swap.expired' })).toMatchObject({ tone: 'done', completed: false });
    expect(row({ settledAt: 1 }, { status: 'swap.expired' }).steps).toBeUndefined();
  });

  test('a swap the maker did not deliver says when the payment comes back, not why the refund is refused until then', () => {
    const failed = (over: object, now: number) => makerSwapRows({ lightning: [], onchain: [lock({ status: 'swap.expired', lastError: 'HTTP 422', ...over }), gain({ status: 'swap.expired' })], network: 'mutinynet', now, lightningSatsOf: () => null })[0];
    const refundAt = NOW + 3_600_000;
    expect(failed({ refundAt }, NOW)).toMatchObject({ label: 'Waiting for your refund', error: undefined });
    expect(failed({ refundAt }, NOW).detail).toMatch(/bitcoin comes back by itself around .*\d\d/);
    expect(failed({ refundAt }, refundAt + 1)).toMatchObject({ error: 'HTTP 422', detail: expect.stringContaining('due back now') });
    expect(failed({}, NOW).detail).toContain('from block 3,721,000');
  });

  test('is one entry, listed once it was paid', () => {
    const list = (onchain: any[], network = 'mutinynet') => makerSwapRows({ lightning: [into({ id: 'ln', createdAt: NOW - 1, kind: 'submarine', expectedAmount: 26_160 })], onchain, network, now: NOW, lightningSatsOf: () => 25_000 });
    expect(list([lock(), gain()]).map(r => r.summary)).toEqual(['90,000 sats → 41.34 USDT', '26,160 sats on-chain → 25,000 sats over Lightning']);
    expect(list([lock({ fundingStartedAt: undefined }), gain({ paidAt: undefined })]).map(r => r.id)).toEqual(['ln']);
    expect(list([lock(), gain()], 'mainnet')).toEqual([]);
  });
});

test('shows paid swaps of this network: recent ones, and older ones still open', () => {
  const old = NOW - 3 * 24 * 60 * 60 * 1000;
  const swaps = [
    into({ id: 'recent' }), into({ id: 'unpaid', startedAt: undefined }), into({ id: 'elsewhere', network: 'mainnet' }),
    into({ id: 'old-done', createdAt: old, txid: 'x', status: 'transaction.claimed', settledAt: 1 }), into({ id: 'old-refund', createdAt: old, txid: 'x', status: 'swap.expired' }),
    into({ id: 'old-unproven', createdAt: old, txid: 'x', from: 'BTC', status: 'transaction.claimed' }), into({ id: 'old-other-asset', createdAt: old, txid: 'x', from: 'USDT-RGB', status: 'transaction.claimed' }),
  ];
  expect(visibleMakerSwaps(swaps, 'mutinynet', NOW).map(s => s.id)).toEqual(['recent', 'old-refund', 'old-unproven']);
});

test('a row is a completed swap only once this wallet has proof of it', () => {
  const rows = (swap: any) => makerSwapRows({ lightning: [swap], onchain: [], network: 'mutinynet', now: NOW, lightningSatsOf: () => 25_000 });
  const claimed = { status: 'transaction.claimed', txid: 'x', expectedAmount: 26_160 };
  expect(rows(into(claimed))[0]).toMatchObject({ completed: false, tone: 'active' });
  expect(rows(into({ ...claimed, settledAt: NOW }))[0]).toMatchObject({ completed: true, tone: 'done' });
  expect(rows(into({ ...claimed, settledAt: NOW, refundTxid: 'r' }))[0]).toMatchObject({ completed: false, label: 'Refunded' });
});
