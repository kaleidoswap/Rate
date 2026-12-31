const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => mockStorage.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mockStorage.set(k, v); }),
  removeItem: jest.fn(async (k: string) => { mockStorage.delete(k); }),
  getAllKeys: jest.fn(async () => [...mockStorage.keys()]),
}));

const HASH = 'ab'.repeat(32);
jest.mock('light-bolt11-decoder', () => ({
  decode: () => ({
    sections: [
      { name: 'amount', value: '10000000' },
      { name: 'timestamp', value: Math.floor(Date.now() / 1000) },
      { name: 'payment_hash', value: 'ab'.repeat(32) },
    ],
    expiry: 3600,
  }),
}));

// Venue fake, for swaps made before the swap client: only reconcile and claim remain in use.
const mockVenue = {
  instances: [] as any[],
  reconcile: jest.fn(),
  claim: jest.fn(),
};
jest.mock('kaleidoswap/arkade', () => ({
  ArkadeIntentsVenue: class {
    opts: any;
    constructor(opts: any) { this.opts = opts; mockVenue.instances.push(this); }
    async reconcile() { return mockVenue.reconcile(this.opts.store); }
    async claimReceive(id: string, options: any) { mockVenue.claim(id, options); return { id, phase: 'settled' }; }
  },
}));
// Arkade's swap client, faked at the module the venue code calls.
const mockClient = {
  binding: { give: 10_100 },
  quote: jest.fn(), accept: jest.fn(), state: jest.fn(), receive: jest.fn(), phase: jest.fn(), resume: jest.fn(async (_o: unknown) => {}),
};
jest.mock('./arkadeSwapClient', () => ({
  ...jest.requireActual('./arkadeSwapClient'),
  quoteLightningSend: (...args: unknown[]) => mockClient.quote(...args),
  acceptLightningSend: (...args: unknown[]) => mockClient.accept(...args),
  arkadeSwapState: (...args: unknown[]) => mockClient.state(...args),
  receiveLightningIntoArkade: (...args: unknown[]) => mockClient.receive(...args),
  lightningReceivePhase: (...args: unknown[]) => mockClient.phase(...args),
  resumeArkadeSwaps: (o: unknown) => mockClient.resume(o),
}));
const mockMarkets: any[] = [];
jest.mock('@arkade-os/swap/protocol', () => ({
  discoverMarkets: jest.fn(async (options: any) => [...mockMarkets, ...(options.localCards ?? []).flatMap(({ card }: any) => card.markets.map((m: any) => ({ ...m, solver: card.name, discovery_pubkey: card.discovery_pubkey, transports: card.transports })))]),
}));

import {
  claimArkadeLightningReceive, createArkadeLightningReceive, estimateLightningReceive, forgetUnsupportedProviders, resultOfSwap,
  createArkadeIntentsSwap, createAsyncStorageArkadeSwapStore, estimateLightningSend, makerCorridorRoot,
  isLightningReceiveMarket, isLightningSendMarket, registryNetwork, resultOfPhase,
  makerPartnerKey, withPartnerKey,
} from './arkadeIntents';
import type { Wallet } from '@arkade-os/sdk';
import { createArkadeAccount } from './arkadePay';
import { executePaymentOffer, previewTarget, quotePaymentOffers, registerKaleidoPayAccount, checkPaymentStatus, PaymentNotSentError } from './index';
import { ProviderRefusedError } from './arkadeSwapClient';

const SOLVER = '3f'.repeat(32);
const MAKER = '21'.repeat(32);
const lnMarket = (o: any = {}) => ({
  pair: 'BTC/lightning:BTC', base_asset: { id: 'btc' }, quote_asset: { id: 'btc' }, quote_corridor: 'lightning',
  fee_bps: 30, min_base_amount: '1000', max_base_amount: '50000', min_quote_amount: '1000', max_quote_amount: '25000', ...o,
});
const makerCard = { discovery_pubkey: MAKER, markets: [lnMarket({ fee_bps: 100, min_base_amount: '10000', max_base_amount: '685164', min_quote_amount: '10000', max_quote_amount: '951232' })] };
const fetchImpl = jest.fn(async (url: string) => ({ ok: true, json: async () => (url.endsWith('/v1/card') ? makerCard : {}) })) as any;

const send = jest.fn(async (_recipient: { address: string; amount: number }) => 'fundtx');
const wallet = { send, arkProvider: { serverUrl: 'https://mutinynet.arkade.sh' } } as unknown as Wallet;
const adapter = {
  arkInfo: { network: 'mutinynet', signerPubkey: '02' + '11'.repeat(32), fees: { txFeeRate: '0', intentFee: {} } },
  rawWallet: wallet,
  sendPayment: jest.fn(),
  getBtcBalance: jest.fn(async () => ({ confirmed: 100_000 })),
};
const invoiceTarget = () => ({ kind: 'bolt11' as const, raw: 'lntb100u1x', invoice: 'lntb100u1x', networks: ['mutinynet' as const], amountSat: 10_000 });

