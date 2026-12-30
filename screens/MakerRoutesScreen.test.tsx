jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import MakerRoutesScreen from './MakerRoutesScreen';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadMakerCatalog } from '../services/makerRoutes';
import { createArkadeLightningReceive, claimArkadeLightningReceive } from '../services/kaleidoPay/arkadeIntents';
import { protocolManager } from '../services/protocols';
import { createMakerV2SubmarineSwap } from '../services/makerV2';
const mockOptions = { network: 'mutinynet', makerUrl: 'https://maker.signet.kaleidoswap.com', wallet: {}, arkServerUrl: 'https://ark.test' };
jest.mock('../store/hooks', () => ({ useAppSelector: (fn: any) => fn({ wallet: { activeWallet: { id: 19 } } }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../components/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('../components/receive/ReceiveRequestActions', () => ({ ReceiveRequestActions: () => null }));
let mockSparkChain = 'mutinynet';
jest.mock('../services/kaleidoPay/connect', () => ({ arkadeReceiveOptions: () => mockOptions, receiveAccountChain: (account: string) => (account === 'SPARK' ? mockSparkChain : 'mutinynet'), kaleidoswapMakerUrl: () => mockOptions.makerUrl }));
jest.mock('../services/kaleidoPay/arkadeIntents', () => ({ createArkadeLightningReceive: jest.fn(), claimArkadeLightningReceive: jest.fn() }));
jest.mock('../services/protocols', () => ({ protocolManager: { getAdapterIfAvailable: jest.fn() }, rgbAccountAdapter: jest.fn() }));
jest.mock('../services/DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => null }) } }));
jest.mock('../services/makerRoutes', () => ({ ...jest.requireActual('../services/makerRoutes'), loadMakerCatalog: jest.fn() }));
jest.mock('../services/makerV2', () => ({ ...jest.requireActual('../services/makerV2'), createMakerV2SubmarineSwap: jest.fn() }));
const entry = { id: 'reverse:BTC:ARKD', kind: 'reverse', from: 'Lightning', to: 'Arkade', pairId: 'p', min: 10000, max: 100000, feePercent: 0.5, action: 'receive-arkade' };
const catalog = { url: mockOptions.makerUrl, network: 'mutinynet', checkedAt: 1, halted: false, routes: [entry] };
const receipt = { rfqId: 'rfq1', invoice: 'ln-test', amountSats: 10000, payAmountSats: 10100, provider: 'KaleidoSwap', expiresAt: 2000000000 };
beforeEach(async () => {
  jest.clearAllMocks(); await AsyncStorage.clear();
  (loadMakerCatalog as jest.Mock).mockResolvedValue(catalog);
  (createArkadeLightningReceive as jest.Mock).mockResolvedValue(receipt);
  (claimArkadeLightningReceive as jest.Mock).mockResolvedValue('prepared');
});
test('catalogue and route selection do not open a swap; generating uses the pinned provider and saves recovery UI', async () => {
  const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} />);
  await act(async () => {});
  fireEvent.press(v.getByText('Receive into Arkade'));
  expect(createArkadeLightningReceive).not.toHaveBeenCalled();
  fireEvent.changeText(v.getByLabelText('Amount to receive in Arkade sats'), '10000');
  await act(async () => { fireEvent.press(v.getByText('Generate Lightning request')); fireEvent.press(v.getByText('Generate Lightning request')); });
  expect(createArkadeLightningReceive).toHaveBeenCalledTimes(1);
  expect(createArkadeLightningReceive).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'kaleidoswap' }), 10000);
  expect(AsyncStorage.setItem).toHaveBeenCalledWith(expect.stringContaining('rate-maker-receive:19:mutinynet'), JSON.stringify(receipt));
  v.unmount();
  const reopened = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} />);
  await act(async () => {});
  expect(reopened.getByText('Waiting for payment or confirmation')).toBeTruthy();
  expect(createArkadeLightningReceive).toHaveBeenCalledTimes(1);
});
test('a removed route cannot create an invoice from stale UI', async () => {
  const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} />); await act(async () => {});
  fireEvent.press(v.getByText('Receive into Arkade'));
  fireEvent.changeText(v.getByLabelText('Amount to receive in Arkade sats'), '10000');
  (loadMakerCatalog as jest.Mock).mockResolvedValue({ ...catalog, routes: [] });
  await act(async () => { fireEvent.press(v.getByText('Generate Lightning request')); });
  expect(v.getByText('This route is no longer available.')).toBeTruthy();
  expect(createArkadeLightningReceive).not.toHaveBeenCalled();
});
test('send action pins both maker and wallet network', async () => {
  (loadMakerCatalog as jest.Mock).mockResolvedValue({ ...catalog, routes: [{ ...entry, action: 'send-arkade' }] });
  const navigate = jest.fn(); const v = render(<MakerRoutesScreen navigation={{ navigate }} />); await act(async () => {});
  fireEvent.press(v.getByText('Pay a Lightning invoice'));
  expect(navigate).toHaveBeenCalledWith('Send', { makerNetwork: 'mutinynet', makerUrl: mockOptions.makerUrl });
});

test('offline reopening retains the receipt and never offers a replacement payment', async () => {
  await AsyncStorage.setItem(`rate-maker-receive:19:mutinynet:${mockOptions.makerUrl}`, JSON.stringify({ ...receipt, expiresAt: 1 }));
  (claimArkadeLightningReceive as jest.Mock).mockRejectedValue(new Error('offline'));
  const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} />);
  await act(async () => {});
  expect(v.getByText('Connection interrupted · checking saved request')).toBeTruthy();
  expect(v.getByText('Payment window closed. Checking the existing swap; do not pay this invoice again.')).toBeTruthy();
  expect(v.queryByText('Generate Lightning request')).toBeNull();
  expect(v.queryByText('Done')).toBeNull();
  expect(createArkadeLightningReceive).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(`rate-maker-receive:19:mutinynet:${mockOptions.makerUrl}`)).not.toBeNull();
});

