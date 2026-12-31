const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => mockStorage.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mockStorage.set(k, v); }),
  getAllKeys: jest.fn(async () => [...mockStorage.keys()]),
}));
const mockReconcile = jest.fn(async () => ({ settled: [] }));
jest.mock('kaleidoswap/arkade', () => ({
  ArkadeIntentsVenue: class { reconcile() { return mockReconcile(); } },
}));
jest.mock('@arkade-os/swap/protocol', () => ({ discoverMarkets: jest.fn(async () => []), httpTransport: jest.fn() }));
jest.mock('@arkade-os/swap/nostr', () => ({ nostrRfqTransport: jest.fn() }));

import {
  arkadeExitFee, arkadeOffchainFee, connectArkadePayAccounts, createArkadeAccount, createArkadeOnchainAccount, outputScriptHex,
} from './arkadePay';
import { checkPaymentStatus, executePaymentOffer, previewTarget, quotePaymentOffers, registerKaleidoPayAccount, PaymentNotSentError } from './index';
import type { PayTarget } from './index';

const SIGNER = '11'.repeat(32);
const OTHER = '22'.repeat(32);
const hexBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)));
const OWN_ARK = 'tark1ownserveraddressxxxxxxxxxxxxxxx';
const BARK_ARK = 'tark1otherserveraddressxxxxxxxxxxxxx';
const BTC = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';

function makeAdapter(fees: any = { txFeeRate: '0.5', intentFee: { onchainOutput: '200.0', offchainInput: '' } }) {
  return {
    arkInfo: { network: 'mutinynet', signerPubkey: '03' + SIGNER, fees },
    arkSdk: { ArkAddress: { decode: (a: string) => {
      if (a === OWN_ARK) return { serverPubKey: hexBytes(SIGNER) };
      if (a === BARK_ARK) return { serverPubKey: hexBytes(OTHER) };
      throw new Error('bad address');
    } } },
    rawWallet: { arkProvider: { serverUrl: 'https://mutinynet.arkade.sh' } },
    sendPayment: jest.fn(async (r: any) => ({ txid: 'arktx', paymentHash: 'arktx', amount: r.amount, status: 'confirmed', fee: 75 })),
    offboard: jest.fn(async () => ({ txid: 'committx' })),
    getBtcBalance: jest.fn(async () => ({ confirmed: 50_000 })),
  };
}
const arkTarget = (arkAddress: string): PayTarget => ({ kind: 'ark', raw: arkAddress, arkAddress, networks: ['mutinynet'] });
const btcTarget: PayTarget = { kind: 'bitcoin', raw: BTC, address: BTC, networks: ['mutinynet'] };

beforeEach(() => { mockStorage.clear(); mockReconcile.mockClear(); });

test('fees come from the server table; an unstated fee is unknown, not zero', async () => {
  expect(arkadeOffchainFee(makeAdapter() as any)).toBe(75);
  expect(arkadeOffchainFee(makeAdapter({ txFeeRate: '0', intentFee: {} }) as any)).toBe(0);
  expect(arkadeOffchainFee(makeAdapter({ txFeeRate: '', intentFee: {} }) as any)).toBeNull();
  expect(arkadeOffchainFee(makeAdapter(null) as any)).toBeNull();
  expect(await arkadeExitFee(makeAdapter() as any, 10_000)).toEqual({ output: 200, inputs: 0 });
  expect(await arkadeExitFee(makeAdapter({ txFeeRate: '0', intentFee: { offchainInput: '0.0', onchainOutput: '' } }) as any, 10_000)).toEqual({ output: 0, inputs: 0 });
  // Without the wallet's coins a fee on them is unknown.
  expect(await arkadeExitFee(makeAdapter({ txFeeRate: '0', intentFee: { offchainInput: '10.0', onchainOutput: '200' } }) as any, 10_000)).toBeNull();
  expect(await arkadeExitFee(makeAdapter({ txFeeRate: '0', intentFee: { offchainOutput: '5.0', onchainOutput: '200' } }) as any, 10_000)).toBeNull();
  // A fee program is evaluated with the SDK estimator when it is available.
  const programmed: any = makeAdapter({ txFeeRate: '0', intentFee: { onchainOutput: 'amount * 0.01' } });
  expect(await arkadeExitFee(programmed, 10_000, '0014aa')).toBeNull();
  programmed.arkSdk.Estimator = class { evalOnchainOutput() { return { satoshis: 150 }; } };
  expect(await arkadeExitFee(programmed, 10_000, '0014aa')).toEqual({ output: 150, inputs: 0 });
  expect(outputScriptHex(BTC, 'mutinynet')).toBe('0014751e76e8199196d454941c45d1b3a323f1433bd6');
});

