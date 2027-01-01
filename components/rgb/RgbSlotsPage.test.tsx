import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { RgbSlotsPage } from './RgbSlotsPage';

let mockAdapter: any;
jest.mock('../../localization/useAppLanguage', () => ({ useAppLanguage: () => ({ t: (text: string) => text }) }));
jest.mock('../../store/hooks', () => ({ useAppSelector: (f: any) => f({ assets: { rgbAssets: [] } }), useAppDispatch: () => jest.fn() }));
jest.mock('../../services/protocols', () => ({ rgbAccountAdapter: () => mockAdapter }));
jest.mock('../../utils/feedback', () => ({ feedback: { select: jest.fn(), success: jest.fn() } }));
let mockTransfers: any[] = [];
let mockRates = { slow: 1, normal: 2, fast: 3, live: true };
const mockCancel = jest.fn(async (_adapter: unknown, _batch: number) => undefined);
jest.mock('../../services/rgbWallet', () => ({
  DEFAULT_RGB_FEE_RATES: { slow: 1, normal: 2, fast: 3, live: false },
  rgbFeeRates: async () => mockRates,
  listRgbTransfers: async () => mockTransfers,
  cancelRgbTransfer: (adapter: unknown, batch: number) => mockCancel(adapter, batch),
  createRgbUtxos: jest.fn(),
}));

const utxo = (n: number, colorable: boolean, extra: object = {}) => ({
  utxo: { outpoint: { txid: `${n}`.repeat(64), vout: 0 }, btc_amount: 3000, colorable, exists: true }, rgb_allocations: [], pending_blinded: 0, ...extra,
});
const waiting = (batch: number, kind: string) => ({ idx: batch, batchTransferIdx: batch, status: 'waiting-counterparty', direction: 'incoming', kind, amount: 0 });
const show = async () => {
  const screen = render(<RgbSlotsPage />);
  await act(async () => {});
  return screen;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockTransfers = [];
  mockAdapter = {
    protocolName: 'RGB_L1', isConnected: () => true, createRgbUtxos: jest.fn(), listTransfers: jest.fn(), account: { failTransfer: jest.fn() },
    listUnspents: jest.fn(async () => [
      utxo(1, true), utxo(2, true), utxo(3, true, { pending_blinded: 1 }), utxo(4, false),
      utxo(5, true, { rgb_allocations: [{ asset_id: 'rgb:a', assignment: { type: 'Fungible', value: 5 }, settled: true }] }),
    ]),
  };
});

test('counts free slots apart from the ones held or holding assets', async () => {
  const screen = await show();
  expect(screen.getByText('2 free')).toBeTruthy();
  expect(screen.getByText('Holding assets')).toBeTruthy();
  expect(screen.getByText('3,000 sats')).toBeTruthy();
  // Held, but no invoice that can be cancelled.
  expect(screen.getByText('Held by open invoices')).toBeTruthy();
  expect(screen.queryByText('Free up')).toBeNull();
});

test('freeing a slot asks first and cancels only private invoices', async () => {
  mockTransfers = [waiting(4, 'ReceiveBlind'), waiting(9, 'ReceiveWitness')];
  const screen = await show();
  fireEvent.press(screen.getByLabelText('Held by unpaid invoices: 1'));
  const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls.at(-1);
  expect(title).toBe('Cancel 1 unpaid invoice?');
  expect(mockCancel).not.toHaveBeenCalled();
  await act(async () => { await buttons.find((b: any) => b.style === 'destructive').onPress(); });
  expect(mockCancel.mock.calls.map(call => call[1])).toEqual([4]);
  expect(mockAdapter.listUnspents).toHaveBeenCalledTimes(2);
});

test('opens slot creation and the full UTXO list', async () => {
  const screen = await show();
  await act(async () => { fireEvent.press(screen.getByText('Add slots')); });
  expect(screen.getByText('Create 3 slots')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Show every UTXO')); });
  expect(screen.getByText('RGB UTXOs & Slots')).toBeTruthy();
});

test('a read that fails can be retried', async () => {
  mockAdapter.listUnspents.mockRejectedValueOnce(new Error('offline'));
  const screen = await show();
  expect(screen.getByText('Couldn’t read the receive slots.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Try again')); });
  expect(screen.getByText('2 free')).toBeTruthy();
});

test('a node that does not share its slots says so', async () => {
  mockAdapter = { protocolName: 'RGB_LN', isConnected: () => true, walletType: () => 'rln', hasRlnMethod: () => false };
  const screen = await show();
  expect(screen.getByText(/doesn’t share its slots/)).toBeTruthy();
  expect(screen.queryByText('Add slots')).toBeNull();
});

test('adding slots offers a speed only when it changes the fee', async () => {
  const different = await show();
  await act(async () => { fireEvent.press(different.getByText('Add slots')); });
  expect(different.getByText(/^Fast · /)).toBeTruthy();
  different.unmount();
  mockRates = { slow: 1, normal: 1, fast: 1, live: true };
  const same = await show();
  await act(async () => { fireEvent.press(same.getByText('Add slots')); });
  expect(same.queryByText(/^Fast · /)).toBeNull();
  expect(same.getByText('Estimated network fee')).toBeTruthy();
});
