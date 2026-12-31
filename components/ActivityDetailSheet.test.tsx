import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockCancel = jest.fn(async () => true);
const mockRefreshTransfers = jest.fn(async (_adapter: unknown) => {});
const mockDispatch = jest.fn();
let mockSwapHistory: any[] = [];
jest.mock('../store/hooks', () => ({
  useAppSelector: (f: any) => f({ settings: { bitcoinUnit: 'sats' }, swap: { swapHistory: mockSwapHistory } }),
  useAppDispatch: () => mockDispatch,
}));
const mockCheckSwap = jest.fn();
jest.mock('../services/orchestra/flashnetSwapStatus', () => ({
  canCheckFlashnetSwap: (order: any) => !!order && (!!order.orderId || !!order.quoteId),
  checkFlashnetSwap: (order: unknown) => mockCheckSwap(order),
}));
jest.mock('../services/paymentProofs', () => ({ findPaymentProof: jest.fn(async () => null) }));
jest.mock('../services/TxAccelerationService', () => ({ accelerationTarget: () => null }));
jest.mock('./AccelerationPanel', () => ({ AccelerationPanel: () => null }));
const mockDelete = jest.fn(async () => true);
jest.mock('../services/rgbWallet', () => ({
  cancelRgbTransfer: (...args: any[]) => mockCancel(...(args as [])),
  deleteRgbTransfer: (...args: any[]) => mockDelete(...(args as [])),
  refreshRgbTransfers: (adapter: unknown) => mockRefreshTransfers(adapter),
}));
let mockCaps: any = {};
const mockGetConnectionInfo = jest.fn(async () => ({ network: 'signet' }));
jest.mock('../services/protocols', () => ({
  rgbAccountAdapter: () => ({
    protocolName: 'RGB_L1',
    isConnected: () => true,
    listTransfers: jest.fn(),
    getConnectionInfo: mockGetConnectionInfo,
    account: { failTransfer: jest.fn(), refreshTransfers: jest.fn(), capabilities: () => mockCaps },
  }),
}));

jest.mock('../services/mindIntents/model', () => ({ localTextModel: () => ({ ready: () => false, complete: jest.fn() }) }));
jest.mock('./Sheet', () => ({ Sheet: ({ visible, children, title }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View><Text>{title}</Text>{children}</View> : null;
} }));

import { ActivityDetailSheet } from './ActivityDetailSheet';
import type { ActivityItem } from '../services/ActivityService';

const item = (rgbTransfer: ActivityItem['rgbTransfer']): ActivityItem => ({
  id: 'transfer-x', type: 'receive', source: 'transfer', asset: 'rgb:a', assetName: 'Tether', assetTicker: 'USDT', assetPrecision: 6,
  amount: '5', status: 'pending', txid: '', layer: 'RGB-L1', network: 'signet', account: 'RGB', rgbTransfer,
});

test('a transfer waiting for the sender shows its progress and can be cancelled after confirming', async () => {
  const onRefresh = jest.fn(async () => true);
  const screen = render(<ActivityDetailSheet item={item({ status: 'waiting-counterparty', direction: 'incoming', batchTransferIdx: 7 })} onClose={jest.fn()} onRefresh={onRefresh} />);
  expect(screen.getByText('Waiting for sender')).toBeTruthy();
  expect(screen.getByText('Check status')).toBeTruthy();
  expect(screen.getByText(/Your invoice is open/)).toBeTruthy();
  fireEvent.press(screen.getByText('Cancel invoice'));
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2];
  await act(async () => { await buttons.find((b: any) => b.text === 'Cancel transfer').onPress(); });
  expect(mockCancel).toHaveBeenCalledWith(expect.anything(), 7);
  expect(onRefresh).toHaveBeenCalled();
  expect(screen.getByText('Cancelled.')).toBeTruthy();
  expect(screen.queryByText('Check status')).toBeNull();
});

