import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MakerRoute } from './makerRoutes';
import { loadMakerV2Swaps, saveMakerV2Swap } from './makerV2';
import { makerRouteBlocked, makerSwapNeedsReview, payMakerSwap, prepareMakerSwap } from './makerSwapRun';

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
const mockSubmarine = jest.fn();
jest.mock('./makerV2', () => ({
  ...jest.requireActual('./makerV2'),
  createMakerV2SubmarineSwap: (...a: unknown[]) => mockSubmarine(...a),
  lightningInvoiceSats: (invoice: string) => Number(invoice.split(':')[1]) || null,
}));

const submarine = { action: 'submarine-v2', kind: 'submarine', from: 'Bitcoin · on-chain', to: 'Bitcoin · Lightning', rawFrom: 'BTC', rawTo: 'BTC', pairHash: 'h', rate: 1, min: 25_000, max: 1e6, feePercent: 0.3, minerFee: 930 } as MakerRoute;
const reverse = { ...submarine, action: 'reverse-v2', kind: 'reverse' } as MakerRoute;
const saved = async (over: object) => { await saveMakerV2Swap({ id: 's1', kind: 'submarine', address: 'tb1lock', invoice: 'lntbs1', expectedAmount: 26_005, status: 'invoice.set', network: 'mutinynet', ...over } as any); };

beforeEach(async () => {
  await AsyncStorage.clear();
  // Not resetAllMocks: the storage mock would lose its implementation.
  [mockArkadeInvoice, mockSend, mockSubmarine, mockSpark.createInvoice, mockSpark.payInvoice].forEach(m => m.mockReset());
  mockChains = { RGB: 'mutinynet', ARKADE: 'mutinynet' };
  mockArkade = { network: 'mutinynet' };
});

test('says before the review which account is missing', () => {
  expect(makerRouteBlocked(submarine, 'mutinynet')).toBeNull();
  expect(makerRouteBlocked(reverse, 'mutinynet')).toBeNull();
  mockArkade = null;
  mockChains = { SPARK: 'mainnet', RGB: 'mainnet' };
  expect(makerRouteBlocked(submarine, 'mutinynet')).toBe('This swap arrives over Lightning. Turn on Arkade on Mutinynet to receive it.');
  expect(makerRouteBlocked(reverse, 'mutinynet')).toContain('Turn on RGB on this phone on Mutinynet');
  expect(makerRouteBlocked(submarine, 'mainnet')).toBeNull(); // Spark receives it
});

test('prices the swap on the invoice Arkade asks for, not on what was typed', async () => {
  mockArkadeInvoice.mockResolvedValue({ invoice: 'lntbs:25100' });
  await prepareMakerSwap({ route: submarine, sats: 25_000, network: 'mutinynet', makerUrl: 'https://m' });
  expect(mockSubmarine).toHaveBeenCalledWith(expect.objectContaining({ invoice: 'lntbs:25100', expected: 26_105, mnemonic: 'seed words', network: 'mutinynet' }));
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

test('a refusal for lack of funds can be retried; any other failure cannot', async () => {
  await saved({});
  mockSend.mockRejectedValueOnce(new Error('Insufficient bitcoins'));
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('Insufficient');
  mockSend.mockRejectedValueOnce(new Error('network dropped'));
  await expect(payMakerSwap('s1', 'mutinynet')).rejects.toThrow('may have been sent');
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

test('without a paying account on this network the user pays from elsewhere', async () => {
  await saved({});
  mockChains.RGB = 'mainnet';
  expect(await payMakerSwap('s1', 'mutinynet')).toEqual({ state: 'external', pay: 'tb1lock' });
  expect(mockSend).not.toHaveBeenCalled();
});