test('pays an Ark address on its own server directly and keeps the receipt', async () => {
  const adapter = makeAdapter();
  const off = registerKaleidoPayAccount(createArkadeAccount(adapter as any, 'mutinynet'));
  try {
    const preview = previewTarget(arkTarget(OWN_ARK), 5_000, 'a1');
    const [offer] = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
    expect(offer.quote).toMatchObject({ recipientSat: 5_000, feeSat: 75, totalSat: 5_075 });
    expect(await executePaymentOffer(preview, offer, 'att-1')).toEqual({ status: 'completed', reference: 'arktx' });
    expect(adapter.sendPayment).toHaveBeenCalledWith({ invoice: OWN_ARK, amount: 5_000 });
    expect(await checkPaymentStatus('arkade', 'att-1')).toEqual({ status: 'completed', reference: 'arktx' });
  } finally { off(); }
});

test('refuses an Ark address of another server so another account (Bark) can take it', async () => {
  const adapter = makeAdapter();
  const off = registerKaleidoPayAccount(createArkadeAccount(adapter as any, 'mutinynet'));
  try {
    const preview = previewTarget(arkTarget(BARK_ARK), 5_000, 'a2');
    const [offer] = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
    expect(offer.quote).toBeUndefined();
    expect(offer.unavailable).toContain('does not recognize');
    await expect(executePaymentOffer(preview, offer, 'att-2')).rejects.toBeInstanceOf(PaymentNotSentError);
    expect(adapter.sendPayment).not.toHaveBeenCalled();
  } finally { off(); }
});

test('unknown fee, sub-dust amount, or short balance makes the Ark option unavailable', async () => {
  for (const [adapter, amount, message] of [
    [makeAdapter({ txFeeRate: '', intentFee: {} }), 5_000, 'did not report'],
    [makeAdapter(), 200, 'minimum amount of 330 sats'],
    [Object.assign(makeAdapter(), { getBtcBalance: async () => ({ confirmed: 100 }) }), 5_000, 'Insufficient'],
  ] as const) {
    const off = registerKaleidoPayAccount(createArkadeAccount(adapter as any, 'mutinynet'));
    try {
      const [offer] = (await quotePaymentOffers(previewTarget(arkTarget(OWN_ARK), amount, 'a3'))).filter(o => o.route.sourceId === 'arkade');
      expect(offer.unavailable).toContain(message);
    } finally { off(); }
  }
});

test('pays a bitcoin address by offboarding amount + output fee', async () => {
  const adapter = makeAdapter();
  const off = registerKaleidoPayAccount(createArkadeOnchainAccount(adapter as any, 'mutinynet'));
  try {
    const preview = previewTarget(btcTarget, 20_000, 'b1');
    const [offer] = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade-onchain');
    expect(offer.quote).toMatchObject({ recipientSat: 20_000, feeSat: 200, totalSat: 20_200 });
    expect(await executePaymentOffer(preview, offer, 'att-3')).toEqual({ status: 'completed', reference: 'committx' });
    expect(adapter.offboard).toHaveBeenCalledWith(BTC, 20_200);
    expect(await checkPaymentStatus('arkade-onchain', 'att-3')).toEqual({ status: 'completed', reference: 'committx' });
  } finally { off(); }
});

