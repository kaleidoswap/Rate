import type { MakerRoute } from './makerRoutes';
import { makerRouteBlocked, makerRoutesInApp, onchainWalletStarting, payMakerPair } from './makerSwapRun';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
let mockChains: Record<string, string | undefined>;
let mockArkade: any;
jest.mock('./kaleidoPay/connect', () => ({ receiveAccountChain: (a: string) => mockChains[a], arkadeReceiveOptions: () => mockArkade }));
jest.mock('./kaleidoPay/arkadeIntents', () => ({ isLightningSendMarket: () => false, isLightningReceiveMarket: () => false }));
jest.mock('./protocols', () => ({
  rgbAccountAdapter: () => ({}), rgbAccountIsOnDevice: () => true,
}));
jest.mock('./DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ encrypted_mnemonic: 'seed words' }) }) } }));
let mockAssets: string[] = [];
let mockStored: string | null = null;
jest.mock('./protocols/rgbL1', () => ({ loadRgbL1Network: async () => mockStored }));
const mockSlots = jest.fn();
jest.mock('./kaleidoPay/rgbL1Pay', () => ({ sendPreparingSlots: (...a: unknown[]) => mockSlots(...a) }));
jest.mock('./makerSwaps', () => ({ createPair: jest.fn(), payPair: jest.fn(), swapContext: jest.fn(), swapErrorText: String }));
jest.mock('./makerSwaps/context', () => ({ swapAssets: () => mockAssets }));
const submarine = { action: 'submarine-v2', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', pairHash: 'h', rate: 1, min: 25_000, max: 1e6, feePercent: 0.3, minerFee: 930 } as MakerRoute;
const reverse = { ...submarine, action: 'reverse-v2', kind: 'reverse' } as MakerRoute;

beforeEach(() => {
  mockChains = { RGB: 'mutinynet', ARKADE: 'mutinynet' };
  mockArkade = { network: 'mutinynet' };
  mockAssets = ['BTC'];
});

test('joins bitcoin, on-chain or in Arkade, with USDT and never bitcoin with bitcoin', () => {
  const leg = (over: object) => ({ ...submarine, action: undefined, lockupFee: 1_000, max: 1e9, ...over }) as MakerRoute;
  const usdtIn = leg({ kind: 'submarine', from: 'USDT · RGB', rawFrom: 'USDT-RGB', rate: 0.002, min: 10_000_000 });
  const usdtOut = leg({ kind: 'reverse', to: 'USDT · RGB', rawTo: 'USDT-RGB', rate: 500, min: 50_000, max: 5e6 });
  const all = [{ ...submarine, lockupFee: 930 }, { ...reverse, lockupFee: 900 }, usdtIn, usdtOut];
  expect(makerRoutesInApp(all, false).map(r => r.id)).toEqual(['pair:BTC:USDT-RGB', 'pair:USDT-RGB:BTC']);
  expect(makerRoutesInApp([usdtIn, usdtOut], true)).toEqual([]);
  const arkadeIn = leg({ kind: 'submarine', from: 'Bitcoin · Arkade', rawFrom: 'ARKD', action: 'send-arkade' });
  const arkadeOut = leg({ kind: 'reverse', to: 'Bitcoin · Arkade', rawTo: 'ARKD', action: 'receive-arkade' });
  expect(makerRoutesInApp([...all, arkadeIn, arkadeOut], false).map(r => r.id)).toEqual(['pair:BTC:USDT-RGB', 'pair:ARKD:USDT-RGB', 'pair:USDT-RGB:BTC', 'pair:USDT-RGB:ARKD']);
  // A maker that lists Arkade without selling it over Lightning cannot serve it.
  expect(makerRoutesInApp([usdtOut, { ...arkadeIn, action: undefined }], false)).toEqual([]);

  const [pair] = makerRoutesInApp(all, false);
  const [arkadePair] = makerRoutesInApp([arkadeIn, usdtOut], false);
  expect(makerRouteBlocked(pair, 'mutinynet')).toBe('Update the app to swap USDT on RGB.');
  mockAssets = ['BTC', 'USDT-RGB'];
  expect(makerRouteBlocked(pair, 'mutinynet')).toBeNull();
  expect(makerRouteBlocked(arkadePair, 'mutinynet')).toBeNull();
  mockArkade = null;
  expect(makerRouteBlocked(pair, 'mutinynet')).toBeNull();
  expect(makerRouteBlocked(arkadePair, 'mutinynet')).toBe('This swap uses your Arkade account. Turn on Arkade on Mutinynet.');
  mockChains.RGB = 'mainnet';
  expect(makerRouteBlocked(pair, 'mutinynet')).toContain('Turn on RGB on this phone on Mutinynet');
});

test('tells an on-chain wallet that is still connecting from one that is off', async () => {
  mockStored = 'mutinynet';
  expect(await onchainWalletStarting()).toBeNull(); // connected
  mockChains = {};
  expect(await onchainWalletStarting()).toBe('mutinynet');
  mockStored = null;
  expect(await onchainWalletStarting()).toBeNull();
});

test('makes room for the USDT that stays behind, and only then', async () => {
  const swaps = require('./makerSwaps');
  swaps.swapContext.mockResolvedValue({ esplora: { feeRate: async () => 7 } });
  swaps.payPair.mockResolvedValue('sent');
  mockSlots.mockReset().mockImplementation((_adapter, send) => send());
  expect(await payMakerPair({ into: { id: 'a' }, out: {} } as any)).toEqual({ state: 'sent' });
  expect(mockSlots).not.toHaveBeenCalled();
  await payMakerPair({ into: { id: 'b', rgb: {} }, out: {} } as any);
  expect(mockSlots).toHaveBeenCalledWith(expect.anything(), expect.any(Function), 7);
});
