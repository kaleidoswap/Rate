import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import SwapScreen from './SwapScreen';
import swapReducer from '../store/slices/swapSlice';
import { PREINSTALLED_RGB_USDT } from '../services/protocols/utexoUsdt';
import { BTC_ASSET_PUBKEY, USDB_TOKEN_ADDRESS } from '../utils/flashnet';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
const mockDispatch = jest.fn();
const mockPairs = jest.fn();
const mockMakerQuote = jest.fn();
const mockFlashnetPools = jest.fn();
const mockFlashnetQuote = jest.fn();
const mockExecuteSwap = jest.fn();
let mockUseFlashnet = false;
const mockFlashnetClient = { listPools: mockFlashnetPools, simulateSwap: mockFlashnetQuote, executeSwap: mockExecuteSwap };
const mockInventory = [{ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', balance: 1000, spendable: 1000, precision: 8, isNativeBtc: true, protocol: 'BTC' }];
const mockState = { swap: { ...swapReducer(undefined, { type: 'init' }), fromAsset: 'BTC', toAsset: 'TOK', fromAmount: '' }, settings: { bitcoinUnit: 'sats' }, wallet: { activeWallet: { id: 1 }, btcBalance: { byProtocol: { RGB: { total: 1000 } } } } };
jest.mock('../store/hooks', () => ({ useAppDispatch: () => mockDispatch, useAppSelector: (fn: any) => fn(mockState) }));
jest.mock('../hooks/usePolicy', () => ({ usePolicy: () => ({ showRouteSelector: false, showNetworks: true }) }));
jest.mock('../hooks/useAssetInventory', () => ({ useAssetInventory: () => mockInventory }));
jest.mock('../hooks/useFiatRates', () => ({ useFiatRates: () => ({ usd: 50_000 }) }));
jest.mock('../store/slices/assetsSlice', () => ({ syncAssets: jest.fn() }));
jest.mock('../utils/feedback', () => ({ feedback: { tap: jest.fn(), error: jest.fn(), swap: jest.fn() } }));
jest.mock('../services/protocols', () => ({
  protocolManager: { getAdapterIfAvailable: (p: string) => p === 'RGB_LN' ? { isConnected: (): boolean => true, network: 'mainnet', listChannels: async () => [] as unknown[] }
    : p === 'SPARK' && mockUseFlashnet ? { isConnected: (): boolean => true, network: 'mainnet' } : null },
  rgbAccountAdapter: () => mockOnchainWallet,
  rgbAccountIsOnDevice: () => true,
  kaleidoClientManager: { isInitialized: () => true, getClient: () => ({ maker: { listPairs: mockPairs, getQuote: mockMakerQuote } }) },
  flashnetClientManager: { isInitialized: () => mockUseFlashnet, getClient: () => mockFlashnetClient },
}));
let mockOnchainWallet: any = null;
const mockCreateSubmarine = jest.fn();
const mockArkadeInvoice = jest.fn();
jest.mock('../services/makerV2', () => ({ ...jest.requireActual('../services/makerV2'), createMakerV2SubmarineSwap: (...args: unknown[]) => mockCreateSubmarine(...args), lightningInvoiceSats: () => 80_000, blockHeight: async () => 1_000 }));
jest.mock('../services/kaleidoPay/arkadeIntents', () => ({ ...jest.requireActual('../services/kaleidoPay/arkadeIntents'), createArkadeLightningReceive: (...args: unknown[]) => mockArkadeInvoice(...args) }));
jest.mock('../services/DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ id: 1, encrypted_mnemonic: 'seed words' }) }) } }));
const mockLoadMakerCatalog = jest.fn();
jest.mock('../services/makerRoutes', () => ({ ...jest.requireActual('../services/makerRoutes'), loadMakerCatalog: (...args: unknown[]) => mockLoadMakerCatalog(...args) }));
jest.mock('../components/HoldToConfirm', () => ({
  HoldToConfirm: ({ label, onConfirm, disabled }: { label: string; onConfirm: () => void; disabled?: boolean }) => {
    const { Text, TouchableOpacity } = require('react-native');
    return <TouchableOpacity disabled={disabled} onPress={onConfirm}><Text>{label}</Text></TouchableOpacity>;
  },
}));
jest.mock('../components/mind/ExplainSheet', () => ({ ExplainButton: () => null }));
jest.mock('../components/payments/ProviderSheet', () => ({ ProviderSheet: () => null }));
jest.mock('../components/AssetCoin', () => ({ AssetCoin: () => null }));
jest.mock('../components/Sheet', () => {
  const { View, Text } = require('react-native');
  return { Sheet: ({ visible, title, children }: { visible: boolean; title?: string; children: React.ReactNode }) => visible ? <View><Text>{title}</Text>{children}</View> : null };
});
jest.mock('../components/NetworkIcon', () => ({ NetworkIcon: () => null, networkIconForLabel: () => null }));
jest.mock('../components', () => {
  const { View, Text, TouchableOpacity } = require('react-native');
  return {
    Card: View, Input: View, MainHeader: () => null, AssetIcon: () => null,
    PressableScale: TouchableOpacity,
    Sheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? <View>{children}</View> : null,
    AmountText: Text,
    Callout: ({ title, message }: any) => <View><Text>{title}</Text><Text>{message}</Text></View>,
    Button: ({ title, onPress, disabled }: any) => <TouchableOpacity disabled={disabled} onPress={onPress}><Text>{title}</Text></TouchableOpacity>,
  };
});
beforeEach(() => {
  global.requestAnimationFrame = callback => setTimeout(() => callback(Date.now()), 16) as unknown as number;
  global.cancelAnimationFrame = id => clearTimeout(id);
  jest.clearAllMocks();
  mockLoadMakerCatalog.mockReset().mockRejectedValue(new Error('no maker in this test'));
  mockUseFlashnet = false;
  mockDispatch.mockReset();
  mockState.swap = { ...swapReducer(undefined, { type: 'init' }), fromAsset: 'BTC', toAsset: 'TOK', fromAmount: '' };
  mockState.settings.bitcoinUnit = 'sats';
  mockPairs.mockResolvedValue([{ base: { ticker: 'BTC', name: 'Bitcoin', precision: 8, protocol_ids: { BTC: 'btc' } }, quote: { ticker: 'TOK', name: 'Token', precision: 0, protocol_ids: { RGB: 'rgb:tok' } }, routes: [{ from_layer: 'BTC_LN', to_layer: 'RGB_LN' }] }]);
});
describe('the KaleidoSwap maker\'s routes', () => {
  const route = { id: 'reverse:BTC:BTC', kind: 'reverse', from: 'Bitcoin · Lightning', to: 'Bitcoin · on-chain', rawFrom: 'BTC', rawTo: 'BTC', pairId: 'p', pairHash: 'h', rate: 1, min: 10_000, max: 1_900_000, feePercent: 0.4, minerFee: 2_280, action: 'reverse-v2' };
  beforeEach(() => {
    process.env.EXPO_PUBLIC_MAKER_URL = 'https://maker.example';
    mockPairs.mockResolvedValue([]);
    jest.spyOn(require('../services/kaleidoPay/connect'), 'receiveAccountChain').mockImplementation(account => (account === 'RGB' || account === 'SPARK' ? 'mainnet' : undefined));
    mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes: [route] });
  });
  afterEach(() => { delete process.env.EXPO_PUBLIC_MAKER_URL; jest.restoreAllMocks(); });

  test('fill the same two cards, with the amounts the swap takes instead of a list of routes', async () => {
    const navigate = jest.fn();
    const view = render(<SwapScreen navigation={{ navigate }} />);
    await waitFor(() => expect(view.getByText('You can pay from 10,000 sats to 1,900,000 sats')).toBeTruthy(), { timeout: 3000 });
    expect(view.queryByText('KaleidoSwap Routes')).toBeNull();
    expect(view.getByText('Enter amount')).toBeTruthy();

    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    expect(view.getByLabelText('Amount to receive in sats').props.value).toBe('17640'); // 20,000 − 0.4% − 2,280
    expect(view.getByText('You receive about, in sats')).toBeTruthy();
    expect(view.getByText('2,360 sats ($1.18)')).toBeTruthy(); // the maker's 80 and the network's 2,280
    expect(view.getByText('about 20 min')).toBeTruthy();
    fireEvent.press(view.getByText('Review swap'));
    expect(view.getByText('Swap ≈ 17,640 sats')).toBeTruthy();
    expect(view.getByText('Swap fee, 0.4%')).toBeTruthy();
    expect(view.getByText('2,280 sats')).toBeTruthy();
  });

  test('a swap into Lightning without Spark on the network lands in Arkade and is funded from the on-chain wallet', async () => {
    const submarine = { ...route, id: 'submarine:BTC:BTC', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', min: 77_500, minerFee: 930, action: 'submarine-v2' };
    mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes: [submarine] });
    const connect = require('../services/kaleidoPay/connect');
    connect.receiveAccountChain.mockImplementation((account: string) => (account === 'RGB' ? 'mainnet' : undefined));
    const arkade = jest.spyOn(connect, 'arkadeReceiveOptions').mockReturnValue({ network: 'mainnet', wallet: {}, arkServerUrl: 'https://ark' });
    mockArkadeInvoice.mockResolvedValue({ invoice: 'lnbc800u1arkade' });
    const agreed = { id: 'sw1', kind: 'submarine', from: 'BTC', to: 'BTC', address: 'bc1plockup', invoice: 'lnbc800u1arkade', expectedAmount: 81_350, timeoutBlockHeight: 1_300, status: 'invoice.set', network: 'mainnet', createdAt: Date.now() };
    mockCreateSubmarine.mockImplementation(async () => { await jest.requireActual('../services/makerV2').saveMakerV2Swap(agreed); return agreed; });
    const sendBtcOnchain = jest.fn(async () => ({ ok: true, txid: 'fundtx' }));
    mockOnchainWallet = { isConnected: () => true, sendBtcOnchain, getBtcBalance: async () => null };
    try {
      const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
      await waitFor(() => expect(view.getByLabelText('Amount to receive in sats')).toBeTruthy(), { timeout: 3000 });
      fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '80000');
      fireEvent.press(view.getByText('Review swap'));
      expect(view.getByText('Arkade')).toBeTruthy();
      // Agreed while the review is open: until the maker answers there is nothing to confirm.
      expect(view.getByText('Checking with KaleidoSwap…')).toBeTruthy();
      expect(view.queryByText(/^Swap 80,000/)).toBeNull();
      await act(async () => {});
      expect(mockArkadeInvoice).toHaveBeenCalledWith(expect.objectContaining({ network: 'mainnet' }), 80_000);
      expect(mockCreateSubmarine).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'lnbc800u1arkade', expected: 81_250, mnemonic: 'seed words', network: 'mainnet' }));
      // The maker asks for more than the estimate: the review says so before the confirmation.
      expect(sendBtcOnchain).not.toHaveBeenCalled();
      expect(view.getByText('The final amount is 81,350 sats, not 81,250. Confirm to continue.')).toBeTruthy();
      await act(async () => { fireEvent.press(view.getByText(/^Swap 80,000/)); });
      expect(mockCreateSubmarine).toHaveBeenCalledTimes(1);
      expect(sendBtcOnchain).toHaveBeenCalledWith({ address: 'bc1plockup', amount: 81_350 });
      // The sheet goes on with the swap itself.
      expect(view.getAllByText('Sent, waiting for the network').length).toBeGreaterThan(0);
    } finally { arkade.mockRestore(); mockOnchainWallet = null; }
  });

  describe('a swap into Lightning under review', () => {
    const submarine = { ...route, id: 'submarine:BTC:BTC', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', action: 'submarine-v2' };
    const run = require('../services/makerSwapRun');
    const terms = (over: object = {}) => ({ id: 'agreed', kind: 'submarine', from: 'BTC', to: 'BTC', expectedAmount: 22_360, status: 'invoice.set', network: 'mainnet', createdAt: Date.now(), ...over });
    let prepare: jest.SpyInstance; let pay: jest.SpyInstance;
    beforeEach(() => {
      mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes: [submarine] });
      jest.spyOn(run, 'makerRouteBlocked').mockReturnValue(null);
      jest.spyOn(run, 'makerWalletFees').mockResolvedValue({ claim: 0, send: 930 });
      prepare = jest.spyOn(run, 'prepareMakerSwap');
      pay = jest.spyOn(run, 'payMakerSwap').mockResolvedValue({ state: 'unconfirmed' });
    });
    const review = async () => {
      const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
      await waitFor(() => expect(view.getByLabelText('Amount to receive in sats')).toBeTruthy(), { timeout: 3000 });
      fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '20000');
      await act(async () => { fireEvent.press(view.getByText('Review swap')); });
      return view;
    };

    test('one the maker cannot deliver is refused before there is anything to confirm', async () => {
      prepare.mockRejectedValueOnce(new Error('This swap is not available right now.')).mockResolvedValue(terms());
      const view = await review();
      expect(view.getByText('This swap is not available right now.')).toBeTruthy();
      expect(view.queryByText(/^Swap 20,000/)).toBeNull();
      await act(async () => { fireEvent.press(view.getByText('Check again')); });
      expect(view.queryByText('This swap is not available right now.')).toBeNull();
      expect(view.getByText(/^Swap 20,000/)).toBeTruthy();
      expect(pay).not.toHaveBeenCalled();
    });

    test('says what leaves the account, with the fee to send it', async () => {
      prepare.mockResolvedValue(terms());
      const view = await review();
      expect(view.getByText('22,360 sats')).toBeTruthy();
      expect(view.getByText('3,210 sats')).toBeTruthy(); // the maker's 2,280 and the wallet's 930
      expect(view.getByText('≈ 23,290 sats')).toBeTruthy();
    });

    test('terms that waited too long are agreed again before paying', async () => {
      prepare.mockResolvedValueOnce(terms({ id: 'old', createdAt: Date.now() - 61_000 })).mockResolvedValue(terms({ id: 'fresh' }));
      const view = await review();
      await act(async () => { fireEvent.press(view.getByText(/^Swap 20,000/)); });
      expect(pay.mock.calls.map(c => c[0])).toEqual(['fresh']);
    });

    test('an answer for terms no longer under review is not kept', async () => {
      let answer!: (swap: object) => void;
      prepare.mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockReturnValue(new Promise(() => undefined));
      const view = await review();
      await act(async () => { fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '21000'); });
      await act(async () => { answer(terms({ expectedAmount: 99_999 })); });
      expect(view.queryByText(/99,999/)).toBeNull();
      expect(view.getByText('Checking with KaleidoSwap…')).toBeTruthy();
    });
  });

  test('a payment without a clear answer says not to start the swap again', async () => {
    const submarine = { ...route, id: 'submarine:BTC:BTC', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', action: 'submarine-v2' };
    mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes: [submarine] });
    const run = require('../services/makerSwapRun');
    const swap = { id: 'unclear', kind: 'submarine', from: 'BTC', to: 'BTC', address: 'bc1p', invoice: 'lnbc1', expectedAmount: 22_360, timeoutBlockHeight: 1_300, status: 'invoice.set', network: 'mainnet', createdAt: Date.now(), startedAt: Date.now() };
    await jest.requireActual('../services/makerV2').saveMakerV2Swap(swap);
    const spies = [jest.spyOn(run, 'makerRouteBlocked').mockReturnValue(null), jest.spyOn(run, 'prepareMakerSwap').mockResolvedValue(swap), jest.spyOn(run, 'payMakerSwap').mockResolvedValue({ state: 'unconfirmed' })];
    try {
      const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
      await waitFor(() => expect(view.getByLabelText('Amount to receive in sats')).toBeTruthy(), { timeout: 3000 });
      fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '20000');
      await act(async () => { fireEvent.press(view.getByText('Review swap')); });
      await act(async () => { fireEvent.press(view.getByText(/^Swap 20,000/)); });
      expect(view.getByText('Payment not confirmed')).toBeTruthy();
      expect(view.getByText(/It may have been sent/)).toBeTruthy();
      // Opened from the list, it still says so.
      fireEvent.press(view.getByText('Done'));
      fireEvent.press(view.getByText('Checking your payment'));
      expect(view.getByText('Do not start it again: it may have been sent.')).toBeTruthy();
    } finally { spies.forEach(spy => spy.mockRestore()); }
  });

  test('the amount to receive can be typed instead, and the review asks for what pays for it', async () => {
    const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(view.getByLabelText('Amount to receive in sats')).toBeTruthy(), { timeout: 3000 });
    fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '50000');
    expect(view.getByLabelText('Amount to receive in sats').props.value).toBe('50000');
    expect(view.getByLabelText('Amount to pay in sats').props.value).toBe('52490'); // 52,490 − 0.4% − 2,280
    fireEvent.press(view.getByText('Review swap'));
    expect(view.getByText('Swap ≈ 50,000 sats')).toBeTruthy();
    // Typing the other side again takes over.
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    expect(view.getByLabelText('Amount to receive in sats').props.value).toBe('17640');
    fireEvent.changeText(view.getByLabelText('Amount to receive in sats'), '1000');
    expect(view.getByText('The smallest swap is 7,680 sats')).toBeTruthy(); // in what was typed
  });

  test('an amount is not carried to another swap when the maker withdraws the chosen one', async () => {
    const { ScrollView } = require('react-native');
    const catalog = { url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0 };
    const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats')).toBeTruthy(), { timeout: 3000 });
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    const refresh = () => act(async () => { await view.UNSAFE_getAllByType(ScrollView)[0].props.refreshControl.props.onRefresh(); });
    await refresh();
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats').props.value).toBe('20000'), { timeout: 3000 });
    mockLoadMakerCatalog.mockResolvedValue({ ...catalog, routes: [{ ...route, id: 'submarine:BTC:BTC', kind: 'submarine', from: 'Bitcoin · Lightning', to: 'Bitcoin · Arkade', action: 'submarine-v2' }] });
    await refresh();
    await waitFor(() => expect(view.getByText('Choose what you receive')).toBeTruthy(), { timeout: 3000 });
    expect(view.getByLabelText('Amount to pay in sats').props.value).toBe('');
  });

  test('bitcoin and USDT are swapped inside the on-chain wallet, with worse terms confirmed first', async () => {
    const leg = { ...route, action: undefined, from: 'Bitcoin · on-chain', lockupFee: 1_000, minerFee: 1_000 };
    mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes: [
      { ...leg, id: 'submarine:USDT-RGB:BTC', kind: 'submarine', from: 'USDT · RGB', rawFrom: 'USDT-RGB', rate: 0.002, min: 10_000_000, max: 900_000_000 },
      { ...leg, id: 'reverse:BTC:BTC', kind: 'reverse' },
    ] });
    const run = require('../services/makerSwapRun');
    const blocked = jest.spyOn(run, 'makerRouteBlocked').mockReturnValue(null);
    const pair = { into: { id: 'in', asset: 'USDT-RGB', amount: 20_500_000 }, out: { id: 'out', asset: 'BTC', amount: 36_000 } };
    const prepare = jest.spyOn(run, 'prepareMakerPair').mockResolvedValue(pair);
    const pay = jest.spyOn(run, 'payMakerPair').mockResolvedValue({ state: 'sent' });
    mockInventory.push({ asset_id: PREINSTALLED_RGB_USDT.mainnet, ticker: 'USDT', name: 'Tether USD', precision: 6, protocol: 'RGB', isNativeBtc: false, balance: 25_000_000 } as any);
    mockOnchainWallet = { isConnected: () => true, getBtcBalance: async () => null };
    try {
      const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
      await waitFor(() => expect(view.getByLabelText('Amount to pay in USDT')).toBeTruthy(), { timeout: 3000 });
      expect(view.getByText('Available 25.00 USDT')).toBeTruthy();
      fireEvent.press(view.getByLabelText('Set swap amount to MAX'));
      await waitFor(() => expect(view.getByLabelText('Amount to pay in USDT').props.value).toBe('25'));
      fireEvent.changeText(view.getByLabelText('Amount to pay in USDT'), '30');
      expect(view.getByText('You have 25.00 USDT. This swap needs about 30.00 USDT.')).toBeTruthy();
      expect(view.getByText('Not enough USDT')).toBeTruthy();
      fireEvent.changeText(view.getByLabelText('Amount to pay in USDT'), '20,5');
      fireEvent.press(view.getByText('Review swap'));
      await act(async () => { fireEvent.press(view.getByText(/^Swap ≈/)); });
      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ amount: 20_500_000, makerUrl: 'https://maker.example', costSat: expect.any(Number) }));
      expect(pay).not.toHaveBeenCalled();
      expect(view.getByText('The final amounts are 20.50 USDT for 36,000 sats. Confirm to continue.')).toBeTruthy();
      await act(async () => { fireEvent.press(view.getByText('Swap 36,000 sats')); });
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(pay).toHaveBeenCalledWith(pair);
      expect(view.getByText('Swap started')).toBeTruthy();
    } finally { [blocked, prepare, pay].forEach(spy => spy.mockRestore()); mockInventory.pop(); mockOnchainWallet = null; }
  });

  test('a missing account is said before the review, not after the hold', async () => {
    jest.spyOn(require('../services/kaleidoPay/connect'), 'receiveAccountChain').mockImplementation(account => (account === 'SPARK' ? 'mainnet' : undefined));
    const navigate = jest.fn();
    const view = render(<SwapScreen navigation={{ navigate }} />);
    await waitFor(() => expect(view.getByText('This swap arrives on-chain. Turn on RGB on this phone to receive it.')).toBeTruthy(), { timeout: 3000 });
    fireEvent.press(view.getByText('Open Settings'));
    expect(navigate).toHaveBeenCalledWith('Settings');
  });

  test('a wallet that is still connecting is not told to turn accounts on', async () => {
    const { protocolManager } = require('../services/protocols');
    const adapters = jest.spyOn(protocolManager, 'getAdapterIfAvailable').mockReturnValue(null);
    jest.spyOn(require('../services/kaleidoPay/connect'), 'receiveAccountChain').mockImplementation(() => undefined);
    const starting = jest.spyOn(require('../services/makerSwapRun'), 'onchainWalletStarting').mockResolvedValue('mutinynet');
    mockPairs.mockResolvedValue({ pairs: [] });
    mockLoadMakerCatalog.mockRejectedValue(new Error('halted'));
    try {
      const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
      await waitFor(() => expect(view.getByText('Connecting your wallet…')).toBeTruthy(), { timeout: 3000 });
      starting.mockResolvedValue(null);
      await waitFor(() => expect(view.getByText(/^Swaps need Spark or RGB on this phone/)).toBeTruthy(), { timeout: 3000 });
    } finally { adapters.mockRestore(); starting.mockRestore(); }
  });

  test('an amount outside the limits says which limit and does not continue', async () => {
    const navigate = jest.fn();
    const view = render(<SwapScreen navigation={{ navigate }} />);
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats')).toBeTruthy(), { timeout: 3000 });
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '5000');
    fireEvent.press(view.getByText('The smallest swap is 10,000 sats'));
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '2000000');
    fireEvent.press(view.getByText('The largest swap is 1,900,000 sats'));
    expect(view.queryByText('Review swap')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});

