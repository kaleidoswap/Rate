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
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { makerSwapTree, TEST_NETWORK } from './makerV2Settle';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// An invoice here is `lntbs1<payment hash>`: enough for the code under test, which only reads the hash.
jest.mock('light-bolt11-decoder', () => ({
  decode: (invoice: string) => ({ sections: [{ name: 'payment_hash', value: invoice.replace(/^lntbs1/, '') }] }),
}));

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MAKER_PUB = bytesToHex(secp256k1.getPublicKey(hexToBytes('07'.repeat(32)), true));
const HASH = 'ab'.repeat(32);
/** A maker that answers a create request the way the real one does: a lockup for exactly the keys it was sent. */
function fakeMaker(over: Record<string, unknown> = {}) {
  return jest.fn(async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    const reverse = url.endsWith('/swap/reverse');
    const paymentHash = reverse ? body.preimageHash : String(body.invoice).replace(/^lntbs1/, '');
    const tree = makerSwapTree({
      kind: reverse ? 'reverse' : 'submarine', makerPublicKey: MAKER_PUB, ourPublicKey: reverse ? body.claimPublicKey : body.refundPublicKey,
      paymentHash, timeoutBlockHeight: 250_000, network: TEST_NETWORK,
    });
    const answer = reverse
      ? { id: 'rev-123', invoice: `lntbs1${paymentHash}`, lockupAddress: tree.address, refundPublicKey: MAKER_PUB, onchainAmount: 99_500, timeoutBlockHeight: 250_000, status: 'swap.created', swapAuth: 'auth-1' }
      : { id: 'sub-456', address: tree.address, claimPublicKey: MAKER_PUB, expectedAmount: 101_200, timeoutBlockHeight: 250_000, swapAuth: 'auth-2' };
    return { ok: true, text: async () => JSON.stringify({ ...answer, ...over }) };
  });
}

describe('makerV2 service', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('normalizes maker URLs to /v2 and rejects non-HTTPS', () => {
    expect(normalizeMakerV2Url('https://maker.signet.kaleidoswap.com/')).toBe('https://maker.signet.kaleidoswap.com/v2');
    expect(normalizeMakerV2Url('https://maker-next.mutinynet.kaleidoswap.com/v2/')).toBe('https://maker-next.mutinynet.kaleidoswap.com/v2');
    expect(() => normalizeMakerV2Url('http://maker.signet.kaleidoswap.com')).toThrow(/HTTPS/);
  });

  it('creates and persists a reverse swap, with what a later claim needs', async () => {
    const maker = fakeMaker();
    const quote = await createMakerV2ReverseSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, pairHash: 'abc', mnemonic: MNEMONIC, network: 'mutinynet' },
      maker as any,
    );
    expect(quote).toMatchObject({ id: 'rev-123', makerPublicKey: MAKER_PUB, network: 'mutinynet', swapAuth: 'auth-1', keyIndex: 1 });
    expect(quote.preimageNonce).toMatch(/^[0-9a-f]{32}$/);
    expect(quote.invoice).toBe(`lntbs1${quote.preimageHash}`);
    const saved = await loadMakerV2Swaps();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual(quote);
  });

  it('never repeats a preimage, even when the key counter starts again', async () => {
    const first = await createMakerV2ReverseSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: MNEMONIC }, fakeMaker() as any);
    await AsyncStorage.clear(); // a reinstall: the counter is back at 1
    const second = await createMakerV2ReverseSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: MNEMONIC }, fakeMaker() as any);
    expect(second.keyIndex).toBe(first.keyIndex);
    expect(second.preimageHash).not.toBe(first.preimageHash);
  });

  it('refuses a lockup address or an invoice that is not this swap\'s own, before anything is saved', async () => {
    const other = makerSwapTree({ kind: 'reverse', makerPublicKey: MAKER_PUB, ourPublicKey: MAKER_PUB, paymentHash: HASH, timeoutBlockHeight: 250_000, network: TEST_NETWORK }).address;
    await expect(createMakerV2ReverseSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: MNEMONIC }, fakeMaker({ lockupAddress: other }) as any))
      .rejects.toThrow('does not match this swap');
    await expect(createMakerV2ReverseSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: MNEMONIC }, fakeMaker({ invoice: `lntbs1${HASH}` }) as any))
      .rejects.toThrow('another payment hash');
    await expect(createMakerV2SubmarineSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: `lntbs1${HASH}`, mnemonic: MNEMONIC }, fakeMaker({ address: other }) as any))
      .rejects.toThrow('does not match this swap');
    expect(await loadMakerV2Swaps()).toHaveLength(0);
  });

  it('refuses to start a swap without the wallet\'s seed: its keys could never be rebuilt', async () => {
    const maker = fakeMaker();
    await expect(createMakerV2ReverseSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000 }, maker as any)).rejects.toThrow('Unlock your wallet');
    await expect(createMakerV2SubmarineSwap({ makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: `lntbs1${HASH}`, mnemonic: null }, maker as any)).rejects.toThrow('Unlock your wallet');
    expect(maker).not.toHaveBeenCalled();
  });

  it('creates and persists a submarine swap, with what a later refund needs', async () => {
    const quote = await createMakerV2SubmarineSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: `lntbs1${HASH}`, mnemonic: MNEMONIC },
      fakeMaker() as any,
    );
    expect(quote).toMatchObject({ id: 'sub-456', expectedAmount: 101200, makerPublicKey: MAKER_PUB, network: 'mutinynet', swapAuth: 'auth-2' });
    expect(quote.address).toMatch(/^tb1p/);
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
      { makerUrl: 'https://maker.signet.kaleidoswap.com', from: 'BTC', to: 'BTC', invoice: `lntbs1${HASH}`, mnemonic: MNEMONIC },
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
    const testMnemonic = MNEMONIC;
    const quote = await createMakerV2ReverseSwap(
      { makerUrl: 'https://maker.signet.kaleidoswap.com', to: 'BTC', invoiceAmount: 100000, mnemonic: testMnemonic },
      fakeMaker() as any,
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
