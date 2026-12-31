import type { ActivityItem } from '../services/ActivityService';
import type { Move } from '../services/moveFunds';
import { activityAmountPrefix, activitySwapNote } from './activity-presentation';
import { foldMoves } from './move-activity';

jest.mock('../services/moveFunds', () => ({
  MOVE_ACCOUNT_NAME: { onchain: 'On-chain', arkade: 'Arkade', spark: 'Spark' },
  moveRoute: (a: string, b: string) => ({ instant: a !== 'onchain' && b !== 'onchain' }),
}));

const tx = (c: string) => c.repeat(64);
const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: over.id ?? over.txid ?? 'x', type: 'send', source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: '20,000', rawSats: 20_000,
  status: 'confirmed', timestamp: 1, txid: '', layer: 'L1', ...over,
});
const move = (over: Partial<Move> = {}): Move => ({
  id: 'm', from: 'onchain', to: 'arkade', network: 'mutinynet', sats: 20_000, feeSat: 160, totalSat: 20_160, sourceId: 'rgb-btc', state: 'arrived', createdAt: 5, reference: tx('a'), arrivalTxid: tx('b'), ...over,
});
const ids = (items: ActivityItem[]) => items.map(i => i.id);

test('a deposit is one row in place of the payment and the receipt', () => {
  const sent = item({ id: 'sent', txid: tx('a') });
  const got = item({ id: 'got', txid: tx('b'), type: 'receive', layer: 'Arkade' });
  // Settled in the same Arkade transaction, but another deposit.
  const other = item({ id: 'other', txid: tx('b'), type: 'receive', layer: 'Arkade', rawSats: 7_000 });
  const rows = foldMoves([sent, got, other], [move()]);
  expect(ids(rows)).toEqual(['other', 'm']);
  expect(rows[1]).toMatchObject({ status: 'confirmed', kind: 'move-funds', assetName: 'On-chain → Arkade', txid: tx('a'), layer: 'L1', swap: { costSat: 160, pay: { text: '20,160 sats' }, receive: { network: 'Arkade' } } });
  expect(activityAmountPrefix(rows[1])).toBe('');
  expect(activitySwapNote(rows[1])).toBe('On-chain → Arkade');
});

test('a Lightning move joins both accounts by payment hash', () => {
  const spark = move({ from: 'arkade', to: 'spark', state: 'arrived', paymentHash: 'AB', reference: 'f', arrivalTxid: undefined });
  const rows = foldMoves([item({ id: 'out', layer: 'Arkade', txid: 'z', lightningHash: 'ab' }), item({ id: 'in', type: 'receive', layer: 'Spark', txid: 'y', paymentHash: 'ab' }), item({ id: 'same-size', type: 'receive', layer: 'Spark', txid: 'w', paymentHash: 'cd' })], [spark]);
  expect(ids(rows)).toEqual(['same-size', 'm']);
  expect(rows[1]).toMatchObject({ layer: 'LN', txid: '' });
});

test('a move that came back, or that no account lists, adds nothing', () => {
  const sent = item({ id: 'sent', txid: tx('a') });
  expect(ids(foldMoves([sent], [move({ state: 'returned' })]))).toEqual(['sent']);
  expect(ids(foldMoves([item({ id: 'else', txid: tx('c') })], [move()]))).toEqual(['else']);
});
