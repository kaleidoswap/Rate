import AsyncStorage from '@react-native-async-storage/async-storage';
import { estimateMove, followMoves, loadMoves, maxMove, moveAccounts, moveTargets, quoteMove, startMove } from './moveFunds';
import { PaymentNotSentError } from './kaleidoPay/errors';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('./DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ id: 7 }) }) } }));
let mockChains: Record<string, string | undefined>;
jest.mock('./kaleidoPay/connect', () => ({ receiveAccountChain: (a: string) => mockChains[a], arkadeReceiveOptions: () => ({ network: mockChains.ARKADE, wallet: {}, arkServerUrl: 'https://ark' }) }));
let mockOffers: any[];
const mockExecute = jest.fn(); const mockStatus = jest.fn(); const mockConfirm = jest.fn(); const mockPreview = jest.fn();
jest.mock('./kaleidoPay', () => ({
  PaymentNotSentError: require('./kaleidoPay/errors').PaymentNotSentError, prepareKaleidoPay: async () => undefined,
  previewInput: (...a: unknown[]) => mockPreview(...a), quotePaymentOffers: async () => mockOffers,
  confirmPaymentOffer: (...a: unknown[]) => mockConfirm(...a), executePaymentOffer: (...a: unknown[]) => mockExecute(...a), checkPaymentStatus: (...a: unknown[]) => mockStatus(...a),
}));
const mockReceive = jest.fn(); const mockClaim = jest.fn();
jest.mock('./kaleidoPay/arkadeIntents', () => ({
  createArkadeLightningReceive: (...a: unknown[]) => mockReceive(...a), claimArkadeLightningReceive: (...a: unknown[]) => mockClaim(...a), estimateArkadeLightningReceive: async (_o: unknown, n: number) => n + 60,
}));
let mockExit: any;
jest.mock('./kaleidoPay/arkadePay', () => ({ arkadeExitFee: async () => mockExit }));
jest.mock('./makerSwapRun', () => ({ hasOnchainWallet: (n: string) => mockChains.RGB === n, makerWalletFees: async () => ({ claim: 0, send: 400 }), onchainBitcoin: async (sync?: boolean) => { if (sync) mockSync(); return { total: 58_945 }; } }));
const mockTxs = jest.fn(); const mockSync = jest.fn();
jest.mock('./makerSwaps', () => ({ swapContext: async () => ({ esplora: { addressTxs: (a: string) => mockTxs(a) } }) }));
let mockHistory: any[]; let mockUnclaimed: any[];
const mockSpark = {
  getBtcBalance: async () => ({ confirmed: 42_000 }), createInvoice: jest.fn(async () => ({ invoice: 'lnspark' })), getReceiveAddress: async () => ({ address: 'bc1spark' }),
  claimSparkL1Deposit: jest.fn(async () => ({ status: 'awaiting' }) as any),
  getUnderlyingSparkWallet: () => ({ getUtxosForDepositAddress: async (_a: string, _l: number, _o: number, unclaimed: boolean) => (unclaimed ? mockUnclaimed : [{ txid: 'dep' }]) }),
};
const mockArkade = { getBtcBalance: async () => ({ confirmed: 100_000 }), getBoardingAddress: async () => ({ address: 'tb1board' }) };
jest.mock('./protocols', () => ({ protocolManager: { getAdapterIfAvailable: (p: string) => (p === 'SPARK' ? mockSpark : mockArkade) }, rgbAccountAdapter: () => ({ getReceiveAddress: async () => ({ address: 'tb1fresh' }) }) }));
jest.mock('./protocols/arkadeWallet', () => ({ arkadeWalletOf: () => ({ getTransactionHistory: async () => mockHistory }) }));

const offer = (sourceId: string, sats: number, fee: number) => ({ id: sourceId, route: { sourceId }, quote: { recipientSat: sats, feeSat: fee, totalSat: sats + fee, expiresAt: 9e9 } });

beforeEach(async () => {
  await AsyncStorage.clear();
  [mockExecute, mockStatus, mockConfirm, mockReceive, mockClaim, mockTxs].forEach(m => m.mockReset());
  mockPreview.mockReset().mockResolvedValue({});
  mockStatus.mockResolvedValue({ status: 'unknown' });
  mockSpark.claimSparkL1Deposit.mockReset().mockResolvedValue({ status: 'awaiting' });
  mockChains = { RGB: 'mutinynet', ARKADE: 'mutinynet', SPARK: 'mainnet' };
  mockHistory = []; mockUnclaimed = []; mockExit = null;
});

test('money moves only between accounts on the same network', async () => {
  const accounts = await moveAccounts();
  expect(accounts.map(a => [a.account, a.sats])).toEqual([['onchain', 58_945], ['arkade', 100_000], ['spark', 42_000]]);
  expect(moveTargets(accounts, 'onchain').map(a => a.account)).toEqual(['arkade']);
  expect(moveTargets(accounts, 'spark')).toEqual([]);
});

test('is priced from the chosen account, never from another that could pay the same address', async () => {
  mockOffers = [offer('arkade-onchain', 20_000, 1), offer('rgb-btc', 20_000, 320)];
  const quote = await quoteMove({ from: 'onchain', to: 'arkade', sats: 20_000 });
  expect(mockPreview).toHaveBeenCalledWith('tb1board', 20_000, expect.any(String), { networks: ['mutinynet'] });
  expect(quote).toMatchObject({ feeSat: 320, totalSat: 20_320, address: 'tb1board' });
  mockOffers = [{ ...offer('rgb-btc', 20_000, 1), quote: undefined, unavailable: 'Not enough balance' }, offer('arkade-onchain', 20_000, 1)];
  await expect(quoteMove({ from: 'onchain', to: 'arkade', sats: 20_000 })).rejects.toThrow('Not enough balance');
});

test('a provider that refuses is known at the review, and typing opens no Arkade swap', async () => {
  mockChains = { ARKADE: 'mainnet', SPARK: 'mainnet' };
  mockOffers = [offer('arkade', 20_000, 100)];
  mockConfirm.mockRejectedValueOnce(new Error('No swap right now.')).mockResolvedValue(20_090);
  await expect(quoteMove({ from: 'arkade', to: 'spark', sats: 20_000, binding: true })).rejects.toThrow('No swap right now.');
  expect(await quoteMove({ from: 'arkade', to: 'spark', sats: 20_000, binding: true })).toMatchObject({ feeSat: 90, totalSat: 20_090 });
  expect(await estimateMove({ from: 'spark', to: 'arkade', sats: 20_000 })).toEqual({ feeSat: 60, estimated: true });
  expect(mockReceive).not.toHaveBeenCalled();
});

test('MAX leaves room for the cost', async () => {
  expect(await maxMove('onchain', 'arkade', 58_945)).toBe(58_545);
  mockExit = { output: 200, inputs: 80, change: 99_700 };
  expect(await maxMove('arkade', 'onchain', 100_000)).toBe(99_700);
  mockExit = { output: 200, inputs: 0 };
  expect(await maxMove('arkade', 'onchain', 100_000)).toBe(99_800);
  expect(await maxMove('spark', 'arkade', 42_000)).toBe(41_880);
});

const start = async (from: any, to: any, source: string, result: object) => {
  mockOffers = [offer(source, 20_000, 300)];
  mockReceive.mockResolvedValue({ invoice: 'lnark', rfqId: 'rfq' });
  mockExecute.mockResolvedValueOnce(result);
  return startMove(await quoteMove({ from, to, sats: 20_000 }), { from: 1, to: 2 });
};

test('is saved before it is sent, and forgotten only when nothing was sent', async () => {
  mockOffers = [offer('rgb-btc', 20_000, 300)];
  const quote = await quoteMove({ from: 'onchain', to: 'arkade', sats: 20_000 });
  mockExecute.mockImplementationOnce(async () => { expect(await loadMoves()).toMatchObject([{ state: 'sending', totalSat: 20_300 }]); throw new PaymentNotSentError('Price expired'); });
  await expect(startMove(quote)).rejects.toThrow('Price expired');
  expect(await loadMoves()).toEqual([]);
  mockExecute.mockResolvedValueOnce({ status: 'unknown' });
  expect(await startMove(quote)).toMatchObject({ state: 'sending' });
  expect(await loadMoves()).toHaveLength(1);
});

test('on-chain to Arkade arrives when Arkade has settled that very deposit', async () => {
  await start('onchain', 'arkade', 'rgb-btc', { status: 'completed', reference: 'dep' });
  mockHistory = [{ key: { boardingTxid: 'other' }, settled: true }, { key: { boardingTxid: 'dep' }, settled: false }];
  await followMoves();
  expect(await loadMoves()).toMatchObject([{ state: 'sent', reference: 'dep' }]);
  mockHistory = [{ key: { boardingTxid: 'dep' }, settled: true }];
  await followMoves();
  expect(await loadMoves()).toMatchObject([{ state: 'arrived', doneAt: expect.any(Number) }]);
});

test('Arkade to on-chain arrives with a confirmed payment to its own address', async () => {
  await start('arkade', 'onchain', 'arkade-onchain', { status: 'completed', reference: 'commit' });
  const tx = (confirmed: boolean, value: number) => [{ txid: 'x', status: { confirmed }, vout: [{ scriptpubkey_address: 'tb1fresh', value }] }];
  for (const txs of [[], tx(false, 20_000), tx(true, 19_999)]) {
    mockTxs.mockResolvedValue(txs);
    await followMoves();
    expect((await loadMoves())[0].state).toBe('sent');
  }
  mockTxs.mockResolvedValue(tx(true, 20_000));
  await followMoves();
  expect((await loadMoves())[0]).toMatchObject({ state: 'arrived', arrivalTxid: 'x' });
  expect(mockSync).toHaveBeenCalledTimes(1); // so the balance shown with it is the new one
});

test('on-chain to Spark arrives once Spark collected the deposit, by this pass or another', async () => {
  mockChains.RGB = 'mainnet';
  await start('onchain', 'spark', 'rgb-btc', { status: 'completed', reference: 'dep' });
  mockUnclaimed = [{ txid: 'dep' }];
  await followMoves();
  expect((await loadMoves())[0].state).toBe('sent');
  expect(mockSpark.claimSparkL1Deposit).toHaveBeenCalledWith({ address: 'bc1spark' });
  mockUnclaimed = [];
  await followMoves();
  expect((await loadMoves())[0].state).toBe('arrived');
});

test('Lightning moves end with the payment\'s own proof', async () => {
  mockChains = { ARKADE: 'mainnet', SPARK: 'mainnet' };
  expect(await start('arkade', 'spark', 'arkade', { status: 'completed', reference: 'f' })).toMatchObject({ state: 'arrived' });
  // Spark having paid does not mean Arkade has collected.
  expect(await start('spark', 'arkade', 'spark-ln', { status: 'completed', reference: 'h' })).toMatchObject({ state: 'sent', rfqId: 'rfq' });
  mockClaim.mockResolvedValueOnce('funded').mockResolvedValue('settled');
  await followMoves();
  expect((await loadMoves())[0].state).toBe('sent');
  await followMoves();
  expect((await loadMoves())[0].state).toBe('arrived');
});

test('a move whose payment came back says so', async () => {
  mockChains = { ARKADE: 'mainnet', SPARK: 'mainnet' };
  await start('arkade', 'spark', 'arkade', { status: 'pending', reference: 'f' });
  mockStatus.mockResolvedValue({ status: 'failed', resolution: 'refunded', detail: 'Refunded to Arkade.' });
  await followMoves();
  expect(await loadMoves()).toMatchObject([{ state: 'returned', detail: 'Refunded to Arkade.' }]);
  mockStatus.mockClear();
  await followMoves();
  expect(mockStatus).not.toHaveBeenCalled();
});
