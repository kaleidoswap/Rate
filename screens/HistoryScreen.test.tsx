import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import HistoryScreen from './HistoryScreen';
import type { ActivityItem } from '../services/ActivityService';
const mockItems = [
  { id: 'one', type: 'send', source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: '5,000', rawSats: 5000, txid: 'hash-one', status: 'confirmed', layer: 'LN', timestamp: Date.now() - 86400000 },
  { id: 'two', type: 'receive', source: 'payment', asset: 'BTC', assetTicker: 'sats', assetPrecision: 0, amount: '100', txid: 'hash-two', status: 'confirmed', layer: 'LN', timestamp: Date.now() - 40 * 86400000 },
];
jest.mock('../store/hooks', () => ({ useAppSelector: (f: any) => f({ wallet: { activeWallet: { id: 1 } }, swap: { swapHistory: [] }, assets: { rgbAssets: [] } }) }));
jest.mock('../hooks/usePolicy', () => ({ usePolicy: () => ({ showNetworks: false }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../hooks/useActivityFeed', () => ({ useActivityFeed: () => ({ items: mockItems, updating: false, result: null, refresh: jest.fn() }) }));
let mockPending: any[] = [];
const mockDismissPending = jest.fn(async () => true);
jest.mock('../services/kaleidoPay/activity', () => ({
  loadPendingPaymentActivity: async () => mockPending, loadSwapAttemptActivity: async () => [], PAYMENT_ATTEMPT_KIND: 'payment-attempt',
  paymentAttemptIdOf: (item: any) => item.kind === 'payment-attempt' ? item.id.replace('payment-attempt-', '') : undefined,
  dismissPendingPayment: (...args: any[]) => (mockDismissPending as any)(...args),
}));
jest.mock('../services/contactHistory', () => ({ walletContactEvents: async () => [{ direction: 'sent', contactName: 'Alice', reference: 'hash-one' }] }));
jest.mock('../services/agentWallet/store', () => ({ AgentWalletStore: class { entries = async () => []; } }));
jest.mock('../components/ActivityDetailSheet', () => ({ ActivityDetailSheet: ({ item }: { item: ActivityItem | null }) => {
  const { Text } = require('react-native');
  return item && <><Text>Details {item.id}</Text>{item.rgbTransfer && <Text>Status {item.rgbTransfer.status}</Text>}</>;
} }));
jest.mock('../components/Sheet', () => ({ Sheet: ({ visible, children, footer }: any) => visible ? <>{children}{footer}</> : null }));
beforeAll(() => { (require('react-native') as any).SectionList = ({ sections, renderItem, renderSectionHeader, ListEmptyComponent }: any) => sections.length ? sections.map((section: any) => <React.Fragment key={section.title}>{renderSectionHeader({ section })}{section.data.map((item: any) => <React.Fragment key={item.id}>{renderItem({ item })}</React.Fragment>)}</React.Fragment>) : ListEmptyComponent; });
test('search opens from the header, filters the rows, and rows open their detail', async () => {
  const ui = render(<HistoryScreen />);
  await act(async () => {});
  expect(ui.queryByLabelText('Search activity')).toBeTruthy();
  fireEvent.press(ui.getByLabelText('Search activity'));
  expect(ui.getByLabelText('Search activity')).toBeTruthy(); // the placeholder labels the input
  expect(ui.getByLabelText(/Alice.*Open details/)).toBeTruthy();
  fireEvent.changeText(ui.getByLabelText('Search activity'), '100');
  expect(ui.queryByLabelText(/Alice.*Open details/)).toBeNull();
  expect(ui.getByLabelText(/100 sats.*Open details/)).toBeTruthy();
  fireEvent.press(ui.getByLabelText('Clear search'));
  expect(ui.getByLabelText(/Alice.*Open details/)).toBeTruthy();
  fireEvent.press(ui.getByLabelText(/Alice.*Open details/));
  expect(ui.getByText('Details one')).toBeTruthy();
});
test('filter sheet: period chips filter the list, show active chips and reset', async () => {
  const ui = render(<HistoryScreen />); await act(async () => {});
  expect(ui.queryByText('7 days')).toBeNull();
  expect(ui.getByText('Swaps')).toBeTruthy();
  fireEvent.press(ui.getByLabelText('Filters'));
  fireEvent.press(ui.getByText('7 days'));
  expect(ui.queryByLabelText(/100 sats.*Open details/)).toBeNull();
  expect(ui.getByLabelText(/5,000 sats.*Open details/)).toBeTruthy();
  fireEvent.press(ui.getByText('Show 1 result'));
  expect(ui.queryByText('7 days')).toBeNull();
  // The active filter shows as a removable chip under the header.
  expect(ui.getByLabelText('Remove filter Last 7 days')).toBeTruthy();
  fireEvent.press(ui.getByLabelText('Filters, 1 active'));
  fireEvent.press(ui.getByText('Reset'));
  fireEvent.press(ui.getByText('Show 2 results'));
  expect(ui.getByLabelText(/100 sats.*Open details/)).toBeTruthy();
  expect(ui.getByLabelText('Filters')).toBeTruthy();
  expect(ui.queryByLabelText(/Remove filter/)).toBeNull();
});
test('removing an active chip clears that filter', async () => {
  const ui = render(<HistoryScreen />); await act(async () => {});
  fireEvent.press(ui.getByLabelText('Filters'));
  fireEvent.press(ui.getByText('Sent'));
  fireEvent.press(ui.getByText('Show 1 result'));
  expect(ui.queryByLabelText(/100 sats.*Open details/)).toBeNull();
  fireEvent.press(ui.getByLabelText('Remove filter Sent'));
  expect(ui.getByLabelText(/100 sats.*Open details/)).toBeTruthy();
  expect(ui.getByLabelText('Filters')).toBeTruthy();
});

test('hides in-progress RGB payments until they settle and keeps failures and unknown results visible', async () => {
  const common = {
    source: 'transfer', asset: 'rgb:qa', assetTicker: 'RATEQA', assetPrecision: 0, amount: '5',
    status: 'pending', txid: '', layer: 'RGB-L1',
  } as const;
  const items: ActivityItem[] = [
    { ...common, id: 'invoice', type: 'receive', rgbTransfer: { direction: 'incoming', status: 'waiting-counterparty' } },
    { ...common, id: 'broadcast', type: 'send', amount: '6', rgbTransfer: { direction: 'outgoing', status: 'waiting-confirmations' } },
    { ...common, id: 'lightning', type: 'send', source: 'payment', amount: '7', layer: 'RGB-LN' },
    { ...common, id: 'failed', type: 'send', amount: '8', status: 'failed' },
    { ...common, id: 'check', type: 'send', amount: '9', status: 'unknown', layer: 'RGB-LN' },
    { ...common, id: 'btc', type: 'send', source: 'onchain', amount: '10', asset: 'BTC', assetTicker: 'sats', account: 'RGB', layer: 'L1' },
  ];
  const ui = render(<HistoryScreen previewItems={items} />);
  await act(async () => {});
  expect(ui.queryByLabelText(/[567] RATEQA/)).toBeNull();
  expect(ui.getByLabelText(/8 RATEQA.*Failed/)).toBeTruthy();
  expect(ui.getByLabelText(/9 RATEQA.*Needs checking/)).toBeTruthy();
  expect(ui.getByLabelText(/10 sats.*In progress/)).toBeTruthy();
  ui.rerender(<HistoryScreen previewItems={items.map(item => item.id === 'broadcast' ? {
    ...item, txid: 'new-txid', status: 'confirmed', rgbTransfer: { direction: 'outgoing', status: 'settled' },
  } : item)} />);
  fireEvent.press(ui.getByLabelText(/6 RATEQA.*Completed/));
  expect(ui.getByText('Details broadcast')).toBeTruthy();
  expect(ui.getByText('Status settled')).toBeTruthy();
});

test('a payment needing a check is removed from Activity by a long press, only after confirming', async () => {
  mockPending = [{ id: 'payment-attempt-p1', kind: 'payment-attempt', type: 'send', source: 'payment', asset: 'BTC', assetName: 'bob', assetTicker: '', assetPrecision: 0, amount: '2,000 sats', txid: '', status: 'unknown', layer: 'RGB-LN', timestamp: Date.now() - 11 * 60_000 }];
  const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
  const ui = render(<HistoryScreen />); await act(async () => {});
  expect(ui.getAllByText('Needs checking').length).toBeGreaterThan(0);
  fireEvent(ui.getByLabelText(/2,000 sats.*Open details/), 'longPress');
  expect(mockDismissPending).not.toHaveBeenCalled();
  expect(alert.mock.calls[0][1]).toMatch(/does not cancel the payment or move any funds/);
  const buttons = alert.mock.calls[0][2] as any[];
  await act(async () => { await buttons.find(b => b.style === 'destructive').onPress(); });
  expect(mockDismissPending).toHaveBeenCalledWith(1, 'p1');
  expect(ui.queryByLabelText(/2,000 sats.*Open details/)).toBeNull();
  // Settled history rows have no remove action.
  alert.mockClear();
  fireEvent(ui.getByLabelText(/5,000 sats.*Open details/), 'longPress');
  expect(alert).not.toHaveBeenCalled();
  alert.mockRestore();
  mockPending = [];
});

test('a payment still being checked explains why it cannot be removed yet', async () => {
  mockDismissPending.mockClear();
  mockPending = [{ id: 'payment-attempt-p2', kind: 'payment-attempt', type: 'send', source: 'payment', asset: 'BTC', assetName: 'bob', assetTicker: '', assetPrecision: 0, amount: '3,000 sats', txid: '', status: 'unknown', layer: 'RGB-LN', timestamp: Date.now() }];
  const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
  const ui = render(<HistoryScreen />); await act(async () => {});
  fireEvent(ui.getByLabelText(/3,000 sats.*Open details/), 'longPress');
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][0]).toBe('Still checking this payment');
  expect(alert.mock.calls[0][2]).toBeUndefined();
  expect(mockDismissPending).not.toHaveBeenCalled();
  alert.mockRestore();
  mockPending = [];
});