test('an exit is charged on every coin it spends, and asks the SDK for the amount plus the output fee only', async () => {
  const adapter: any = makeAdapter({ txFeeRate: '0', intentFee: { offchainInput: 'recent ? amount * 0.002 : 0', onchainOutput: '200.0' } });
  adapter.arkSdk.Estimator = class { evalOffchainInput({ amount, type }: any) { return { satoshis: type === 'vtxo' ? Number(amount) * 0.002 : 0 }; } };
  let coins = [{ value: 30_000, isSwept: false }, { value: 20_000, isSwept: true }];
  adapter.rawWallet.getSpendableVtxos = async () => coins;
  const off = registerKaleidoPayAccount(createArkadeOnchainAccount(adapter, 'mutinynet'));
  const offer = async (sats: number) => {
    const preview = previewTarget(btcTarget, sats, `exit-${sats}`);
    return { preview, offer: (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade-onchain')! };
  };
  try {
    expect((await offer(49_700)).offer.unavailable).toContain('This would leave 40 sats in Arkade');
    expect((await offer(49_741)).offer.unavailable).toContain('Insufficient Arkade balance');
    const all = await offer(49_740);
    expect(all.offer.quote).toMatchObject({ feeSat: 260, totalSat: 50_000 });
    // A coin that got dearer since the review is not spent at a price nobody accepted.
    coins = [{ value: 50_000, isSwept: false }];
    await expect(executePaymentOffer(all.preview, all.offer, 'exit-1')).rejects.toBeInstanceOf(PaymentNotSentError);
    expect(adapter.offboard).not.toHaveBeenCalled();
    coins = [{ value: 50_000, isSwept: true }];
    const some = await offer(20_000);
    await executePaymentOffer(some.preview, some.offer, 'exit-2');
    expect(adapter.offboard).toHaveBeenCalledWith(BTC, 20_200);
  } finally { off(); }
});

test('an offboard refused during coin selection is reported as not sent', async () => {
  const adapter = makeAdapter();
  adapter.offboard.mockRejectedValueOnce(new Error('Amount is greater than total amount of vtxos after fees'));
  const off = registerKaleidoPayAccount(createArkadeOnchainAccount(adapter as any, 'mutinynet'));
  try {
    const preview = previewTarget(btcTarget, 20_000, 'b2');
    const [offer] = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade-onchain');
    await expect(executePaymentOffer(preview, offer, 'att-4')).rejects.toBeInstanceOf(PaymentNotSentError);
  } finally { off(); }
});

test('connect registers both accounts, recovers swaps, and unregisters', async () => {
  mockStorage.set('kaleidopay-arkade-intents-record:x', JSON.stringify({ id: 'x', phase: 'funded' }));
  const off = connectArkadePayAccounts(makeAdapter() as any, 'mutinynet');
  await new Promise(r => setTimeout(r, 0));
  expect(mockReconcile).toHaveBeenCalled();
  expect(previewTarget(btcTarget, 1_000, 'c1').plan.status).toBe('ready');
  expect(previewTarget(arkTarget(OWN_ARK), 1_000, 'c2').plan.status).toBe('ready');
  off();
  expect(previewTarget(btcTarget, 1_000, 'c3').plan.status).toBe('unsupported');
});

test('a unified code with an Ark address is paid off-chain from Arkade, not by an on-chain exit', async () => {
  const { groupOffersByAccount } = require('../../utils/send-accounts');
  const free = { txFeeRate: '0', intentFee: { offchainInput: '0.0', offchainOutput: '0.0', onchainInput: '0.0', onchainOutput: '0.0' } };
  const off = connectArkadePayAccounts(makeAdapter(free) as any, 'mutinynet');
  try {
    const unified: PayTarget = { kind: 'bitcoin', raw: `bitcoin:${BTC}?ark=${OWN_ARK}`, address: BTC, arkAddress: OWN_ARK, networks: ['mutinynet'] };
    const offers = (await quotePaymentOffers(previewTarget(unified, 5_000, 'u1'))).filter(o => o.route.kind === 'direct');
    expect(offers.map(o => o.quote?.totalSat)).toEqual([5_000, 5_000]);
    const [arkade] = groupOffersByAccount(offers, { advanced: true });
    expect(arkade.best.route).toMatchObject({ sourceId: 'arkade', to: 'ark:mutinynet' });
  } finally { off(); }
});

test('refreshes an older unknown direct payment from the adapter instead of replaying the cached status', async () => {
  mockStorage.set('kaleidopay-arkade-ark-older', JSON.stringify({ status: 'unknown', reference: 'real-tx' }));
  const adapter = { ...makeAdapter(), getPaymentStatus: jest.fn(async () => ({ status: 'confirmed' })) };
  const account = createArkadeAccount(adapter, 'mainnet');
  expect(await account.status!('older')).toEqual({ status: 'completed', reference: 'real-tx' });
  expect(adapter.getPaymentStatus).toHaveBeenCalledWith('real-tx');
  expect(await account.status!('older')).toEqual({ status: 'completed', reference: 'real-tx' });
  expect(adapter.getPaymentStatus).toHaveBeenCalledTimes(1);
});

test.each(['MIGRATABLE', 'DUE_NOW'])('accepts a rotated recipient key still allowed by the SDK (%s)', async (status) => {
  const adapter: any = makeAdapter();
  adapter.arkSdk.classifyContractSigner = jest.fn(() => ({ status }));
  const account = createArkadeAccount(adapter, 'mutinynet');
  const preview = previewTarget(arkTarget(BARK_ARK), 5000, `rotation-${status}`);
  const options = await account.quoteOptions!(preview, { kind: 'direct', sourceId: 'arkade', from: 'ark:mutinynet', to: 'ark:mutinynet' });
  expect(options[0].quote).toBeDefined();
  expect(adapter.sendPayment).not.toHaveBeenCalled();
});
test('an expired operator key asks for a fresh address before any send', async () => {
  const adapter: any = makeAdapter();
  adapter.arkSdk.classifyContractSigner = jest.fn(() => ({ status: 'EXPIRED' }));
  const account = createArkadeAccount(adapter, 'mutinynet');
  const options = await account.quoteOptions!(previewTarget(arkTarget(BARK_ARK), 5000, 'expired-key'), { kind: 'direct', sourceId: 'arkade', from: 'ark:mutinynet', to: 'ark:mutinynet' });
  expect(options[0].unavailable).toContain('new receive address');
  expect(adapter.sendPayment).not.toHaveBeenCalled();
});

test('a lost send response persists a safe explanation and never resends during verification', async () => {
  const adapter = makeAdapter();
  adapter.sendPayment.mockRejectedValueOnce(new Error('Network request failed: secret-provider-payload'));
  const account = createArkadeAccount(adapter, 'mutinynet');
  const preview = previewTarget(arkTarget(OWN_ARK), 1_000, 'lost-reply');
  const route = { kind: 'direct' as const, sourceId: 'arkade', from: 'ark:mutinynet', to: 'ark:mutinynet' };
  const quote = await account.quote!(preview, route);
  const result = await account.execute!(preview, route, quote, 'lost-reply');
  expect(result).toMatchObject({ status: 'unknown', detail: expect.stringContaining('connection to Arkade was interrupted') });
  expect(result.detail).not.toContain('secret-provider-payload');
  expect(await account.status!('lost-reply')).toEqual(result);
  expect(adapter.sendPayment).toHaveBeenCalledTimes(1);
});