test('checking a pending RGB transfer syncs the account and refreshes Activity', async () => {
  mockRefreshTransfers.mockClear();
  const onRefresh = jest.fn(async () => true);
  const pending = item({ status: 'waiting-counterparty', direction: 'outgoing', batchTransferIdx: 7 });
  const screen = render(<ActivityDetailSheet item={pending} onClose={jest.fn()} onRefresh={onRefresh} />);
  expect(screen.getByText('Waiting for recipient')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Check status')); });
  expect(mockRefreshTransfers).toHaveBeenCalledTimes(1);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  screen.rerender(<ActivityDetailSheet item={{ ...pending, rgbTransfer: { status: 'waiting-confirmations', direction: 'outgoing' } }} onClose={jest.fn()} onRefresh={onRefresh} />);
  expect(screen.queryByText('Waiting for recipient')).toBeNull();
  expect(screen.getByText('Waiting for confirmations')).toBeTruthy();
});

test('keeps the last known RGB status when checking fails and lets the user retry', async () => {
  mockRefreshTransfers.mockRejectedValueOnce(new Error('offline'));
  const onRefresh = jest.fn(async () => true);
  const screen = render(<ActivityDetailSheet item={item({ status: 'waiting-confirmations', direction: 'incoming' })} onClose={jest.fn()} onRefresh={onRefresh} />);
  await act(async () => { fireEvent.press(screen.getByText('Check status')); });
  expect(screen.getByText(/Could not check this transfer/)).toBeTruthy();
  expect(screen.getByText('Waiting for confirmations')).toBeTruthy();
  expect(onRefresh).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByText('Check status')); });
  expect(screen.queryByText(/Could not check this transfer/)).toBeNull();
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test('a transfer already in a transaction can’t be cancelled', () => {
  const screen = render(<ActivityDetailSheet item={item({ status: 'waiting-confirmations', direction: 'incoming', batchTransferIdx: 7 })} onClose={jest.fn()} />);
  expect(screen.getByText('Waiting for confirmations')).toBeTruthy();
  expect(screen.queryByText('Cancel invoice')).toBeNull();
});

test('rgb-lib’s newer steps read in plain words and can’t be cancelled', () => {
  const safe = render(<ActivityDetailSheet item={item({ status: 'waiting-safe-height', direction: 'incoming', batchTransferIdx: 7 })} onClose={jest.fn()} />);
  expect(safe.getByText('Waiting for more blocks')).toBeTruthy();
  expect(safe.queryByText('Cancel invoice')).toBeNull();
  const broadcast = render(<ActivityDetailSheet item={item({ status: 'waiting-broadcast', direction: 'outgoing', batchTransferIdx: 7 })} onClose={jest.fn()} />);
  expect(broadcast.getByText('About to be broadcast')).toBeTruthy();
  expect(broadcast.getByText(/about to be broadcast\./)).toBeTruthy();
});

test('a failed transfer can be removed from history where the wallet can, after confirming', async () => {
  const failed = item({ status: 'failed', direction: 'outgoing', batchTransferIdx: 4 });
  expect(render(<ActivityDetailSheet item={failed} onClose={jest.fn()} />).queryByText('Remove from history')).toBeNull();
  mockCaps = { deleteTransfers: true };
  const onClose = jest.fn();
  const onRefresh = jest.fn(async () => true);
  const screen = render(<ActivityDetailSheet item={failed} onClose={onClose} onRefresh={onRefresh} />);
  expect(screen.queryByText('Cancel transfer')).toBeNull();
  fireEvent.press(screen.getByText('Remove from history'));
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2];
  await act(async () => { await buttons.find((b: any) => b.text === 'Remove').onPress(); });
  expect(mockDelete).toHaveBeenCalledWith(expect.anything(), 4);
  expect(onRefresh).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
  mockCaps = {};
});

