const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => mockStorage.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mockStorage.set(k, v); }),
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

// Venue fake: records go to the store it was given, like the real one.
const mockVenue = {
  instances: [] as any[],
  binding: { from: 10_100 },
  prepare: jest.fn(),
  reconcile: jest.fn(),
  receive: jest.fn(),
  claim: jest.fn(),
};
jest.mock('kaleidoswap/arkade', () => ({
  ArkadeIntentsVenue: class {
    opts: any;
    constructor(opts: any) { this.opts = opts; mockVenue.instances.push(this); }
    async prepareLightningSend(params: any) {
      mockVenue.prepare(params, this.opts.transport);
      const id = `rfq-${mockVenue.instances.length}`;
      const record = { id, route: 'arkade:BTC->lightning:BTC', phase: 'prepared', quote: { valid_until: Math.floor(Date.now() / 1000) + 60 } };
      await this.opts.store.put(record);
      return { record, address: 'tark1lockup', fundAmountSats: mockVenue.binding.from,
        summary: { fromAmountSats: mockVenue.binding.from, toAmountSats: params.invoice.amountSats, feeSats: mockVenue.binding.from - params.invoice.amountSats, validUntil: Math.floor(Date.now() / 1000) + 60 } };
    }
    async notifyFunded(id: string, txid: string) {
      const r = await this.opts.store.get(id);
      await this.opts.store.put({ ...r, phase: 'funded', fundingTxid: txid });
      return r;
    }
    async reconcile() { return mockVenue.reconcile(this.opts.store); }
    async prepareLightningReceive(params: any) {
      const fee = mockVenue.receive(params, this.opts.transport);
      const id = `rfq-recv-${mockVenue.instances.length}`;
      const record = { id, route: 'lightning:BTC->arkade:BTC', phase: 'prepared', invoice: 'lntbs1hold', invoiceExpiresAt: Math.floor(Date.now()/1000)+120 };
      await this.opts.store.put(record);
      return { record, invoice: 'lntbs1hold', payAmountSats: params.amountSats + fee, invoiceExpiresAt: 2_000_000_000,
        summary: { fromAmountSats: params.amountSats + fee, toAmountSats: params.amountSats } };
    }
    async claimReceive(id: string, options: any) { mockVenue.claim(id, options); return { id, phase: 'settled' }; }
  },
}));
const mockHttpTransport = jest.fn((root: string) => ({ kind: 'http', root, close: jest.fn(async () => {}) }));
const mockMarkets: any[] = [];
// Present in @arkade-os/swap < 0.1.24 only; the tests below turn it off to reach the swap client.
let mockVenueRequests = true;
const mockSwapClientReceive = jest.fn();
const mockSwapClientPhase = jest.fn();
jest.mock('./arkadeSwapClient', () => ({
  isSwapClientId: (id: string) => id.startsWith('rfq:'),
  receiveLightningIntoArkade: (...args: unknown[]) => mockSwapClientReceive(...args),
  lightningReceivePhase: (...args: unknown[]) => mockSwapClientPhase(...args),
  resumeArkadeSwaps: jest.fn(async () => {}),
}));
jest.mock('@arkade-os/swap/protocol', () => ({
  get requestLightningReceive() { return mockVenueRequests ? jest.fn() : undefined; },
  get requestLightningSend() { return mockVenueRequests ? jest.fn() : undefined; },
  httpTransport: (root: string) => mockHttpTransport(root),
  discoverMarkets: jest.fn(async (options: any) => [...mockMarkets, ...(options.localCards ?? []).flatMap(({ card }: any) => card.markets.map((m: any) => ({ ...m, solver: card.name, discovery_pubkey: card.discovery_pubkey, transports: card.transports })))]),
}));
const mockNostrTransport = jest.fn((o: any) => ({ kind: 'nostr', ...o, close: jest.fn(async () => {}) }));
jest.mock('@arkade-os/swap/nostr', () => ({ nostrRfqTransport: (o: any) => mockNostrTransport(o) }));

import {
  claimArkadeLightningReceive, createArkadeLightningReceive, estimateLightningReceive,
  createArkadeIntentsSwap, createAsyncStorageArkadeSwapStore, estimateLightningSend, makerCorridorRoot,
  registryNetwork, resultOfPhase,
  makerPartnerKey, withPartnerKey,
} from './arkadeIntents';
import type { Wallet } from '@arkade-os/sdk';
import { createArkadeAccount } from './arkadePay';
import { executePaymentOffer, previewTarget, quotePaymentOffers, registerKaleidoPayAccount, checkPaymentStatus, PaymentNotSentError } from './index';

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