test('a submarine swap asks Spark for a Lightning invoice and shows the maker route failure', async () => {
  const createInvoice = jest.fn(async () => ({ invoice: 'lnbcrt775u1spark' }));
  (protocolManager.getAdapterIfAvailable as jest.Mock).mockReturnValue({ isConnected: () => true, createInvoice });
  (createMakerV2SubmarineSwap as jest.Mock).mockRejectedValue(new Error("Maker swap rejected: invoice_no_route: no route to the invoice's payee"));
  (loadMakerCatalog as jest.Mock).mockResolvedValue({
    ...catalog,
    routes: [{ id: 'sub', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', pairId: 'p', pairHash: 'h', rate: 1, min: 77500, max: 999476, feePercent: 0.3, action: 'submarine-v2' }],
  });
  const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} />);
  await act(async () => {});
  fireEvent.press(v.getByText('Swap to Bitcoin · Lightning'));
  fireEvent.changeText(v.getByLabelText('Swap amount'), '77500');
  await act(async () => { fireEvent.press(v.getByText('Create swap')); });
  expect(createInvoice).toHaveBeenCalledWith({ layer: 'BTC_LN', amount: 77500, description: 'KaleidoSwap Bitcoin · on-chain → Bitcoin · Lightning' });
  expect(createMakerV2SubmarineSwap).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'lnbcrt775u1spark', from: 'BTC', to: 'BTC' }));
  expect(v.getByText(/The maker cannot pay this Lightning invoice/)).toBeTruthy();
});

describe('a swap into Lightning opened from the Swap screen', () => {
  const sub = { id: 'sub', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', pairId: 'p', pairHash: 'h', rate: 1, min: 77500, max: 999476, feePercent: 0.3, minerFee: 930, action: 'submarine-v2' };
  beforeEach(() => {
    (loadMakerCatalog as jest.Mock).mockResolvedValue({ ...catalog, routes: [sub] });
    (createMakerV2SubmarineSwap as jest.Mock).mockReset().mockRejectedValue(new Error('stop here'));
    (createArkadeLightningReceive as jest.Mock).mockReset();
  });
  afterEach(() => { mockSparkChain = 'mutinynet'; });

  test('arrives on the chosen route with the amount filled in, without the list of routes', async () => {
    const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} route={{ params: { initialRouteId: 'sub', initialAmount: '80000' } }} />);
    await act(async () => {});
    expect(v.getByLabelText('Swap amount').props.value).toBe('80000');
    expect(v.getByText('Bitcoin · on-chain → Bitcoin · Lightning')).toBeTruthy();
    expect(v.queryByText('Swap to Bitcoin · Lightning')).toBeNull();
  });

  test('the lockup is funded from the on-chain wallet with the amount the maker asked for', async () => {
    const sendBtcOnchain = jest.fn(async () => ({ ok: true, txid: 'fundtx' }));
    const { rgbAccountAdapter } = require('../services/protocols');
    (rgbAccountAdapter as jest.Mock).mockReturnValue({ isConnected: () => true, sendBtcOnchain });
    (protocolManager.getAdapterIfAvailable as jest.Mock).mockReturnValue({ isConnected: () => true, createInvoice: jest.fn(async () => ({ invoice: 'lntbs800u1spark' })) });
    (createMakerV2SubmarineSwap as jest.Mock).mockResolvedValue({
      id: 'sw1', kind: 'submarine', makerUrl: 'https://maker.signet.kaleidoswap.com/v2', from: 'BTC', to: 'BTC', invoice: 'lntbs800u1spark',
      address: 'tb1plockup', expectedAmount: 81_325, timeoutBlockHeight: 100, refundPublicKey: '02ab', keyIndex: 1, status: 'invoice.set', createdAt: 1,
    });
    const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} route={{ params: { initialRouteId: 'sub', initialAmount: '80000' } }} />);
    await act(async () => {});
    await act(async () => { fireEvent.press(v.getByText('Create swap')); });
    await act(async () => { fireEvent.press(v.getByText('Fund lockup from on-chain wallet')); });
    expect(sendBtcOnchain).toHaveBeenCalledWith({ address: 'tb1plockup', amount: 81_325 });
    expect(v.getByText('Txid: fundtx')).toBeTruthy();
  });

  test('lands in Arkade when Spark is on another network', async () => {
    mockSparkChain = 'regtest';
    const createInvoice = jest.fn();
    (protocolManager.getAdapterIfAvailable as jest.Mock).mockReturnValue({ isConnected: () => true, createInvoice });
    (createArkadeLightningReceive as jest.Mock).mockResolvedValue({ invoice: 'lntbs800u1arkade' });
    const v = render(<MakerRoutesScreen navigation={{ navigate: jest.fn() }} route={{ params: { initialRouteId: 'sub', initialAmount: '80000' } }} />);
    await act(async () => {});
    await act(async () => { fireEvent.press(v.getByText('Create swap')); });
    expect(createInvoice).not.toHaveBeenCalled();
    expect(createArkadeLightningReceive).toHaveBeenCalledWith(mockOptions, 80000);
    expect(createMakerV2SubmarineSwap).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'lntbs800u1arkade' }));
  });
});
