import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  broadcastBitcoinTx,
  classifyMakerV2Status,
  createMakerV2ReverseSwap,
  createMakerV2SubmarineSwap,
  estimateMakerRouteOutput,
  fetchMakerV2SwapStatus,
  fetchReverseLockupTx,
  loadMakerV2Swaps,
  normalizeMakerV2Url,
  recoverReversePreimage,
  requestCooperativeReverseClaim,
  requestCooperativeSubmarineRefund,
  resumePendingMakerV2Swaps,
} from './makerV2';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

describe('makerV2 service', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('normalizes maker URLs to /v2 and rejects non-HTTPS', () => {
    expect(normalizeMakerV2Url('https://maker.signet.kaleidoswap.com/')).toBe('https://maker.signet.kaleidoswap.com/v2');
    expect(normalizeMakerV2Url('https://maker-next.mutinynet.kaleidoswap.com/v2/')).toBe('https://maker-next.mutinynet.kaleidoswap.com/v2');
    expect(() => normalizeMakerV2Url('http://maker.signet.kaleidoswap.com')).toThrow(/HTTPS/);
  });

  it('creates and persists a reverse swap against /v2/swap/reverse', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        id: 'rev-123',
        invoice: 'lntbs100u1test',
        lockupAddress: 'tb1p_lockup',
        onchainAmount: 99500,
        timeoutBlockHeight: 250000,
        status: 'swap.created',
      }),
    });

    const quote = await createMakerV2ReverseSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'USDT-RGB', invoiceAmount: 100000, pairHash: 'abc' },
      mockFetch as any,
    );

    expect(quote.id).toBe('rev-123');
    expect(quote.invoice).toBe('lntbs100u1test');
    expect(quote.lockupAddress).toBe('tb1p_lockup');
    const saved = await loadMakerV2Swaps();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('rev-123');
  });

  it('creates and persists a submarine swap against /v2/swap/submarine', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        id: 'sub-456',
        address: 'tb1p_sub_lockup',
        expectedAmount: 101200,
        timeoutBlockHeight: 250100,
      }),
    });

    const quote = await createMakerV2SubmarineSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: 'lntbs100u1sub' },
      mockFetch as any,
    );

    expect(quote.id).toBe('sub-456');
    expect(quote.address).toBe('tb1p_sub_lockup');
    expect(quote.expectedAmount).toBe(101200);
  });

  it('keeps the maker rejection detail when a submarine invoice is refused', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 422,
      text: async () => JSON.stringify({
        error: 'invoice_no_route',
        details: "no route to the invoice's payee within the 1007000 msat routing-fee budget and the 264-block CLTV budget",
      }),
    });
    await expect(createMakerV2SubmarineSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: 'lnbcrt775u1test' },
      mockFetch as any,
    )).rejects.toThrow(/invoice_no_route: no route to the invoice's payee/);
  });

  it('polls swap status and computes fee estimates', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'transaction.confirmed', transaction: { id: 'txid999' } }),
    });

    const st = await fetchMakerV2SwapStatus('https://maker.signet.kaleidoswap.com', 'rev-123', mockFetch as any);
    expect(st).toEqual({ status: 'transaction.confirmed', txid: 'txid999' });

    const est = estimateMakerRouteOutput(100_000, 1, 0.5);
    expect(est.fee).toBeCloseTo(500);
    expect(est.receive).toBeCloseTo(99_500);

    expect(classifyMakerV2Status('reverse', 'transaction.confirmed')).toBe('ready_to_claim');
    expect(classifyMakerV2Status('reverse', 'invoice.settled')).toBe('settled');
    expect(classifyMakerV2Status('submarine', 'swap.expired')).toBe('refundable');
    expect(classifyMakerV2Status('submarine', 'transaction.claimed')).toBe('settled');
  });

  it('fetches reverse lockup transaction hex', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'locktx1', hex: '02000000', timeoutBlockHeight: 250000 }),
    });
    const tx = await fetchReverseLockupTx('https://maker.signet.kaleidoswap.com', 'rev-123', mockFetch as any);
    expect(tx).toEqual({ id: 'locktx1', hex: '02000000', timeoutBlockHeight: 250000 });
  });

  it('requests cooperative reverse claim, submarine refund, and broadcasts raw tx', async () => {
    const sigFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ pubNonce: '02nonce', partialSignature: 'deadbeef' }),
    });
    const claim = await requestCooperativeReverseClaim(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', swapId: 'rev-1', preimageHex: '00'.repeat(32), pubNonce: '02my', transactionHex: '0200' },
      sigFetch as any,
    );
    expect(claim).toEqual({ pubNonce: '02nonce', partialSignature: 'deadbeef' });

    const refund = await requestCooperativeSubmarineRefund(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', swapId: 'sub-1', pubNonce: '02my', transactionHex: '0200' },
      sigFetch as any,
    );
    expect(refund).toEqual({ pubNonce: '02nonce', partialSignature: 'deadbeef' });

    const txFetch = jest.fn().mockResolvedValue({ ok: true, text: async () => 'txid_broadcasted_123' });
    const txid = await broadcastBitcoinTx('mutinynet', '02000000', txFetch as any);
    expect(txid).toBe('txid_broadcasted_123');
  });

  it('recovers verified reverse preimage from seed and auto-resumes pending swaps', async () => {
    const testMnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const createFetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        id: 'rev-seed-1',
        invoice: 'lntbs100u1seed',
        lockupAddress: 'tb1p_seed',
        onchainAmount: 99000,
        timeoutBlockHeight: 250500,
        status: 'swap.created',
      }),
    });
    const quote = await createMakerV2ReverseSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: testMnemonic },
      createFetch as any,
    );
    const preimage = recoverReversePreimage(testMnemonic, quote);
    expect(preimage).toMatch(/^[0-9a-f]{64}$/);
    expect(() => recoverReversePreimage(testMnemonic, { ...quote, preimageHash: 'ff'.repeat(32) })).toThrow(/does not match/);

    const pollFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'transaction.confirmed', transaction: { id: 'lock_tx_42' } }),
    });
    const resumed = await resumePendingMakerV2Swaps(pollFetch as any);
    expect(resumed[0].status).toBe('transaction.confirmed');
    expect(resumed[0].txid).toBe('lock_tx_42');
  });
});