beforeEach(() => {
  mockStorage.clear();
  mockMarkets.splice(0, mockMarkets.length,
    { ...lnMarket(), solver: 'ln-solver-mutinynet', discovery_pubkey: SOLVER, transports: { nostr: { relays: ['wss://nostr.arkade.sh'] } } },
    { ...lnMarket({ fee_bps: 1 }), solver: 'kaleidoswap', discovery_pubkey: MAKER, transports: { nostr: { relays: ['wss://relay.kaleidoswap.com'] } } },
    { ...lnMarket({ quote_corridor: 'onchain' }), solver: 'x', discovery_pubkey: 'cd'.repeat(32), transports: { nostr: { relays: ['wss://r'] } } },
  );
  mockVenue.instances.length = 0;
  mockVenue.binding.from = 10_100;
  mockVenue.prepare.mockReset();
  mockVenue.reconcile.mockReset();
  send.mockClear();
  mockHttpTransport.mockClear();
  mockNostrTransport.mockClear();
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

test('without the venue\'s request functions, Arkade is shown as unable to pay Lightning before the review', async () => {
  const { off } = connect();
  mockVenueRequests = false;
  try {
    const offers = (await quotePaymentOffers(previewTarget(invoiceTarget(), undefined, 'r0'))).filter(o => o.route.sourceId === 'arkade');
    expect(offers).toHaveLength(1);
    expect(offers[0].quote).toBeUndefined();
    expect(offers[0].unavailable).toMatch(/not available in this version of the app/);
    expect(mockVenue.prepare).not.toHaveBeenCalled();
  } finally { mockVenueRequests = true; off(); }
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
    expect(mockVenue.prepare).not.toHaveBeenCalled();
    expect(mockHttpTransport).not.toHaveBeenCalled();
    expect(mockNostrTransport).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledWith('https://maker.signet.kaleidoswap.com/v1/card', expect.anything());
  } finally { off(); }
});

test('pays through the chosen provider only, funds the lockup and follows the swap', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r2');
    const offers = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
    const maker = offers.find(o => o.id.endsWith(':kaleidoswap'))!;
    const result = await executePaymentOffer(preview, maker, 'pay-1');
    expect(result).toEqual({ status: 'pending', reference: 'rfq-1' });
    expect(mockVenue.prepare).toHaveBeenCalledTimes(1);
    expect(mockVenue.prepare.mock.calls[0][0]).toEqual({ invoice: expect.objectContaining({ paymentHash: HASH, amountSats: 10_000 }) });
    expect(mockHttpTransport).toHaveBeenCalledWith('https://maker.signet.kaleidoswap.com');
    expect(mockNostrTransport).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith({ address: 'tark1lockup', amount: 10_100 });

    mockVenue.reconcile.mockImplementation(async () => ({ pending: ['rfq-1'] }));
    expect(await checkPaymentStatus('arkade', 'pay-1')).toEqual({ status: 'pending', reference: 'rfq-1' });
    mockVenue.reconcile.mockImplementation(async (store: any) => {
      await store.put({ ...(await store.get('rfq-1')), phase: 'settled', resolvedTxid: 'claimtx' });
      return { settled: ['rfq-1'] };
    });
    expect(await checkPaymentStatus('arkade', 'pay-1')).toEqual({ status: 'completed', reference: 'claimtx' });
  } finally { off(); }
});

test('a binding quote above the approved total is refused before anything is funded', async () => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'r3');
    const solver = (await quotePaymentOffers(preview)).find(o => o.route.sourceId === 'arkade' && o.id.endsWith(SOLVER))!;
    mockVenue.binding.from = 10_200;
    await expect(executePaymentOffer(preview, solver, 'pay-2')).rejects.toBeInstanceOf(PaymentNotSentError);
    expect(mockNostrTransport).toHaveBeenCalledWith({ relays: ['wss://nostr.arkade.sh'], solverPubkey: SOLVER });
    expect(send).not.toHaveBeenCalled();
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
    mockVenue.prepare.mockImplementationOnce(() => { now = (estimateExpiry + 1) * 1_000; });
    await expect(executePaymentOffer(preview, maker, 'slow-rfq')).resolves.toMatchObject({ status: 'pending' });
    expect(Date.now()).toBeGreaterThan(estimateExpiry * 1_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ address: 'tark1lockup', amount: 10_100 });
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
    expect(mockVenue.prepare).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); off(); }
});

