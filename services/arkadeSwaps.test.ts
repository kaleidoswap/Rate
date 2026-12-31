import AsyncStorage from '@react-native-async-storage/async-storage';
import { arkadeSwapNeedsReview, followArkadeSwaps, payArkadeSwap, prepareArkadeSwap } from './arkadeSwaps';
import { PaymentNotSentError } from './kaleidoPay/errors';
import { makerPairRoutes, pairOutput } from './makerPairs';
import type { MakerRoute } from './makerRoutes';
import { addSwap, getSwap, updateSwap } from './makerSwaps/store';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-secure-store', () => ({}));
jest.mock('./DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ id: 7 }) }) } }));
const mockOffers = jest.fn(); const mockConfirm = jest.fn(); const mockExecute = jest.fn(); const mockStatus = jest.fn();
jest.mock('./kaleidoPay', () => ({
  PaymentNotSentError: require('./kaleidoPay/errors').PaymentNotSentError, prepareKaleidoPay: async () => undefined, previewInput: async () => ({}),
  quotePaymentOffers: () => mockOffers(), confirmPaymentOffer: () => mockConfirm(), executePaymentOffer: (...a: unknown[]) => mockExecute(...a), checkPaymentStatus: (...a: unknown[]) => mockStatus(...a),
}));
const mockReceive = jest.fn(); const mockClaim = jest.fn();
jest.mock('./kaleidoPay/arkadeIntents', () => ({ createArkadeLightningReceive: (...a: unknown[]) => mockReceive(...a), claimArkadeLightningReceive: (...a: unknown[]) => mockClaim(...a) }));
jest.mock('./kaleidoPay/connect', () => ({ arkadeReceiveOptions: () => ({ network: 'mutinynet', wallet: {}, arkServerUrl: 'https://ark' }) }));
jest.mock('./kaleidoPay/rgbL1Pay', () => ({ sendPreparingSlots: (_a: unknown, send: () => unknown) => send() }));
jest.mock('./protocols', () => ({ rgbAccountAdapter: () => ({}) }));
let mockMakerStatus = 'swap.created';
jest.mock('./makerSwaps', () => ({
  activeWalletSwaps: () => require('./makerSwaps/store').listSwaps(7), swapErrorText: (e: any) => e?.message ?? String(e),
  swapContext: async () => ({ walletId: 7, esplora: { feeRate: async () => 2 }, client: () => ({ getSwap: async () => ({ status: mockMakerStatus }) }) }),
}));
const mockCreate = { reverse: jest.fn(), submarine: jest.fn(), fund: jest.fn() };
jest.mock('./makerSwaps/create', () => ({ createReverse: (...a: unknown[]) => mockCreate.reverse(...a), createSubmarine: (...a: unknown[]) => mockCreate.submarine(...a), fundSubmarine: (...a: unknown[]) => mockCreate.fund(...a) }));

const leg = (over: object) => ({ kind: 'submarine', from: '', to: '', rawFrom: 'BTC', rawTo: 'BTC', rate: 1, min: 1_000, max: 1e9, feePercent: 0.5, minerFee: 0, lockupFee: 0, ...over }) as MakerRoute;
const [out, into] = makerPairRoutes([
  leg({ rawFrom: 'ARKD', action: 'send-arkade' }), leg({ kind: 'reverse', rawTo: 'ARKD', action: 'receive-arkade' }),
  leg({ kind: 'reverse', rawTo: 'USDT-RGB', rate: 500, max: 1e9 }), leg({ rawFrom: 'USDT-RGB', rate: 0.002 }),
], false);
const base = { id: 's1', asset: 'USDT-RGB', network: 'mutinynet', makerUrl: 'https://m', invoice: 'ln', invoiceSat: 59_700, amount: 29_000_000, address: '', timeoutHeight: 1, keyIndex: 0, response: '', createdAt: 1, status: 'swap.created' } as any;
const saved = () => getSwap(7, 's1');
const paid = { route: { sourceId: 'arkade' }, quote: { totalSat: 60_010 } };

beforeEach(async () => {
  await AsyncStorage.clear();
  [mockOffers, mockConfirm, mockExecute, mockStatus, mockReceive, mockClaim, ...Object.values(mockCreate)].forEach(m => m.mockReset());
  mockMakerStatus = 'swap.created';
});

describe('from Arkade', () => {
  const swap = { ...base, kind: 'reverse' };
  const prepare = async () => {
    await addSwap(7, swap);
    mockCreate.reverse.mockResolvedValue(swap);
    mockOffers.mockResolvedValue([{ route: { sourceId: 'spark-ln' }, quote: { totalSat: 1 } }, paid]);
    mockConfirm.mockResolvedValue(60_000);
    return prepareArkadeSwap({ route: out, amount: 60_000, makerUrl: 'https://m', network: 'mutinynet' });
  };

  test('costs what the provider binds itself to, and only Arkade pays', async () => {
    const terms = await prepare();
    expect(terms).toMatchObject({ pays: 60_000, receives: 29_000_000, payment: { offer: paid } });
    expect(arkadeSwapNeedsReview({ ...terms, receives: pairOutput(out, 60_000) }, out, 60_000)).toBe(false);
    expect(arkadeSwapNeedsReview({ ...terms, pays: 60_400 }, out, 60_000)).toBe(true);
    mockConfirm.mockRejectedValue(new Error('No swaps now.'));
    await expect(prepareArkadeSwap({ route: out, amount: 60_000, makerUrl: 'https://m', network: 'mutinynet' })).rejects.toThrow('No swaps now.');
    mockConfirm.mockRejectedValue(new Error('This Lightning invoice requires a longer payment window than the provider supports. Ask for a different invoice.'));
    await expect(prepareArkadeSwap({ route: out, amount: 60_000, makerUrl: 'https://m', network: 'mutinynet' })).rejects.toThrow(/^This swap is not available right now\. Arkade cannot hold/);
  });

  test('is paid once, and can be retried only when nothing was sent', async () => {
    const terms = await prepare();
    mockExecute.mockRejectedValueOnce(new PaymentNotSentError('Price expired'));
    await expect(payArkadeSwap(terms, 900)).rejects.toThrow('Price expired');
    expect((await saved()).paidAt).toBeUndefined();
    mockExecute.mockImplementationOnce(async () => { expect(await saved()).toMatchObject({ paidAt: expect.any(Number), costSat: 900, arkade: { sats: 60_000, attemptId: 'swap-s1' } }); return { status: 'pending', reference: 'f' }; });
    expect(await payArkadeSwap(terms, 900)).toEqual({ state: 'sent' });
    await expect(payArkadeSwap(terms, 900)).rejects.toThrow('already paid');
    expect(mockExecute).toHaveBeenCalledTimes(2);
  });

  test('an unclear answer keeps the swap, and a closed one is not paid', async () => {
    const terms = await prepare();
    mockMakerStatus = 'swap.expired';
    await expect(payArkadeSwap(terms, 1)).rejects.toThrow('Nothing was paid');
    mockMakerStatus = 'swap.created';
    mockExecute.mockRejectedValue(new Error('network dropped'));
    expect(await payArkadeSwap(terms, 1)).toEqual({ state: 'unconfirmed' });
    expect((await saved()).paidAt).toBeTruthy();
  });

  test('a swap the maker closed waits for Arkade to have the bitcoin back', async () => {
    await addSwap(7, { ...swap, paidAt: 5, status: 'swap.expired', arkade: { sats: 60_000, attemptId: 'swap-s1' } });
    mockStatus.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValue({ status: 'failed', resolution: 'refunded' });
    await followArkadeSwaps();
    expect((await saved()).arkade!.returnedAt).toBeUndefined();
    await followArkadeSwaps();
    expect((await saved()).arkade!.returnedAt).toBeTruthy();
    await followArkadeSwaps();
    expect(mockStatus).toHaveBeenCalledTimes(2);
  });
});

describe('into Arkade', () => {
  const swap = { ...base, kind: 'submarine' };
  const receive = { rfqId: 'rfq', invoice: 'lnark', amountSats: 39_000, expiresAt: Date.now() / 1000 + 3_600 };
  const prepare = () => prepareArkadeSwap({ route: into, amount: 20_000_000, makerUrl: 'https://m', network: 'mutinynet' });

  test('tries the maker\'s own invoice first, and refuses one that expires too soon', async () => {
    mockReceive.mockResolvedValueOnce({ ...receive, expiresAt: Date.now() / 1000 + 60 }).mockResolvedValue(receive);
    mockCreate.submarine.mockResolvedValue(swap);
    expect(await prepare()).toMatchObject({ pays: 29_000_000, receives: 39_000, receive });
    expect(mockReceive.mock.calls.map(c => c[0].providerId)).toEqual(['kaleidoswap', undefined]);
    mockCreate.submarine.mockRejectedValue(new Error('invoice_no_route'));
    await expect(prepare()).rejects.toThrow('KaleidoSwap cannot reach your Arkade account. Nothing was paid.');
  });

  test('sends the USDT and completes only when Arkade collected the bitcoin', async () => {
    await addSwap(7, swap);
    mockReceive.mockResolvedValue(receive);
    mockCreate.submarine.mockResolvedValue(swap);
    mockCreate.fund.mockRejectedValueOnce(new Error('Insufficient')).mockImplementation(async () => updateSwap(7, 's1', { fundingStartedAt: 5, lockTxid: 'lock' }));
    const terms = await prepare();
    await expect(payArkadeSwap(terms, 1)).rejects.toThrow('Insufficient');
    expect(await payArkadeSwap(terms, 1)).toEqual({ state: 'sent' });
    mockClaim.mockResolvedValueOnce('funded').mockResolvedValue('settled');
    await followArkadeSwaps();
    expect((await saved()).arkade!.arrivedAt).toBeUndefined();
    await followArkadeSwaps();
    expect((await saved()).arkade).toMatchObject({ sats: 39_000, rfqId: 'rfq', arrivedAt: expect.any(Number) });
    await followArkadeSwaps();
    expect(mockClaim).toHaveBeenCalledTimes(2);
  });
});