test('a maker with nothing on sale is said by the button alone', async () => {
  process.env.EXPO_PUBLIC_MAKER_URL = 'https://maker.example';
  mockPairs.mockResolvedValue([]);
  mockLoadMakerCatalog.mockResolvedValue({ url: 'https://maker.example', network: 'mainnet', halted: true, checkedAt: 0, routes: [] });
  try {
    const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(view.getByText('Swaps unavailable')).toBeTruthy(), { timeout: 3000 });
    expect(view.queryByText('Try again')).toBeNull();
  } finally { delete process.env.EXPO_PUBLIC_MAKER_URL; }
});

test('MAX does not offer the wallet balance when Lightning capacity is zero', async () => {
  const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
  await waitFor(() => expect(mockPairs).toHaveBeenCalled());
  await waitFor(() => expect(view.queryByText('Loading swap prices…')).toBeNull(), { timeout: 3000 });
  fireEvent.press(view.getByText('MAX'));
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'swap/setFromAmount', payload: '0' });
  expect(view.getByLabelText('Amount to swap in sats')).toBeTruthy();
});
test('explains an incompatible maker market endpoint rather than an unexplained empty market', async () => {
  mockPairs.mockRejectedValue({ response: { status: 404 } });
  const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
  await waitFor(() => expect(view.getByText('RGB swaps unavailable with this maker')).toBeTruthy(), { timeout: 3000 });
});

