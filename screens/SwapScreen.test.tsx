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
  const leg = (over: object) => ({ pairId: 'p', pairHash: 'h', rate: 1, min: 10_000, max: 1_900_000, feePercent: 0.3, minerFee: 1_000, lockupFee: 1_000, ...over });
  const payBitcoin = leg({ id: 'submarine:BTC:BTC', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', action: 'submarine-v2' });
  const payArkade = leg({ id: 'submarine:ARKD:BTC', kind: 'submarine', from: 'Bitcoin · Arkade', to: 'Bitcoin · Lightning', rawFrom: 'ARKD', rawTo: 'BTC', action: 'send-arkade', feePercent: 0.5, minerFee: 0, lockupFee: 0 });
  const getUsdt = leg({ id: 'reverse:BTC:USDT-RGB', kind: 'reverse', from: 'Bitcoin · Lightning', to: 'USDT · RGB', rawFrom: 'BTC', rawTo: 'USDT-RGB', rate: 500, feePercent: 0.35, minerFee: 500_000, lockupFee: 500_000 });
  const getBitcoin = leg({ id: 'reverse:BTC:BTC', kind: 'reverse', from: 'Bitcoin · Lightning', to: 'Bitcoin · on-chain', rawFrom: 'BTC', rawTo: 'BTC', action: 'reverse-v2' });
  const catalog = (...routes: object[]) => ({ url: 'https://maker.example', network: 'mainnet', halted: false, checkedAt: 0, routes });
  let blocked: jest.SpyInstance;
  beforeEach(() => {
    process.env.EXPO_PUBLIC_MAKER_URL = 'https://maker.example';
    mockPairs.mockResolvedValue([]);
    jest.spyOn(require('../services/kaleidoPay/connect'), 'receiveAccountChain').mockImplementation(account => (account === 'RGB' || account === 'SPARK' ? 'mainnet' : undefined));
    mockLoadMakerCatalog.mockResolvedValue(catalog(payBitcoin, getUsdt));
    // USDT on mainnet waits for a live test, so its account check is not what these tests are about.
    blocked = jest.spyOn(require('../services/makerSwapRun'), 'makerRouteBlocked').mockReturnValue(null);
  });
  afterEach(() => { delete process.env.EXPO_PUBLIC_MAKER_URL; jest.restoreAllMocks(); });

  const open = async (navigate = jest.fn()) => {
    const view = render(<SwapScreen navigation={{ navigate }} />);
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats')).toBeTruthy(), { timeout: 3000 });
    return view;
  };

  test('fill the same two cards, with the amounts the swap takes instead of a list of routes', async () => {
    const view = await open();
    expect(view.getByText('You can pay from 11,030 sats to 1,003,999 sats')).toBeTruthy();
    expect(view.getByText('Enter amount')).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    expect(view.getByLabelText('Amount to receive in USDT').props.value).toBe('8.94');
    expect(view.getByText('2,130 sats ($1.07)')).toBeTruthy(); // the maker's 130 and the network's 2,000
    expect(view.getByText('about 30 min')).toBeTruthy();
    fireEvent.press(view.getByText('Review swap'));
    expect(view.getByText('Swap ≈ 8.94 USDT')).toBeTruthy();
    expect(view.getByText('Swap fee, 0.65%')).toBeTruthy();
    expect(view.getByText('2,000 sats')).toBeTruthy();
  });

  test('bitcoin to bitcoin is not sold as a swap: the picker leads to Move funds', async () => {
    mockLoadMakerCatalog.mockResolvedValue(catalog(payBitcoin, getBitcoin, getUsdt));
    const navigate = jest.fn();
    const view = await open(navigate);
    fireEvent.press(view.getByLabelText(/^Paying with BTC/));
    expect(view.getByLabelText(/^Bitcoin, On-chain/)).toBeTruthy();
    expect(view.queryByLabelText(/^Bitcoin, Lightning/)).toBeNull();
    fireEvent.press(view.getByText('Move funds'));
    expect(navigate).toHaveBeenCalledWith('MoveFunds');
  });

  describe('a swap paid from Arkade', () => {
    const arkade = require('../services/arkadeSwaps');
    const terms = (over: object = {}) => ({ swap: { id: 'sw1' }, pays: 20_000, receives: 9_443_000, agreedAt: Date.now(), payment: {}, ...over });
    let prepare: jest.SpyInstance; let pay: jest.SpyInstance;
    beforeEach(() => {
      mockLoadMakerCatalog.mockResolvedValue(catalog(payArkade, getUsdt));
      prepare = jest.spyOn(arkade, 'prepareArkadeSwap').mockResolvedValue(terms());
      pay = jest.spyOn(arkade, 'payArkadeSwap').mockResolvedValue({ state: 'sent' });
    });
    const review = async () => {
      const view = await open();
      fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
      await act(async () => { fireEvent.press(view.getByText('Review swap')); });
      return view;
    };

    test('shows each part of the cost and pays the terms on screen', async () => {
      const view = await review();
      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ amount: 20_000, makerUrl: 'https://maker.example', network: 'mainnet' }));
      expect(view.getByText('Arkade to Lightning, 0.5%')).toBeTruthy();
      expect(view.getByText('Swap fee, 0.35%')).toBeTruthy();
      expect(view.getByText('If the swap does not complete, your bitcoin comes back to Arkade.')).toBeTruthy();
      expect(pay).not.toHaveBeenCalled();
      await act(async () => { fireEvent.press(view.getByText('Swap 9.443 USDT')); });
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(pay).toHaveBeenCalledWith(expect.objectContaining({ pays: 20_000 }), expect.any(Number));
      expect(view.getByText('Swap started')).toBeTruthy();
    });

    test('one the providers refuse is refused before there is anything to confirm', async () => {
      prepare.mockRejectedValueOnce(new Error('This swap is not available right now.'));
      const view = await review();
      expect(view.getByText('This swap is not available right now.')).toBeTruthy();
      expect(view.queryByText(/^Swap 9/)).toBeNull();
      await act(async () => { fireEvent.press(view.getByText('Check again')); });
      expect(view.getByText('Swap 9.443 USDT')).toBeTruthy();
      expect(pay).not.toHaveBeenCalled();
    });

    test('terms that waited too long are agreed again, and worse ones are shown before paying', async () => {
      prepare.mockResolvedValueOnce(terms({ swap: { id: 'old' }, agreedAt: Date.now() - 61_000 })).mockResolvedValue(terms({ swap: { id: 'fresh' }, receives: 9_300_000 }));
      const view = await review();
      await act(async () => { fireEvent.press(view.getByText('Swap 9.443 USDT')); });
      expect(pay).not.toHaveBeenCalled();
      expect(view.getByText('The final amounts are 20,000 sats for 9.30 USDT. Confirm to continue.')).toBeTruthy();
      await act(async () => { fireEvent.press(view.getByText('Swap 9.30 USDT')); });
      expect(pay.mock.calls.map(c => c[0].swap.id)).toEqual(['fresh']);
    });

    test('an answer for terms no longer under review is not kept', async () => {
      let answer!: (swap: object) => void;
      prepare.mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockReturnValue(new Promise(() => undefined));
      const view = await review();
      await act(async () => { fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '21000'); });
      await act(async () => { answer(terms({ receives: 99_000_000 })); });
      expect(view.queryByText(/99\.00/)).toBeNull();
      expect(view.getByText('Checking with KaleidoSwap…')).toBeTruthy();
    });

    test('a payment without a clear answer says not to start the swap again', async () => {
      pay.mockResolvedValue({ state: 'unconfirmed' });
      const view = await review();
      await act(async () => { fireEvent.press(view.getByText('Swap 9.443 USDT')); });
      expect(view.getByText('Payment not confirmed')).toBeTruthy();
      expect(view.getByText(/It may have been sent/)).toBeTruthy();
    });
  });

  test('the amount to receive can be typed instead, and the review asks for what pays for it', async () => {
    const view = await open();
    fireEvent.changeText(view.getByLabelText('Amount to receive in USDT'), '20');
    expect(view.getByLabelText('Amount to receive in USDT').props.value).toBe('20');
    const pays = Number(view.getByLabelText('Amount to pay in sats').props.value);
    expect(pays).toBeGreaterThan(42_000);
    // Typing the other side again takes over.
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    expect(view.getByLabelText('Amount to receive in USDT').props.value).toBe('8.94');
    fireEvent.changeText(view.getByLabelText('Amount to receive in USDT'), '1');
    expect(view.getByText(/^The smallest swap is 4\.\d+ USDT$/)).toBeTruthy(); // in what was typed
  });

  test('an amount is not carried to another swap when the maker withdraws the chosen one', async () => {
    const { ScrollView } = require('react-native');
    const view = await open();
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '20000');
    const refresh = () => act(async () => { await view.UNSAFE_getAllByType(ScrollView)[0].props.refreshControl.props.onRefresh(); });
    await refresh();
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats').props.value).toBe('20000'), { timeout: 3000 });
    mockLoadMakerCatalog.mockResolvedValue(catalog(payArkade, getUsdt));
    await refresh();
    await waitFor(() => expect(view.getByLabelText('Amount to pay in sats').props.value).toBe(''), { timeout: 3000 });
  });

  test('bitcoin and USDT are swapped inside the on-chain wallet, with worse terms confirmed first', async () => {
    mockLoadMakerCatalog.mockResolvedValue(catalog(
      leg({ id: 'submarine:USDT-RGB:BTC', kind: 'submarine', from: 'USDT · RGB', to: 'Bitcoin · Lightning', rawFrom: 'USDT-RGB', rawTo: 'BTC', rate: 0.002, min: 10_000_000, max: 900_000_000 }), getBitcoin,
    ));
    const run = require('../services/makerSwapRun');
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
    } finally { [prepare, pay].forEach(spy => spy.mockRestore()); mockInventory.pop(); mockOnchainWallet = null; }
  });

  test('a missing account is said before the review, not after the hold', async () => {
    jest.spyOn(require('../services/kaleidoPay/connect'), 'receiveAccountChain').mockImplementation(account => (account === 'SPARK' ? 'mainnet' : undefined));
    blocked.mockRestore();
    const navigate = jest.fn();
    const view = render(<SwapScreen navigation={{ navigate }} />);
    await waitFor(() => expect(view.getByText('This swap uses the wallet on this phone. Turn on RGB on this phone.')).toBeTruthy(), { timeout: 3000 });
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
    fireEvent.press(view.getByText('The smallest swap is 11,030 sats'));
    fireEvent.changeText(view.getByLabelText('Amount to pay in sats'), '2000000');
    fireEvent.press(view.getByText('The largest swap is 1,003,999 sats'));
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

test('reads the balances again when the screen comes back into view', async () => {
  const arkade = jest.fn(async () => ({ confirmed: 55_583, unconfirmed: 0, total: 55_583 }));
  const { protocolManager } = require('../services/protocols');
  const adapters = jest.spyOn(protocolManager, 'getAdapterIfAvailable').mockImplementation(p => (p === 'ARKADE' ? { isConnected: () => true, getBtcBalance: arkade } : null));
  const wallet = mockState.wallet;
  (mockState as any).wallet = { ...wallet, activeWallet: { id: 1 }, btcBalance: { byProtocol: { ARKADE: { confirmed: 45_583, unconfirmed: 0, total: 45_583 } } } };
  try {
    let focus = () => undefined as void;
    render(<SwapScreen navigation={{ navigate: jest.fn(), addListener: (_: string, run: () => void) => { focus = run; return () => undefined; } }} />);
    await waitFor(() => expect(arkade).toHaveBeenCalledTimes(1));
    focus(); // the first view of the screen
    expect(arkade).toHaveBeenCalledTimes(1);
    mockDispatch.mockClear();
    focus();
    await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ balance: { byProtocol: { ARKADE: expect.objectContaining({ confirmed: 55_583 }) } } }) })));
  } finally { mockState.wallet = wallet; adapters.mockRestore(); }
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