test('reads a market whose sides are named by asset id, as makers publish them now', () => {
  const caip = (base: string, quote: string) => lnMarket({ base_asset: { id: base }, quote_asset: { id: quote }, quote_corridor: undefined });
  expect(isLightningSendMarket(caip('arkade:mutinynet/slip44:1', 'bolt11:mutinynet/slip44:1'))).toBe(true);
  expect(isLightningReceiveMarket(caip('bolt11:bitcoin/slip44:0', 'arkade:bitcoin/slip44:0'))).toBe(true);
  expect(isLightningSendMarket(caip('arkade:mutinynet/slip44:1', 'bitcoin:mutinynet/slip44:1'))).toBe(false);
  expect(isLightningSendMarket(caip(`arkade:mutinynet/asset:${'f'.repeat(68)}`, 'bolt11:mutinynet/slip44:1'))).toBe(false);
});

beforeEach(() => {
  mockStorage.clear();
  mockMarkets.splice(0, mockMarkets.length,
    { ...lnMarket(), solver: 'ln-solver-mutinynet', discovery_pubkey: SOLVER, transports: { nostr: { relays: ['wss://nostr.arkade.sh'] } } },
    { ...lnMarket({ fee_bps: 1 }), solver: 'kaleidoswap', discovery_pubkey: MAKER, transports: { nostr: { relays: ['wss://relay.kaleidoswap.com'] } } },
    { ...lnMarket({ quote_corridor: 'onchain' }), solver: 'x', discovery_pubkey: 'cd'.repeat(32), transports: { nostr: { relays: ['wss://r'] } } },
  );
  mockVenue.instances.length = 0;
  mockVenue.reconcile.mockReset();
  forgetUnsupportedProviders();
  mockClient.binding.give = 10_100;
  mockClient.quote.mockReset().mockImplementation(async () => ({
    swapId: 'rfq:q1', quote: { id: 'q1' }, giveSats: mockClient.binding.give, takeSats: 10_000, expiresAt: Math.floor(Date.now() / 1000) + 60,
  }));
  mockClient.accept.mockReset().mockResolvedValue({ id: 'rfq:q1', outcome: 'funded', fundingTxid: 'fundtx' });
  mockClient.state.mockReset().mockResolvedValue({ outcome: 'funded', fundingTxid: 'fundtx' });
  mockClient.receive.mockReset();
  mockClient.phase.mockReset();
  send.mockClear();
});

function connect() {
  const account = createArkadeAccount(adapter as any, 'mutinynet', { makerUrl: 'https://maker.signet.kaleidoswap.com/v2/', fetchImpl });
  return { account, off: registerKaleidoPayAccount(account) };
}

test('estimates', () => {
  expect(estimateLightningSend(lnMarket() as any, 10_000)).toEqual({ feeSat: 31 });
  expect(estimateLightningSend(lnMarket({ fee_flat: '5' }) as any, 10_000)).toEqual({ feeSat: 36 });
  expect(estimateLightningSend(lnMarket() as any, 500)).toEqual({ unavailable: expect.stringContaining('minimum') });
  expect(estimateLightningSend(lnMarket() as any, 30_000)).toEqual({ unavailable: expect.stringContaining('maximum') });
  expect(estimateLightningSend(lnMarket({ quote_corridor: 'onchain' }) as any, 10_000)).toHaveProperty('unavailable');
  expect(makerCorridorRoot('https://maker.signet.kaleidoswap.com/v2/')).toBe('https://maker.signet.kaleidoswap.com');
  expect(makerCorridorRoot('https://maker.example.com')).toBe('https://maker.example.com');
  expect(makerCorridorRoot('https://maker.example.com/api')).toBeNull();
  expect(makerCorridorRoot('https://maker.example.com/v2?x=1')).toBeNull();
  expect(registryNetwork('mutinynet', 'signet')).toBe('mutinynet');
  expect(registryNetwork(undefined, 'mainnet')).toBe('bitcoin');
  expect(resultOfPhase('settled').status).toBe('completed');
  expect(resultOfPhase('refunded').status).toBe('failed');
  expect(resultOfPhase('needs_recovery').status).toBe('unknown');
  expect(resultOfPhase('funded').status).toBe('pending');
});