test('technical details stay collapsed until requested', () => {
  const screen = render(<ActivityDetailSheet item={{ ...item(undefined), txid: 'receipt-id', status: 'confirmed' }} onClose={jest.fn()} onRefresh={jest.fn()} />);
  expect(screen.queryByText('receipt-id')).toBeNull();
  expect(screen.queryByText('Check status')).toBeNull();
  fireEvent.press(screen.getByText('Payment details'));
  expect(screen.getByText('receipt-id')).toBeTruthy();
  fireEvent.press(screen.getByText('Hide details'));
  expect(screen.queryByText('receipt-id')).toBeNull();
});

test('successful cancellation immediately enables removal even before refreshed history arrives', async () => {
  mockCaps = { deleteTransfers: true };
  const screen = render(<ActivityDetailSheet item={item({ status: 'waiting-counterparty', direction: 'outgoing', batchTransferIdx: 7 })} onClose={jest.fn()} />);
  fireEvent.press(screen.getByText('Cancel transfer'));
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2];
  await act(async () => { await buttons.find((b: any) => b.text === 'Cancel transfer').onPress(); });
  expect(screen.queryByText('Cancel transfer')).toBeNull();
  expect(screen.getByText('Remove from history')).toBeTruthy();
  expect(screen.getByText('Cancelled')).toBeTruthy();
  mockCaps = {};
});

test('a rejected cancellation does not enable deletion', async () => {
  mockCaps = { deleteTransfers: true };
  mockCancel.mockResolvedValueOnce(false);
  const screen = render(<ActivityDetailSheet item={item({ status: 'waiting-counterparty', direction: 'outgoing', batchTransferIdx: 7 })} onClose={jest.fn()} />);
  fireEvent.press(screen.getByText('Cancel transfer'));
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2];
  await act(async () => { await buttons.find((b: any) => b.text === 'Cancel transfer').onPress(); });
  expect(screen.queryByText('Remove from history')).toBeNull();
  expect(screen.getByText('This transfer can no longer be cancelled.')).toBeTruthy();
  mockCaps = {};
});

test('details are condensed: the asset id can be copied, no "Not provided" fee, one line for method and network', () => {
  const settled = { ...item({ status: 'settled', direction: 'incoming', batchTransferIdx: 7 }), asset: 'rgb:2dkSTbr-jFhznbPmo-TQafzswCN-av4gTsJjX-ttx6CNou5-M98k', status: 'confirmed' as const,
    txid: 'b9e837f55fba60daca3fb583953b546b33ad4aa2493812126a054925f56c9345' };
  const screen = render(<ActivityDetailSheet item={settled} onClose={jest.fn()} />);
  fireEvent.press(screen.getByText('Payment details'));
  expect(screen.getByText('Asset ID')).toBeTruthy();
  expect(screen.getByText('rgb:2dkSTbr-…ou5-M98k')).toBeTruthy();
  expect(screen.getByText('Tether (USDT)')).toBeTruthy();
  expect(screen.getByText('RGB · signet')).toBeTruthy();
  expect(screen.getByText('Completed')).toBeTruthy();
  expect(screen.queryByText('Settled')).toBeNull();
  expect(screen.queryByText(/Not provided/)).toBeNull();
  expect(screen.queryByText('Account')).toBeNull();
  expect(screen.getByText('b9e837f5…f56c9345')).toBeTruthy();
});