test.each([
  ['quote_expired', 'retry-price'],
  ['invoice_expired', 'replace-invoice'],
] as const)('a provider %s refusal identifies the recovery before funding', async (reason, recovery) => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'expired-terms');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    mockVenue.prepare.mockImplementationOnce(() => { throw new Error(reason); });
    await expect(executePaymentOffer(preview, maker, 'expired-terms')).rejects.toMatchObject({ recovery });
    expect(send).not.toHaveBeenCalled();
  } finally { off(); }
});

test.each([
  ['quote_expired', 'invoice expired', 'retry-price'],
  ['invoice_expired', 'quote expired', 'replace-invoice'],
] as const)('a structural SDK error reason %s takes priority over its message', async (reason, message, recovery) => {
  const { off } = connect();
  try {
    const preview = previewTarget(invoiceTarget(), undefined, 'sdk-expiry');
    const maker = (await quotePaymentOffers(preview)).find(o => o.id.endsWith(':kaleidoswap'))!;
    mockVenue.prepare.mockImplementationOnce(() => { throw Object.assign(new Error(message), { reason }); });
    await expect(executePaymentOffer(preview, maker, 'sdk-expiry')).rejects.toMatchObject({ recovery });
    expect(send).not.toHaveBeenCalled();
  } finally { off(); }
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

  describe('when the swap package no longer has the venue\'s request functions', () => {
    beforeEach(() => { mockVenueRequests = false; mockSwapClientReceive.mockReset(); mockSwapClientPhase.mockReset(); });
    afterEach(() => { mockVenueRequests = true; });

    test('Arkade\'s swap client gets the invoice, and no provider is asked through the venue', async () => {
      mockVenue.receive.mockReset();
      mockSwapClientReceive.mockResolvedValue({ id: 'rfq:abc', invoice: 'lntbs1new', amountSats: 10_000, payAmountSats: 10_060, provider: 'ln-solver', expiresAt: 1_900 });
      await expect(createArkadeLightningReceive(base, 10_000)).resolves.toEqual({
        rfqId: 'rfq:abc', invoice: 'lntbs1new', amountSats: 10_000, payAmountSats: 10_060, provider: 'ln-solver', expiresAt: 1_900,
      });
      expect(mockSwapClientReceive).toHaveBeenCalledWith({ wallet, mainnet: false, fetchImpl }, 10_000);
      expect(mockVenue.receive).not.toHaveBeenCalled();
      mockSwapClientReceive.mockClear();
      await createArkadeLightningReceive({ ...base, network: 'mainnet' as const, arkNetwork: 'bitcoin' }, 10_000);
      expect(mockSwapClientReceive.mock.calls[0][0].mainnet).toBe(true);
    });

    test('a chosen provider is refused in plain words instead of being swapped for another', async () => {
      await expect(createArkadeLightningReceive({ ...base, providerId: 'kaleidoswap' }, 10_000)).rejects.toThrow(/cannot be asked on its own/);
      expect(mockSwapClientReceive).not.toHaveBeenCalled();
    });

    test('a receive made by the swap client is followed there', async () => {
      mockSwapClientPhase.mockResolvedValue('settled');
      await expect(claimArkadeLightningReceive(wallet, base.arkServerUrl, 'rfq:abc')).resolves.toBe('settled');
      expect(mockSwapClientPhase).toHaveBeenCalledWith(wallet, 'rfq:abc');
    });
  });

  test('estimates what the sender pays', () => {
    expect(estimateLightningReceive(lnMarket({ fee_bps: 100 }), 10_000)).toEqual({ payAmountSat: 10_102 });
    expect(estimateLightningReceive(lnMarket(), 100)).toEqual({ unavailable: "Below this provider's minimum of 1,000 sats." });
    expect(estimateLightningReceive({ ...lnMarket(), quote_asset: { id: 'usdt' } }, 10_000)).toEqual({ unavailable: 'This provider does not pay out on Arkade.' });
  });

  test('gets the invoice from KaleidoSwap first, capped near its published fee', async () => {
    mockVenue.receive.mockReset().mockReturnValue(101);
    const receive = await createArkadeLightningReceive(base, 10_000);
    expect(receive).toMatchObject({ invoice: 'lntbs1hold', amountSats: 10_000, payAmountSats: 10_101, provider: 'KaleidoSwap' });
    expect(mockVenue.receive).toHaveBeenCalledTimes(1);
    const [params, transport] = mockVenue.receive.mock.calls[0];
    expect(transport.kind).toBe('http');
    expect(params.maxPayAmountSats).toBe(10_102 + 50 + 10);
  });

  test('never switches provider when a maker route is explicitly selected', async () => {
    mockMarkets.splice(0, mockMarkets.length, { ...lnMarket(), solver: 'Solver A', discovery_pubkey: SOLVER, transports: { nostr: { relays: ['wss://relay.example'] } } });
    mockVenue.receive.mockReset().mockImplementationOnce(() => { throw new Error('no liquidity'); }).mockReturnValue(31);
    try {
      await expect(createArkadeLightningReceive({ ...base, providerId: 'kaleidoswap' }, 10_000)).rejects.toThrow('no liquidity');
      expect(mockVenue.receive).toHaveBeenCalledTimes(1);
      expect(mockVenue.receive.mock.calls[0][1].kind).toBe('http');
    } finally { mockMarkets.splice(0, mockMarkets.length); }
  });

  test('falls back to a registry solver when KaleidoSwap cannot quote', async () => {
    mockMarkets.splice(0, mockMarkets.length, { ...lnMarket(), solver: 'Solver A', discovery_pubkey: SOLVER, transports: { nostr: { relays: ['wss://relay.example'] } } });
    mockVenue.receive.mockReset().mockImplementationOnce(() => { throw new Error('no liquidity'); }).mockReturnValue(31);
    const receive = await createArkadeLightningReceive(base, 10_000);
    expect(receive.provider).toBe('Solver A');
    expect(mockVenue.receive.mock.calls[1][1].kind).toBe('nostr');
    mockMarkets.splice(0, mockMarkets.length);
  });

  test('refuses without an amount and explains when nobody can quote', async () => {
    await expect(createArkadeLightningReceive(base, 0)).rejects.toThrow('needs one');
    mockVenue.receive.mockReset().mockImplementation(() => { throw new Error('no liquidity'); });
    await expect(createArkadeLightningReceive(base, 10_000)).rejects.toThrow('KaleidoSwap: no liquidity');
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
    mockVenue.prepare.mockImplementationOnce(() => { throw Error('unsupported_payload (invoice_cltv_too_large at profile.invoice: 80 blocks, limit 48)'); });
    await expect(swap.execute(preview, route, q, 'cltv')).rejects.toThrow('longer payment window');
    expect(send).not.toHaveBeenCalled();
  });
  test('concurrent double tap creates and funds exactly one RFQ', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const results = await Promise.all([swap.execute(preview, route, q, 'double'), swap.execute(preview, route, q, 'double')]);
    expect(results[0]).toEqual(results[1]);
    expect(mockVenue.prepare).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
  test('one approval cannot fund two different attempt IDs', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const results = await Promise.allSettled([swap.execute(preview, route, q, 'one'), swap.execute(preview, route, q, 'two')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
  test('expiry during the balance lookup blocks funding', async () => {
    const { swap, preview, route, balance } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    balance.mockImplementationOnce(async () => { clock.mockReturnValue(now + 70_000); return 100_000; });
    try { await expect(swap.execute(preview, route, q, 'late')).rejects.toThrow('expired'); }
    finally { clock.mockRestore(); }
    expect(send).not.toHaveBeenCalled();
  });
  test('restart after uncertain funding recovers the same receipt without resending', async () => {
    const { swap, preview, route } = fixture();
    const q = (await swap.quoteOptions(preview, route))[0].quote!;
    send.mockRejectedValueOnce(new Error('offline after broadcast'));
    await expect(swap.execute(preview, route, q, 'lost')).rejects.toThrow('offline');
    const restarted = fixture().swap;
    expect(await restarted.execute(preview, route, q, 'lost')).toMatchObject({ status: 'unknown' });
    mockVenue.reconcile.mockImplementation(async (store: any) => {
      const records = await store.listPending();
      await store.put({ ...records[0], phase: 'settled', resolvedTxid: 'recovered' });
    });
    expect(await restarted.status('lost')).toEqual({ status: 'completed', reference: 'recovered' });
    expect(send).toHaveBeenCalledTimes(1);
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