test('reviewing lists every provider with card estimates and never sends an RFQ', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r1');
    expect(preview.plan.status).toBe('ready');
    const offers = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
    expect(offers.map(o => o.provider)).toEqual(['KaleidoSwap', 'ln-solver-mutinynet']);
    expect(offers[0].id.endsWith(':kaleidoswap')).toBe(true); // the maker's registry entry is not offered twice
    const [maker, solver] = offers;
    expect(maker.quote).toMatchObject({ recipientSat: 10_000, feeSat: 102, totalSat: 10_102 });
    expect(solver.quote).toMatchObject({ feeSat: 31, totalSat: 10_031 });
    expect(solver.providerDetail).toContain('estimated');
    expect(mockClient.quote).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledWith('https://maker.signet.kaleidoswap.com/v1/card', expect.anything());
  } finally { off(); }
});

test('pays through the chosen provider only: one binding quote, then the swap client funds and follows the swap', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r2');
    const offers = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
    const maker = offers.find(o => o.id.endsWith(':kaleidoswap'))!;
    const result = await executePaymentOffer(preview, maker, 'pay-1');
    expect(result).toEqual({ status: 'pending', reference: 'rfq:q1' });
    expect(mockClient.quote).toHaveBeenCalledTimes(1);
    const [options, invoice, providerKey] = mockClient.quote.mock.calls[0];
    expect(invoice).toBe('lntb100u1x');
    expect(providerKey).toBe(MAKER);
    // The client is given the wallet, the registry's network name and the maker's own card.
    expect(options).toMatchObject({ wallet, network: 'mutinynet', makerCard });
    expect(mockClient.accept).toHaveBeenCalledWith(options, expect.objectContaining({ swapId: 'rfq:q1' }));
    expect(send).not.toHaveBeenCalled(); // funding is the swap client's, not a second send of ours

    expect(await checkPaymentStatus('arkade', 'pay-1')).toEqual({ status: 'pending', reference: 'rfq:q1' });
    expect(mockClient.state).toHaveBeenLastCalledWith(expect.objectContaining({ wallet }), 'rfq:q1');
    mockClient.state.mockResolvedValue({ outcome: 'paid', fundingTxid: 'fundtx' });
    expect(await checkPaymentStatus('arkade', 'pay-1')).toEqual({ status: 'completed', reference: 'fundtx' });
  } finally { off(); }
});

test('a swap made before the swap client is still followed through the venue', async () => {
  const { off } = connect();
  try {
    const { arkadeIntentsStore } = require('./arkadeIntents');
    await arkadeIntentsStore.put({ id: 'old-rfq', route: 'arkade:BTC->lightning:BTC', phase: 'funded' });
    mockStorage.set('kaleidopay-arkade-ln-arkade-old-pay', JSON.stringify({ rfqId: 'old-rfq', providerId: 'kaleidoswap', fundAmountSats: 10_100, fundingTxid: 'fundtx' }));
    mockVenue.reconcile.mockImplementation(async () => ({ pending: ['old-rfq'] }));
    expect(await checkPaymentStatus('arkade', 'old-pay')).toEqual({ status: 'pending', reference: 'old-rfq' });
    mockVenue.reconcile.mockImplementation(async (store: any) => {
      await store.put({ ...(await store.get('old-rfq')), phase: 'settled', resolvedTxid: 'claimtx' });
      return { settled: ['old-rfq'] };
    });
    expect(await checkPaymentStatus('arkade', 'old-pay')).toEqual({ status: 'completed', reference: 'claimtx' });
    expect(mockClient.state).not.toHaveBeenCalled();
  } finally { off(); }
});

test('a binding quote above the approved total is refused before anything is funded', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r3');
    const solver = (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    mockClient.binding.give = 10_200;
    await expect(executePaymentOffer(preview, solver, 'pay-2')).rejects.toBeInstanceOf(PaymentNotSentError);
    expect(mockClient.quote.mock.calls[0][2]).toBe(SOLVER);
    expect(mockClient.accept).not.toHaveBeenCalled();
  } finally { off(); }
});

test('a quote that delivers another amount is refused before anything is funded', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r3b');
    const solver = (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    mockClient.quote.mockResolvedValueOnce({ swapId: 'rfq:q1', quote: {}, giveSats: 10_020, takeSats: 9_999, expiresAt: Math.floor(Date.now() / 1000) + 60 });
    await expect(executePaymentOffer(preview, solver, 'pay-2b')).rejects.toThrow('quoted a different payment');
    expect(mockClient.accept).not.toHaveBeenCalled();
  } finally { off(); }
});