describe('a Flashnet swap the provider had not confirmed', () => {
  const swapItem: any = { id: 'swap-rfq1', type: 'swap', source: 'swap', asset: 'USDB', assetName: '1,000 sats → ≈ 1 USDB', assetTicker: 'USDB', assetPrecision: 0, amount: '≈ 1', status: 'pending', timestamp: Date.now(), txid: 'rfq1', layer: 'Swap' };
  const record = (provider_order?: unknown) => ({ rfq_id: 'rfq1', swap_string: '', status: 'pending', created_at: 1, updated_at: 1, venue: 'flashnet', provider_order });
  beforeEach(() => { mockDispatch.mockClear(); mockCheckSwap.mockReset(); });
  afterEach(() => { mockSwapHistory = []; });

  test('with its references it can be checked again, and the outcome is saved', async () => {
    mockSwapHistory = [record({ quoteId: 'q', depositTxid: 't' })];
    mockCheckSwap.mockResolvedValue({ status: 'completed', order: { quoteId: 'q', depositTxid: 't', orderId: 'o' } });
    const screen = render(<ActivityDetailSheet item={swapItem} onClose={jest.fn()} />);
    expect(screen.getByText('This swap was not confirmed')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('Check again')); });
    expect(mockCheckSwap).toHaveBeenCalledWith({ quoteId: 'q', depositTxid: 't' });
    expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'swap/updateHistoryEntry',
      payload: { rfq_id: 'rfq1', patch: expect.objectContaining({ status: 'completed', provider_order: { quoteId: 'q', depositTxid: 't', orderId: 'o' } }) },
    }));
  });

  test('without references it says what to look at and can only be removed, after confirming', () => {
    mockSwapHistory = [record()];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear(); // earlier tests in this file spy on it too
    const onClose = jest.fn();
    const screen = render(<ActivityDetailSheet item={swapItem} onClose={onClose} />);
    expect(screen.queryByText('Check again')).toBeNull();
    expect(screen.getByText(/Look at your balance/)).toBeTruthy();
    fireEvent.press(screen.getByText('Remove from Activity'));
    expect(mockDispatch).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as { text: string; onPress?: () => void }[];
    buttons.find(b => b.text === 'Remove')!.onPress!();
    expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'swap/removeFromHistory', payload: 'rfq1' }));
    expect(onClose).toHaveBeenCalled();
    alert.mockRestore();
  });

  test('a completed swap shows none of this', () => {
    mockSwapHistory = [{ ...record(), status: 'completed' }];
    const screen = render(<ActivityDetailSheet item={{ ...swapItem, status: 'confirmed' }} onClose={jest.fn()} />);
    expect(screen.queryByText('This swap was not confirmed')).toBeNull();
  });
});

test('a swap with the maker shows both sides and its transaction, a refunded one only what was paid', () => {
  const swap: ActivityItem = {
    id: 'maker-swap-1', type: 'swap', source: 'swap', asset: 'USDT', assetName: '59,295 sats → 27.5 USDT', assetTicker: 'USDT', assetPrecision: 0, amount: '27.5',
    status: 'confirmed', txid: 'a'.repeat(64), layer: 'Swap', account: 'KaleidoSwap', network: 'mutinynet',
    swap: { pay: { ticker: 'BTC', network: 'Arkade', text: '59,295 sats' }, receive: { ticker: 'USDT', network: 'RGB', text: '27.5 USDT' }, label: 'Completed', txids: [] },
  };
  const screen = render(<ActivityDetailSheet item={swap} onClose={jest.fn()} />);
  expect(screen.getByText('+27.5 USDT')).toBeTruthy();
  expect(screen.getByText('−59,295 sats')).toBeTruthy();
  fireEvent.press(screen.getByText('Swap details'));
  expect(screen.getByText('59,295 sats · Arkade')).toBeTruthy();
  expect(screen.getByText('27.5 USDT · RGB')).toBeTruthy();
  expect(screen.getByLabelText('View in explorer')).toBeTruthy();

  screen.rerender(<ActivityDetailSheet item={{ ...swap, id: 'maker-swap-2', status: 'failed', amount: '59,295', assetTicker: 'sats', swap: { ...swap.swap!, label: 'Refunded', detail: 'The swap did not complete.' } }} onClose={jest.fn()} />);
  expect(screen.getByText('Refunded')).toBeTruthy();
  expect(screen.getByText('The swap did not complete.')).toBeTruthy();
  fireEvent.press(screen.getByText('Swap details'));
  expect(screen.queryByText('You receive')).toBeNull();
});
