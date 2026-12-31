import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MakerRoute } from './makerRoutes';
import { loadMakerV2Swaps, saveMakerV2Swap } from './makerV2';
import { makerRouteBlocked, makerRoutesInApp, makerSwapNeedsReview, onchainWalletStarting, payMakerPair, payMakerSwap, prepareMakerSwap } from './makerSwapRun';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
let mockChains: Record<string, string | undefined>;
let mockArkade: any;
jest.mock('./kaleidoPay/connect', () => ({ receiveAccountChain: (a: string) => mockChains[a], arkadeReceiveOptions: () => mockArkade }));
const mockArkadeInvoice = jest.fn();
jest.mock('./kaleidoPay/arkadeIntents', () => ({ createArkadeLightningReceive: (...a: unknown[]) => mockArkadeInvoice(...a), isLightningSendMarket: () => false, isLightningReceiveMarket: () => false }));
const mockSend = jest.fn();
const mockSpark = { createInvoice: jest.fn(), payInvoice: jest.fn() };
jest.mock('./protocols', () => ({
  protocolManager: { getAdapterIfAvailable: () => mockSpark }, rgbAccountAdapter: () => ({ sendBtcOnchain: mockSend }), rgbAccountIsOnDevice: () => true,
}));
jest.mock('./DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ encrypted_mnemonic: 'seed words' }) }) } }));
let mockAssets: string[] = [];
let mockStored: string | null = null;
jest.mock('./protocols/rgbL1', () => ({ loadRgbL1Network: async () => mockStored }));
const mockSlots = jest.fn();
jest.mock('./kaleidoPay/rgbL1Pay', () => ({ sendPreparingSlots: (...a: unknown[]) => mockSlots(...a) }));
jest.mock('./makerSwaps', () => ({ createPair: jest.fn(), payPair: jest.fn(), swapContext: jest.fn(), swapErrorText: String }));
jest.mock('./makerSwaps/context', () => ({ swapAssets: () => mockAssets }));
const mockSubmarine = jest.fn();
const mockTip = jest.fn();
jest.mock('./makerV2', () => ({
  ...jest.requireActual('./makerV2'),
  createMakerV2SubmarineSwap: (...a: unknown[]) => mockSubmarine(...a),
  blockHeight: async () => mockTip(),
  lightningInvoiceSats: (invoice: string) => Number(invoice.split(':')[1]) || null,
}));

const submarine = { action: 'submarine-v2', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', pairHash: 'h', rate: 1, min: 25_000, max: 1e6, feePercent: 0.3, minerFee: 930 } as MakerRoute;
const reverse = { ...submarine, action: 'reverse-v2', kind: 'reverse' } as MakerRoute;
const saved = async (over: object) => { await saveMakerV2Swap({ id: 's1', kind: 'submarine', from: 'BTC', to: 'BTC', address: 'tb1lock', invoice: 'lntbs1', expectedAmount: 26_005, status: 'invoice.set', network: 'mutinynet', timeoutBlockHeight: 1_300, ...over } as any); };

beforeEach(async () => {
  await AsyncStorage.clear();
  // Not resetAllMocks: the storage mock would lose its implementation.
  [mockArkadeInvoice, mockSend, mockSubmarine, mockSpark.createInvoice, mockSpark.payInvoice].forEach(m => m.mockReset());
  mockTip.mockReset().mockReturnValue(1_000);
  mockChains = { RGB: 'mutinynet', ARKADE: 'mutinynet' };
  mockArkade = { network: 'mutinynet' };
  mockAssets = ['BTC'];
});

test('says before the review which account is missing', () => {
  expect(makerRouteBlocked(submarine, 'mutinynet')).toBeNull();
  expect(makerRouteBlocked(reverse, 'mutinynet')).toBe('This swap is paid over Lightning. Turn on Spark to pay it.');
  mockArkade = null;
  expect(makerRouteBlocked(submarine, 'mutinynet')).toBe('This swap arrives over Lightning. Turn on Arkade on Mutinynet to receive it.');
  mockChains = { SPARK: 'mainnet', RGB: 'mainnet' };
  expect(makerRouteBlocked(submarine, 'mutinynet')).toContain('Turn on RGB on this phone on Mutinynet');
  expect(makerRouteBlocked(submarine, 'mainnet')).toBeNull(); // Spark receives it
});

test('never agrees or pays a swap that is not bitcoin on both sides', async () => {
  for (const [rawFrom, rawTo] of [['USDT', 'BTC'], ['L-BTC', 'BTC'], ['BTC', 'USDT']]) {
    await expect(prepareMakerSwap({ route: { ...submarine, rawFrom, rawTo }, sats: 25_000, network: 'mutinynet', makerUrl: 'https://m' })).rejects.toThrow('not available');
    await saved({ from: rawFrom, to: rawTo });
    await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('only swap bitcoin');
    expect((await loadMakerV2Swaps())[0].startedAt).toBeUndefined();
  }
  expect(mockArkadeInvoice).not.toHaveBeenCalled();
  expect(mockSubmarine).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test('prices the swap on the invoice Arkade asks for, not on what was typed', async () => {
  mockArkadeInvoice.mockResolvedValue({ invoice: 'lntbs:25100' });
  await prepareMakerSwap({ route: submarine, sats: 25_000, network: 'mutinynet', makerUrl: 'https://m' });
  expect(mockSubmarine).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'lntbs:25100', expected: 26_105, mnemonic: 'seed words', network: 'mutinynet' }));
});

test('asks the maker for the Arkade invoice first, then the others, and says so when none can be reached', async () => {
  const prepare = () => prepareMakerSwap({ route: submarine, sats: 25_000, network: 'mutinynet', makerUrl: 'https://m' });
  mockArkadeInvoice.mockImplementation(async ({ providerId }) => ({ invoice: providerId ? 'own:25100' : 'other:25100' }));
  mockSubmarine.mockImplementation(async ({ invoice }) => { if (invoice.startsWith('own')) throw new Error('Maker swap rejected: internal_hop_unsupported'); return { id: 's2' }; });
  expect(await prepare()).toEqual({ id: 's2' });
  mockSubmarine.mockRejectedValue(new Error('Maker swap rejected: invoice_no_route: no route'));
  await expect(prepare()).rejects.toThrow('This swap is not available right now: KaleidoSwap cannot reach your Arkade account over Lightning. Nothing was paid.');
});

test('only terms worse than the estimate need a second look', () => {
  const into = (expectedAmount: number) => ({ kind: 'submarine', expectedAmount }) as any;
  const out = (onchainAmount: number) => ({ kind: 'reverse', onchainAmount }) as any;
  expect([into(26_010), into(26_011), into(20_000)].map(s => makerSwapNeedsReview(s, 26_000))).toEqual([false, true, false]);
  expect([out(22_000), out(21_989), out(23_000)].map(s => makerSwapNeedsReview(s, 22_000))).toEqual([false, true, false]);
});

test('pays a swap once, and keeps its transaction', async () => {
  await saved({});
  mockSend.mockResolvedValue({ txid: 'aa' });
  expect(await payMakerSwap('s1', 'mutinynet')).toEqual({ state: 'sent' });
  expect(mockSend).toHaveBeenCalledWith({ address: 'tb1lock', amount: 26_005 });
  expect((await loadMakerV2Swaps())[0]).toMatchObject({ txid: 'aa', status: 'transaction.mempool', startedAt: expect.any(Number) });
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('already paid');
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test.each([
  ['into Lightning, already due', { timeoutBlockHeight: 1_000 }],
  ['into Lightning, locked for months', { timeoutBlockHeight: 1_000 + 40_321 }],
  ['into Lightning, without a limit', { timeoutBlockHeight: NaN }],
  ['out of Lightning, too short to claim', { kind: 'reverse', timeoutBlockHeight: 1_011 }],
])('pays nothing for a swap %s', async (_name, over) => {
  mockChains.SPARK = 'mutinynet';
  await saved(over);
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('unsafe time limit');
  expect([mockSend, mockSpark.payInvoice].flatMap(m => m.mock.calls)).toEqual([]);
  expect((await loadMakerV2Swaps())[0].startedAt).toBeUndefined();
});

test('pays nothing while the block height is unknown', async () => {
  await saved({});
  mockTip.mockImplementation(() => { throw new Error('offline'); });
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('Nothing was paid');
  expect(mockSend).not.toHaveBeenCalled();
});

test('a refusal for lack of funds can be retried; any other failure cannot', async () => {
  await saved({});
  mockSend.mockRejectedValueOnce(new Error('Insufficient bitcoins'));
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('Insufficient');
  mockSend.mockRejectedValueOnce(new Error('network dropped'));
  expect(await payMakerSwap('s1', 'mutinynet')).toEqual({ state: 'unconfirmed' });
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('already paid');
  expect(mockSend).toHaveBeenCalledTimes(2);
});

test('does not wait for a Lightning payment that stays open until the claim', async () => {
  jest.useFakeTimers();
  try {
    await saved({ kind: 'reverse' });
    mockChains.SPARK = 'mutinynet';
    mockSpark.payInvoice.mockReturnValue(new Promise(() => undefined));
    const paid = payMakerSwap('s1', 'mutinynet');
    await jest.advanceTimersByTimeAsync(15_000);
    expect(await paid).toEqual({ state: 'sent' });
  } finally { jest.useRealTimers(); }
});

test('pays only from this wallet: without its account nothing is started', async () => {
  await saved({});
  mockChains.RGB = 'mainnet';
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('Nothing was paid');
  expect((await loadMakerV2Swaps())[0].startedAt).toBeUndefined();
  expect(mockSend).not.toHaveBeenCalled();
});

test('offers only routes the accounts of the app can pay, and joins on-chain bitcoin with USDT', () => {
  const leg = (over: object) => ({ ...submarine, action: undefined, lockupFee: 1_000, max: 1e9, ...over }) as MakerRoute;
  const usdtIn = leg({ kind: 'submarine', from: 'USDT · RGB', rawFrom: 'USDT-RGB', rate: 0.002, min: 10_000_000 });
  const usdtOut = leg({ kind: 'reverse', to: 'USDT · RGB', rawTo: 'USDT-RGB', rate: 500, min: 50_000, max: 5e6 });
  const all = [{ ...submarine, lockupFee: 930 }, { ...reverse, lockupFee: 900 }, usdtIn, usdtOut];
  expect(makerRoutesInApp(all, 'mutinynet', false).map(r => r.id ?? r.action)).toEqual(['submarine-v2', 'pair:BTC:USDT-RGB', 'pair:USDT-RGB:BTC']);
  expect(makerRoutesInApp(all, 'mainnet', false).map(r => r.action)).toContain('reverse-v2');
  expect(makerRoutesInApp([usdtIn, usdtOut], 'mutinynet', true)).toEqual([]);
  const pair = makerRoutesInApp(all, 'mutinynet', false)[1];
  expect(makerRouteBlocked(pair, 'mutinynet')).toBe('Update the app to swap USDT on RGB.');
  mockAssets = ['BTC', 'USDT-RGB'];
  expect(makerRouteBlocked(pair, 'mutinynet')).toBeNull();
  mockChains.RGB = 'mainnet';
  expect(makerRouteBlocked(pair, 'mutinynet')).toContain('Turn on RGB on this phone');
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