test('a fresh binding quote within the reviewed total can outlive the estimate', async () => {
  const { off } = connect();
  let now = 1_700_000_000_000;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'slow-rfq');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    const estimateExpiry = maker.quote!.expiresAt;
    mockClient.quote.mockImplementationOnce(async () => {
      now = (estimateExpiry + 1) * 1_000;
      return { swapId: 'rfq:q1', quote: {}, giveSats: 10_100, takeSats: 10_000, expiresAt: estimateExpiry + 61 };
    });
    await expect(executePaymentOffer(preview, maker, 'slow-rfq')).resolves.toMatchObject({ status: 'pending' });
    expect(Date.now()).toBeGreaterThan(estimateExpiry * 1_000);
    expect(mockClient.accept).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); off(); }
});

test('the binding quote can expire while Arkade checks the funding balance', async () => {
  const { off } = connect();
  let now = 1_700_000_000_000;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'expired-rfq');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    adapter.getBtcBalance.mockImplementationOnce(async () => { now += 60_000; return { confirmed: 100_000 }; });
    await expect(executePaymentOffer(preview, maker, 'expired-rfq')).rejects.toMatchObject({ recovery: 'retry-price' });
    expect(mockClient.quote).toHaveBeenCalledTimes(1);
    expect(mockClient.accept).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); off(); }
});

test.each([
  ['The provider refused: quote expired.', 'retry-price'],
  ['The provider refused: invoice expired.', 'replace-invoice'],
] as const)('a refusal reading "%s" identifies the recovery before funding', async (message, recovery) => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'expired-terms');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    mockClient.quote.mockRejectedValueOnce(new ProviderRefusedError('other', message));
    await expect(executePaymentOffer(preview, maker, 'expired-terms')).rejects.toMatchObject({ recovery });
    expect(mockClient.accept).not.toHaveBeenCalled();
  } finally { off(); }
});

test('a provider that does not speak the swap contract is refused once, then shown as unavailable', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'protocol');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    mockClient.quote.mockRejectedValueOnce(new ProviderRefusedError('protocol', 'This provider does not support this kind of swap yet.'));
    await expect(executePaymentOffer(preview, maker, 'protocol')).rejects.toMatchObject({
      recovery: 'retry-price', message: expect.stringContaining('KaleidoSwap does not support this kind of swap yet'),
    });
    expect(mockClient.accept).not.toHaveBeenCalled();
    const again = (await quotePaymentOffers(previewTarget(invoiceTarget(), undefined, 'protocol-2'))).filter(o => o.route.sourceId === 'arkade');
    expect(again.find(o => o.id.endsWith(':kaleidoswap'))).toMatchObject({ quote: undefined, unavailable: 'KaleidoSwap does not support this kind of swap yet.' });
    expect(again.find(o => o.id.endsWith(SOLVER))?.quote).toBeDefined();
  } finally { off(); }
});

test('a refusal of one invoice is not held against the provider', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'cltv');
    const solver = (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    mockClient.quote.mockRejectedValueOnce(new ProviderRefusedError('other', 'The provider refused: invoice cltv too large.'));
    await expect(executePaymentOffer(preview, solver, 'cltv')).rejects.toThrow('longer payment window');
    const again = (await quotePaymentOffers(previewTarget(invoiceTarget(), undefined, 'cltv-2'))).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    expect(again.unavailable).toBeUndefined();
    expect(again.quote).toBeDefined();
  } finally { off(); }
});

test('what is remembered about a provider is never stored, and an earlier stored list is dropped', async () => {
  const { off } = connect();
  try {
    mockStorage.set('kaleidopay-arkade-unsupported-providers', JSON.stringify({ [SOLVER]: Date.now() + 86_400_000 }));
    const offers = (await quotePaymentOffers(previewTarget(invoiceTarget(), undefined, 'stored'))).filter(o => o.route.sourceId === 'arkade');
    expect(offers.find(o => o.id.endsWith(SOLVER))?.quote).toBeDefined();
    await Promise.resolve();
    expect(mockStorage.has('kaleidopay-arkade-unsupported-providers')).toBe(false);
  } finally { off(); }
});

test('a provider that already holds a price for the invoice says to wait or ask for a fresh one', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'conflict');
    const solver = (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    mockClient.quote.mockRejectedValueOnce(new ProviderRefusedError('conflict', 'x'));
    await expect(executePaymentOffer(preview, solver, 'conflict')).rejects.toThrow(/already holds a price for this invoice/);
    expect(mockClient.accept).not.toHaveBeenCalled();
  } finally { off(); }
});