test('accepts the decimal comma from a localized mobile keyboard without multiplying the amount', async () => {
  const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
  await waitFor(() => expect(view.queryByText('Loading swap prices…')).toBeNull(), { timeout: 3000 });
  fireEvent.changeText(view.getByLabelText('Amount to swap in sats'), '1,5');
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'swap/setFromAmount', payload: '1.5' });
});

test('opens review on the first live quote without switching terms when a better pool replies', async () => {
  jest.useFakeTimers();
  mockUseFlashnet = true;
  mockPairs.mockResolvedValue([]);
  mockFlashnetPools.mockResolvedValue(['slow', 'fast'].map(lpPublicKey => ({
    lpPublicKey, assetAAddress: BTC_ASSET_PUBKEY, assetBAddress: USDB_TOKEN_ADDRESS.mainnet,
  })));
  type Simulation = { amountOut: string; feePaidAssetIn: string };
  let finishSlow!: (result: Simulation) => void;
  const slow = new Promise<Simulation>(resolve => { finishSlow = resolve; });
  mockFlashnetQuote.mockImplementation(({ poolId }) => poolId === 'slow' ? slow : Promise.resolve({ amountOut: '2000000', feePaidAssetIn: '5' }));
  mockExecuteSwap.mockResolvedValue({ accepted: true, amountOut: '2000000', outboundTransferId: 'transfer' });
  mockState.swap = { ...mockState.swap, toAsset: 'USDB', fromAmount: '1000' };
  mockDispatch.mockImplementation(action => { if (action?.type) mockState.swap = swapReducer(mockState.swap, action); });

  const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
  try {
    await waitFor(() => expect(view.getByText('Review swap')).toBeTruthy());
    expect(view.getByText('Checking more providers…')).toBeTruthy();
    expect(view.getByText('≈ $2.00')).toBeTruthy();
    fireEvent.press(view.getByText('Review swap'));

    await act(async () => { finishSlow({ amountOut: '3000000', feePaidAssetIn: '3' }); await slow; });
    expect(view.queryByText('Swap 3 USDB')).toBeNull();
    expect(view.getByText('Compare (2)')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByText('Swap 2 USDB')); });
    expect(mockExecuteSwap).toHaveBeenCalledWith(expect.objectContaining({ poolId: 'fast', amountIn: '1000', minAmountOut: '1900000' }));
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

test('omits dollar value on an unpriced RGB asset even when the BTC price is available', async () => {
  jest.useFakeTimers();
  mockMakerQuote.mockImplementation(async request => ({
    rfq_id: 'rgb-quote', from_asset: request.from_asset, to_asset: { ...request.to_asset, amount: 20 },
    fee: { final_fee: 0, fee_asset_precision: 0 }, expires_at: Date.now() / 1000 + 30,
  }));
  mockState.swap = { ...mockState.swap, fromAmount: '1000' };
  mockDispatch.mockImplementation(action => { if (action?.type) mockState.swap = swapReducer(mockState.swap, action); });
  const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
  try {
    await waitFor(() => expect(view.getByText('Not enough channel liquidity')).toBeTruthy());
    expect(view.queryByText('≈ $20.00')).toBeNull();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

test('does not let a previous amount publish a delayed quote', async () => {
  jest.useFakeTimers();
  mockUseFlashnet = true;
  mockPairs.mockResolvedValue([]);
  mockFlashnetPools.mockResolvedValue([{ lpPublicKey: 'pool', assetAAddress: BTC_ASSET_PUBKEY, assetBAddress: USDB_TOKEN_ADDRESS.mainnet }]);
  type Simulation = { amountOut: string; feePaidAssetIn: string };
  let finishOld!: (result: Simulation) => void;
  const oldQuote = new Promise<Simulation>(resolve => { finishOld = resolve; });
  mockFlashnetQuote.mockImplementation(({ amountIn }) => amountIn === '1000' ? oldQuote : Promise.resolve({ amountOut: '1000000', feePaidAssetIn: '2' }));
  mockState.swap = { ...mockState.swap, toAsset: 'USDB', fromAmount: '1000' };
  mockDispatch.mockImplementation(action => { if (action?.type) mockState.swap = swapReducer(mockState.swap, action); });
  const screen = <SwapScreen navigation={{ navigate: jest.fn() }} />;
  const view = render(screen);
  try {
    await waitFor(() => expect(mockFlashnetQuote).toHaveBeenCalledWith(expect.objectContaining({ amountIn: '1000' })));
    fireEvent.changeText(view.getByLabelText('Amount to swap in sats'), '500');
    view.rerender(React.cloneElement(screen));
    await waitFor(() => expect(view.getByText('≈ $1.00')).toBeTruthy());

    await act(async () => { finishOld({ amountOut: '2000000', feePaidAssetIn: '4' }); await oldQuote; });
    expect(view.queryByText('≈ $2.00')).toBeNull();
    fireEvent.press(view.getByText('Review swap'));
    expect(view.getByText('Swap 1 USDB')).toBeTruthy();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

test.each([
  { accepted: true, reported: '2012345', display: '2.012345 USDB', stored: 2.012345, estimated: false, refund: false, status: 'completed' },
  { accepted: true, reported: undefined, display: '≈ 2 USDB', stored: 2, estimated: true, refund: false, status: 'completed' },
  { accepted: undefined, reported: '2012345', display: undefined, stored: 2, estimated: true, refund: false, status: 'pending' },
  { accepted: false, reported: '2012345', display: undefined, stored: 2, estimated: true, refund: false, status: 'pending' },
  { accepted: false, reported: undefined, display: undefined, stored: 2, estimated: true, refund: true, status: 'failed' },
])('records Flashnet result (accepted: $accepted, refund: $refund, output: $reported)', async ({ accepted, reported, display, stored, estimated, refund, status }) => {
  jest.useFakeTimers();
  try {
    mockUseFlashnet = true;
    mockPairs.mockResolvedValue([]);
    mockFlashnetPools.mockResolvedValue([{
      lpPublicKey: 'flashnet-pool', assetAAddress: BTC_ASSET_PUBKEY, assetBAddress: USDB_TOKEN_ADDRESS.mainnet,
      assetAReserve: '100000', assetBReserve: '5000000',
    }]);
    mockFlashnetQuote.mockResolvedValue({ amountOut: '2000000', feePaidAssetIn: '5' });
    mockExecuteSwap.mockResolvedValue({
      accepted, amountOut: reported, outboundTransferId: 'flashnet-transfer',
      ...(refund && { refundTransferId: 'flashnet-refund', refundedAmount: '1000', refundedAssetAddress: BTC_ASSET_PUBKEY }),
    });
    mockState.settings.bitcoinUnit = 'BTC';
    mockState.swap = { ...mockState.swap, toAsset: 'USDB', fromAmount: '0.00001' };
    mockDispatch.mockImplementation(action => { if (action?.type) mockState.swap = swapReducer(mockState.swap, action); });

    const view = render(<SwapScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(view.getByText('Review swap')).toBeTruthy());
    fireEvent.press(view.getByText('Review swap'));
    await act(async () => { fireEvent.press(view.getByText('Swap 2 USDB')); });

    expect(mockExecuteSwap).toHaveBeenCalledTimes(1);
    if (status === 'failed') {
      expect(view.getByText('Swap rejected')).toBeTruthy();
      expect(view.queryByText('Swap completed')).toBeNull();
    } else if (status === 'pending') {
      expect(view.getByText('Not confirmed yet')).toBeTruthy();
      expect(view.queryByText('Swap completed')).toBeNull();
      expect(view.queryByText('Try again')).toBeNull();
    } else {
      expect(view.getByText('Swap completed')).toBeTruthy();
      expect(view.getByText("0.00001 BTC")).toBeTruthy();
      expect(view.getByText(display!)).toBeTruthy();
    }
    expect(mockState.swap.swapHistory[0]).toMatchObject({
      from_asset: 'BTC', to_asset: 'USDB', from_amount: 1000, to_amount: stored,
      btc_amount_unit: 'sats', to_amount_estimated: estimated,
      txid: status === 'completed' ? 'flashnet-transfer' : undefined, status,
    });
  } finally {
    jest.useRealTimers();
  }
});
