import type { ActivityItem } from '../services/ActivityService';
import type { MakerSwap } from '../services/makerSwaps/store';
import { foldMakerSwaps, makerSwapActivity } from './maker-swap-activity';
import { arkadeSwapProgress, makerSwapRows } from './maker-swap-progress';

const T = 1_798_724_000_000;
const swap = (over: Partial<MakerSwap>): MakerSwap => ({
  id: 's', kind: 'reverse', asset: 'USDT-RGB', network: 'mutinynet', makerUrl: '', invoice: 'ln', invoiceSat: 59_000, amount: 27_000_000, preimageHash: 'aa',
  address: '', timeoutHeight: 100, keyIndex: 0, response: '', createdAt: T, status: 'swap.created', ...over,
});
const out = (over: Partial<MakerSwap> = {}) => swap({ paidAt: T, costSat: 900, arkade: { sats: 59_295, attemptId: 'swap-s' }, ...over });
const into = (over: Partial<MakerSwap> = {}) => swap({ kind: 'submarine', fundingStartedAt: T, lockTxid: 'b'.repeat(64), costSat: 800, arkade: { sats: 58_000, rfqId: 'r' }, ...over });
const rows = (s: MakerSwap) => makerSwapRows({ lightning: [], onchain: [s], network: 'mutinynet', now: T + 1_000, lightningSatsOf: () => null });

test('a swap from Arkade completes on this wallet\'s own reading, not on the maker\'s word', () => {
  expect(rows(out())).toMatchObject([{ step: 1, pay: { network: 'Arkade', text: '59,295 sats' }, receive: { ticker: 'USDT', network: 'RGB' }, costSat: 900 }]);
  expect(rows(out())[0].steps).toHaveLength(3);
  expect(arkadeSwapProgress(out({ status: 'invoice.settled' })).completed).toBeFalsy();
  expect(rows(out({ lockTxid: 'a', settleTxid: 'b', settledAt: T + 90_000 }))).toMatchObject([{ completed: true, tookMs: 90_000 }]);
});

test('a swap into Arkade completes when Arkade collected the bitcoin', () => {
  expect(rows(into())).toMatchObject([{ step: 1, pay: { ticker: 'USDT' }, receive: { network: 'Arkade', text: '58,000 sats' } }]);
  expect(rows(into({ status: 'transaction.claimed' }))[0].completed).toBeFalsy();
  expect(rows(into({ arkade: { sats: 58_000, rfqId: 'r', arrivedAt: T + 60_000 } }))).toMatchObject([{ completed: true, tookMs: 60_000 }]);
});

test('a swap that failed says where the money is', () => {
  expect(arkadeSwapProgress(out({ status: 'swap.expired' }))).toMatchObject({ label: 'Not completed', tone: 'attention' });
  expect(arkadeSwapProgress(out({ status: 'swap.expired', arkade: { sats: 1, attemptId: 'x', returnedAt: T } }))).toMatchObject({ label: 'Refunded', tone: 'done' });
});

test('is one entry in Activity, whichever side was Arkade', () => {
  const item = (over: Partial<ActivityItem>): ActivityItem => ({ id: 'x', type: 'send', source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: '1', status: 'confirmed', timestamp: T, txid: '', layer: 'Arkade', ...over });
  const fold = (items: ActivityItem[], s: MakerSwap) => foldMakerSwaps(items, makerSwapActivity({ onchain: [s], bitcoin: [], network: 'mutinynet', invoiceOf: () => ({ sats: null }) }));
  const lock = item({ id: 'lock', txid: 'b'.repeat(64), layer: 'RGB-L1', source: 'transfer' });
  const other = item({ id: 'other', txid: 'd'.repeat(64) });
  expect(fold([lock, other], into({ arkade: { sats: 58_000, rfqId: 'r', arrivedAt: T } })).map(r => r.id).sort()).toEqual(['maker-swap-s', 'other']);
  expect(fold([other], out({ settleTxid: 'c'.repeat(64), settledAt: T })).find(r => r.id === 'maker-swap-s')).toMatchObject({ type: 'swap', status: 'confirmed', swap: { pay: { network: 'Arkade' }, receive: { ticker: 'USDT' } } });
});