test('the swap client refusing to start is "not sent" and leaves no attempt behind; any other failure is unknown', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'accept');
    const offer = async () => (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    mockClient.accept.mockRejectedValueOnce(Object.assign(new Error('not enough'), { name: 'InsufficientFunds' }));
    await expect(executePaymentOffer(preview, await offer(), 'refused')).rejects.toThrow('Insufficient Arkade balance. Nothing was sent.');
    expect(await checkPaymentStatus('arkade', 'refused')).toEqual({ status: 'unknown' });

    mockClient.accept.mockRejectedValueOnce(new Error('socket closed'));
    expect(await executePaymentOffer(preview, await offer(), 'unsure')).toMatchObject({ status: 'unknown', reference: 'rfq:q1' });
    // The attempt stays linked to the swap, so its real state is read later and it is never paid twice.
    mockClient.state.mockResolvedValue({ outcome: 'funded', fundingTxid: 'fundtx' });
    expect(await executePaymentOffer(preview, await offer(), 'unsure')).toEqual({ status: 'unknown' });
    expect(await checkPaymentStatus('arkade', 'unsure')).toEqual({ status: 'pending', reference: 'rfq:q1' });
    expect(mockClient.accept).toHaveBeenCalledTimes(2); // once per attempt, never again for 'unsure'
  } finally { off(); }
});

test('swap states read as payment results', () => {
  expect(resultOfSwap(undefined, 'rfq:1')).toEqual({ status: 'unknown', reference: 'rfq:1' });
  expect(resultOfSwap({ outcome: 'accepted' }, 'rfq:1')).toEqual({ status: 'pending', reference: 'rfq:1' });
  expect(resultOfSwap({ outcome: 'paid', fundingTxid: 'tx' }, 'rfq:1')).toEqual({ status: 'completed', reference: 'tx' });
  expect(resultOfSwap({ outcome: 'refunded', fundingTxid: 'tx' }, 'rfq:1')).toMatchObject({ status: 'failed', resolution: 'refunded' });
  expect(resultOfSwap({ outcome: 'refunding', fundingTxid: 'tx' }, 'rfq:1')).toMatchObject({ status: 'unknown', detail: expect.stringContaining('returning to your Arkade wallet') });
  expect(resultOfSwap({ outcome: 'failed' }, 'rfq:1')).toMatchObject({ status: 'failed', detail: expect.stringContaining('Nothing was sent') });
  expect(resultOfSwap({ outcome: 'failed', fundingTxid: 'tx', refundLocktime: 1_800_000_000 }, 'rfq:1')).toMatchObject({ status: 'unknown', detail: expect.stringContaining('return to your Arkade wallet after') });
  expect(resultOfSwap({ outcome: 'needs_recovery', blockedReason: 'operator offline' }, 'rfq:1')).toMatchObject({ status: 'unknown', detail: expect.stringContaining('operator offline') });
});

test('an unknown Ark transaction fee makes every provider unavailable instead of free', async () => {
  const swap = createArkadeIntentsSwap({
    sourceId: 'arkade-t4', rail: 'ark', network: 'mutinynet', wallet: () => wallet, arkServerUrl: () => 'https://a', arkNetwork: () => 'mutinynet',
    fundingFee: () => null, balance: async () => 100_000, makerUrl: null, fetchImpl,
  });
  const preview = previewTarget(invoiceTarget(), undefined, 'r4');
  const route = { kind: 'swap' as const, sourceId: 'arkade-t4', from: 'ark:mutinynet', to: 'ln:mutinynet', providerId: 'arkade-intents' };
  const options = await swap.quoteOptions(preview, route);
  expect(options.length).toBeGreaterThan(0);
  expect(options.every(o => !o.quote && o.unavailable)).toBe(true);
});

test('the AsyncStorage store lists only pending records', async () => {
  const store = createAsyncStorageArkadeSwapStore('t-');
  await store.put({ id: 'a', phase: 'funded' } as any);
  await store.put({ id: 'b', phase: 'settled' } as any);
  expect((await store.listPending()).map(r => r.id)).toEqual(['a']);
  expect(await store.get('b')).toMatchObject({ phase: 'settled' });
});

describe('Lightning into Arkade', () => {
  const base = { network: 'mutinynet' as const, wallet, arkServerUrl: 'https://mutinynet.arkade.sh', arkNetwork: 'mutinynet', makerUrl: 'https://maker.signet.kaleidoswap.com', fetchImpl };

  test('estimates what the sender pays', () => {
    expect(estimateLightningReceive(lnMarket({ fee_bps: 100 }), 10_000)).toEqual({ payAmountSat: 10_102 });
    expect(estimateLightningReceive(lnMarket(), 100)).toEqual({ unavailable: "Below this provider's minimum of 1,000 sats." });
    expect(estimateLightningReceive({ ...lnMarket(), quote_asset: { id: 'usdt' } }, 10_000)).toEqual({ unavailable: 'This provider does not pay out on Arkade.' });
  });

  const received = { id: 'rfq:abc', invoice: 'lntbs1new', amountSats: 10_000, payAmountSats: 10_060, provider: 'ln-solver', expiresAt: 1_900 };

  test('the swap client gets the invoice, choosing among the solvers itself (the maker\'s card included)', async () => {
    mockClient.receive.mockResolvedValue(received);
    await expect(createArkadeLightningReceive(base, 10_000)).resolves.toEqual({
      rfqId: 'rfq:abc', invoice: 'lntbs1new', amountSats: 10_000, payAmountSats: 10_060, provider: 'ln-solver', expiresAt: 1_900,
    });
    expect(mockClient.receive).toHaveBeenCalledWith({ wallet, network: 'mutinynet', makerCard, fetchImpl }, 10_000, undefined);
    mockClient.receive.mockClear();
    await createArkadeLightningReceive({ ...base, network: 'mainnet' as const, arkNetwork: 'bitcoin', makerUrl: null }, 10_000);
    expect(mockClient.receive.mock.calls[0][0]).toEqual({ wallet, network: 'bitcoin', fetchImpl });
  });

  test('a chosen provider is the only one asked, and its refusal is never swapped for another provider', async () => {
    mockClient.receive.mockResolvedValue(received);
    await expect(createArkadeLightningReceive({ ...base, providerId: 'kaleidoswap' }, 10_000)).resolves.toMatchObject({ provider: 'KaleidoSwap', invoice: 'lntbs1new' });
    expect(mockClient.receive).toHaveBeenLastCalledWith(expect.anything(), 10_000, MAKER);

    mockClient.receive.mockReset().mockRejectedValue(new ProviderRefusedError('protocol', 'This provider does not support this kind of swap yet.'));
    await expect(createArkadeLightningReceive({ ...base, providerId: 'kaleidoswap' }, 10_000))
      .rejects.toThrow('KaleidoSwap: This provider does not support this kind of swap yet.');
    expect(mockClient.receive).toHaveBeenCalledTimes(1);
  });

  test('a chosen provider outside its published limits is not asked at all', async () => {
    await expect(createArkadeLightningReceive({ ...base, providerId: 'kaleidoswap' }, 5_000)).rejects.toThrow("KaleidoSwap: Below this provider's minimum of 10,000 sats.");
    expect(mockClient.receive).not.toHaveBeenCalled();
  });

  test('refuses without an amount and passes on why nobody could quote', async () => {
    await expect(createArkadeLightningReceive(base, 0)).rejects.toThrow('needs one');
    mockClient.receive.mockRejectedValue(new Error('unsupported route: no market serves lightning:btc -> arkade:btc'));
    await expect(createArkadeLightningReceive(base, 10_000)).rejects.toThrow('no market serves');
  });

  test('a receive made by the swap client is followed there', async () => {
    mockClient.phase.mockResolvedValue('settled');
    await expect(claimArkadeLightningReceive(wallet, base.arkServerUrl, 'rfq:abc')).resolves.toBe('settled');
    expect(mockClient.phase).toHaveBeenCalledWith(wallet, 'rfq:abc');
  });

  test('claims a receive without waiting', async () => {
    mockVenue.claim.mockReset();
    const { arkadeIntentsStore } = require('./arkadeIntents');
    await arkadeIntentsStore.put({ id: 'rfq-recv-1', phase: 'funded', route: 'lightning:BTC->arkade:BTC' });
    await expect(claimArkadeLightningReceive(wallet, base.arkServerUrl, 'rfq-recv-1')).resolves.toBe('settled');
    expect(mockVenue.claim).toHaveBeenCalledWith('rfq-recv-1', { waitSeconds: 0 });
  });
});

test('mainnet discovery includes the official Lightning solver missing from the public registry', async () => {
  const { discoverMarkets } = require('@arkade-os/swap/protocol');
  const card = require('./arkadeLightningSolver.json');
  discoverMarkets.mockClear();
  mockMarkets.length = 0; // current public mainnet registry
  const swap = createArkadeIntentsSwap({
    sourceId: 'arkade-mainnet', rail: 'ark', network: 'mainnet', wallet: () => wallet,
    arkServerUrl: () => 'https://arkade.computer', arkNetwork: () => 'bitcoin',
    fundingFee: () => 0, balance: async () => 100_000, fetchImpl,
  });
  const preview = previewTarget({ ...invoiceTarget(), networks: ['mainnet'] }, undefined, 'mainnet-discovery');
  const options = await swap.quoteOptions(preview, { kind: 'swap', sourceId: 'arkade-mainnet', from: 'ark:mainnet', to: 'ln:mainnet', providerId: 'arkade-intents' });
  expect(options).toEqual([expect.objectContaining({ name: 'Arkade Lightning · Beta', quote: expect.objectContaining({ recipientSat: 10_000, totalSat: 10_031 }) })]);
  expect(discoverMarkets).toHaveBeenLastCalledWith(expect.objectContaining({ localCards: [expect.objectContaining({ card, network: 'bitcoin' })] }));
  expect(estimateLightningSend(card.markets[0], 10_000)).toEqual({ feeSat: 31 });
  expect(estimateLightningSend(card.markets[0], 499)).toHaveProperty('unavailable');
  expect(estimateLightningSend(card.markets[0], 50_001)).toHaveProperty('unavailable');
});


describe('restart, offline and expiry guards', () => {
  function fixture() {
    const balance = jest.fn(async () => 100_000);
    const swap = createArkadeIntentsSwap({ sourceId: 'qa', rail: 'ark', network: 'mutinynet', wallet: () => wallet,
      arkServerUrl: () => 'https://mutinynet.arkade.sh', arkNetwork: () => 'mutinynet', fundingFee: () => 0,
      balance, makerUrl: 'https://maker.signet.kaleidoswap.com', fetchImpl });
    const preview = previewTarget(invoiceTarget(), undefined, 'qa');
    const route = { kind: 'swap' as const, sourceId: 'qa', from: 'ark', to: 'ln:mutinynet', providerId: 'arkade-intents' };
    return { swap, preview, route, balance };
  }
  test('explains the live maker CLTV refusal without funding', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    mockClient.quote.mockRejectedValueOnce(Error('unsupported_payload (invoice_cltv_too_large at profile.invoice: 80 blocks, limit 48)'));
    await expect(swap.execute(preview, route, q, 'cltv')).rejects.toThrow('longer payment window');
    expect(mockClient.accept).not.toHaveBeenCalled();
  });
  test.each([[10_051, false], [10_050, true]])('a confirmed price that expired is asked again and never paid above it (%i sats)', async (again, pays) => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    expect(q.totalSat).toBeGreaterThan(10_051);
    mockClient.quote.mockResolvedValueOnce({ swapId: 'rfq:q0', quote: { id: 'q0' }, giveSats: 10_050, takeSats: 10_000, expiresAt: Math.floor(Date.now() / 1000) });
    await expect(swap.confirm(preview, route, q)).resolves.toBe(10_050);
    mockClient.binding.give = again;
    const paid = swap.execute(preview, route, q, `again-${again}`);
    if (pays) await expect(paid).resolves.toMatchObject({ status: 'pending' });
    else await expect(paid).rejects.toThrow(/went up to 10,051.*Nothing was sent/);
    expect(mockClient.quote).toHaveBeenCalledTimes(2);
    expect(mockClient.accept).toHaveBeenCalledTimes(pays ? 1 : 0);
  });
  test('concurrent double tap creates and funds exactly one RFQ', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const results = await Promise.all([swap.execute(preview, route, q, 'double'), swap.execute(preview, route, q, 'double')]);
    expect(results[0]).toEqual(results[1]);
    expect(mockClient.quote).toHaveBeenCalledTimes(1);
    expect(mockClient.accept).toHaveBeenCalledTimes(1);
  });
  test('one approval cannot fund two different attempt IDs', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const results = await Promise.allSettled([swap.execute(preview, route, q, 'one'), swap.execute(preview, route, q, 'two')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(mockClient.accept).toHaveBeenCalledTimes(1);
  });
  test('expiry during the balance lookup blocks funding', async () => {
    const { swap, preview, route, balance } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    balance.mockImplementationOnce(async () => { clock.mockReturnValue(now + 70_000); return 100_000; });
    try { await expect(swap.execute(preview, route, q, 'late')).rejects.toThrow('expired'); }
    finally { clock.mockRestore(); }
    expect(mockClient.accept).not.toHaveBeenCalled();
  });
  test('restart after uncertain funding recovers the same swap without funding again', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    mockClient.accept.mockRejectedValueOnce(new Error('offline after broadcast'));
    expect(await swap.execute(preview, route, q, 'lost')).toMatchObject({ status: 'unknown', reference: 'rfq:q1' });
    const restarted = fixture().swap;
    mockClient.state.mockResolvedValue({ outcome: 'funded', fundingTxid: 'fundtx' });
    expect(await restarted.execute(preview, route, q, 'lost')).toEqual({ status: 'pending', reference: 'rfq:q1' });
    mockClient.state.mockResolvedValue({ outcome: 'paid', fundingTxid: 'fundtx' });
    expect(await restarted.status('lost')).toEqual({ status: 'completed', reference: 'fundtx' });
    expect(mockClient.accept).toHaveBeenCalledTimes(1);
  });
  test('restored receive uses actual invoice expiry, not the shorter quote deadline', async () => {
    const store = createAsyncStorageArkadeSwapStore('real-expiry:');
    const quoteDeadline = Math.floor(Date.now()/1000)-1000;
    await store.put({ id: 'still-payable', phase: 'prepared', invoice: 'lntbs1hold', invoiceExpiresAt: quoteDeadline } as any);
    mockVenue.reconcile.mockImplementationOnce(async (scoped: any) => {
      const r = await scoped.get('still-payable');
      expect(r.invoiceExpiresAt).toBeGreaterThan(Math.floor(Date.now()/1000)+3500);
      expect(r.phase).toBe('prepared');
    });
    await claimArkadeLightningReceive({} as Wallet, 'https://a', 'still-payable', store);
    expect((await store.get('still-payable'))?.phase).toBe('prepared');
  });
  test('expired receive is cancelled only by reconciliation; terminal poll never claims', async () => {
    const store = createAsyncStorageArkadeSwapStore('expiry:');
    await store.put({ id: 'expired', phase: 'prepared' } as any);
    mockVenue.claim.mockClear();
    mockVenue.reconcile.mockImplementationOnce(async (scoped: any) => {
      await scoped.put({ id: 'expired', phase: 'cancelled' });
    });
    expect(await claimArkadeLightningReceive({} as Wallet, 'https://a', 'expired', store)).toBe('cancelled');
    expect(mockVenue.claim).not.toHaveBeenCalled();
  });
  test('offline recovery preserves pending state and cannot inspect a different receipt', async () => {
    const store = createAsyncStorageArkadeSwapStore('offline:');
    await store.put({ id: 'mine', phase: 'prepared' } as any);
    await store.put({ id: 'other', phase: 'funded' } as any);
    mockVenue.reconcile.mockImplementationOnce(async (scoped: any) => {
      expect((await scoped.listPending()).map((r: any) => r.id)).toEqual(['mine']);
      expect(await scoped.get('other')).toBeUndefined();
      throw Error('offline');
    });
    await expect(claimArkadeLightningReceive({} as Wallet, 'https://a', 'mine', store)).rejects.toThrow('offline');
    expect((await store.get('mine'))?.phase).toBe('prepared');
  });
  test('claim cache isolates different stores and servers on the same wallet', async () => {
    const w = {} as Wallet;
    const a = createAsyncStorageArkadeSwapStore('a:'); const b = createAsyncStorageArkadeSwapStore('b:');
    for (const store of [a,b]) await store.put({ id: 'same', phase: 'funded' } as any);
    await claimArkadeLightningReceive(w, 'https://a', 'same', a);
    await claimArkadeLightningReceive(w, 'https://a', 'same', b);
    await claimArkadeLightningReceive(w, 'https://b', 'same', b);
    expect(mockVenue.instances).toHaveLength(3);
  });
});

test('a failed refund action does not assert that funds were returned', () => {
  expect(resultOfPhase('failed', 'rfq')).toMatchObject({ status: 'unknown', detail: expect.stringContaining('Funds need recovery') });
  expect(resultOfPhase('failed', 'rfq')).not.toHaveProperty('resolution');
  expect(resultOfPhase('refunded', 'refundtx')).toMatchObject({ status: 'failed', resolution: 'refunded', reference: 'refundtx' });
  expect(resultOfPhase('cancelled')).toMatchObject({ status: 'failed', detail: expect.stringContaining('without funding') });
});

describe('partner key on the KaleidoSwap maker', () => {
  const root = 'https://maker.signet.kaleidoswap.com';

  it('uses the build key only on the default signet maker', () => {
    expect(makerPartnerKey(root, ' kld_test_x ')).toBe('kld_test_x');
    expect(makerPartnerKey('https://maker.example', 'kld_test_x')).toBeUndefined();
    expect(makerPartnerKey(null, 'kld_test_x')).toBeUndefined();
    expect(makerPartnerKey(root, '')).toBeUndefined();
    expect(makerPartnerKey(root, undefined)).toBeUndefined();
  });

  it('adds the key to requests for the maker and nothing else', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const inner = (async (input: any, init?: any) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get('Authorization') });
      return new Response('{}');
    }) as typeof fetch;
    const f = withPartnerKey(inner, root, 'kld_test_x');
    await f(`${root}/v1/swap`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    await f('https://relay.example/v1/swap');
    await f('https://maker.signet.kaleidoswap.com.evil/v1/swap');
    expect(seen).toEqual([
      { url: `${root}/v1/swap`, auth: 'Bearer kld_test_x' },
      { url: 'https://relay.example/v1/swap', auth: null },
      { url: 'https://maker.signet.kaleidoswap.com.evil/v1/swap', auth: null },
    ]);
  });
});
