jest.mock('../protocols/arkadeStorage', () => ({ arkadeSqlExecutorOf: jest.fn(() => undefined) }));
import {
  acceptLightningSend, arkadeSwapClient, arkadeSwapState, arkadeSwapSummaries, isSwapClientId, lightningReceivePhase, ProviderRefusedError, quoteLightningSend,
  receiveFeeCeilingSats, receiveLightningIntoArkade, receivePhaseOf, resumeArkadeSwaps, sentNothing,
} from './arkadeSwapClient';
import card from './arkadeLightningSolver.json';

const repository = {} as any;
const MAKER = '21'.repeat(32);
const SOLVER = '3f'.repeat(32);
const swapOf = (over: Record<string, unknown> = {}) => ({
  id: 'rfq:abc', outcome: 'accepted', expiresAt: 2_000,
  artifact: { kind: 'invoice', bolt11: 'lnbc1invoice' },
  give: { amount: 5_026n }, take: { amount: 5_000n },
  route: { give: { instrument: { expiresAt: 1_900 } } },
  market: { solver: 'ln-solver', discoveryPubkey: 'ff'.repeat(32) },
  ...over,
});
const refusal = (reason: string, errorCode?: string) => Object.assign(new Error(`solver refused: ${reason}`), { name: 'SwapRefusal', reason, errorCode });
function setup(swap: any = swapOf(), listed: any[] = []) {
  const client = {
    ready: Promise.resolve(), start: jest.fn(async () => {}), swaps: jest.fn(async () => listed),
    receive: jest.fn(async (_options: { via: string; amount: bigint }) => swap),
    candidates: jest.fn(async (_input: unknown) => [
      { solverId: 'solver-id', card: { discovery_pubkey: SOLVER } },
      { solverId: 'maker-id', card: { discovery_pubkey: MAKER.toUpperCase() } },
    ]),
    quote: jest.fn(async (_input: unknown, _options: { solverId: string }): Promise<any> => ({
      id: 'abc', give: { amount: 12_087n }, take: { amount: 12_000n }, expiresAt: 2_000, refundLocktime: 9_000,
    })),
    accept: jest.fn(async (_quote: unknown): Promise<any> => ({ id: 'rfq:abc', outcome: 'funded', fundingTxid: 'fundtx', refundLocktime: 9_000 })),
  };
  const module = { createSwapClient: jest.fn((_config: Record<string, any>) => client as any) };
  const wallet = {} as any;
  return { client, module, wallet, opts: { wallet, network: 'mutinynet', swap: module, repository } };
}

describe('the client', () => {
  test('one per wallet, given the repository; no discovery override without cards', () => {
    const a = setup();
    expect(arkadeSwapClient(a.opts)).toBe(arkadeSwapClient(a.opts));
    expect(a.module.createSwapClient).toHaveBeenCalledTimes(1);
    expect(a.module.createSwapClient.mock.calls[0][0]).toEqual({ wallet: a.wallet, repository });
  });

  test('mainnet adds the official Lightning solver card; the maker\'s own card is added on its network', () => {
    const b = setup();
    arkadeSwapClient({ ...b.opts, network: 'bitcoin' });
    expect(b.module.createSwapClient.mock.calls[0][0].discovery.localCards).toEqual([{ card, network: 'bitcoin', label: 'Arkade official Lightning preview' }]);
    const c = setup();
    const makerCard = { discovery_pubkey: MAKER };
    arkadeSwapClient({ ...c.opts, makerCard });
    expect(c.module.createSwapClient.mock.calls[0][0].discovery.localCards).toEqual([{ card: makerCard, network: 'mutinynet', label: 'KaleidoSwap' }]);
  });

  test('without a database there is no client: a swap must never rest on memory alone', () => {
    const { module, wallet } = setup();
    expect(() => arkadeSwapClient({ wallet, network: 'mutinynet', swap: module })).toThrow(/needs the wallet database/);
    expect(module.createSwapClient).not.toHaveBeenCalled();
  });
});

describe('Lightning into Arkade', () => {
  test('a receive returns the invoice, what the payer pays, the provider and the earlier of the two deadlines', async () => {
    const { opts, client } = setup();
    await expect(receiveLightningIntoArkade(opts, 5_000)).resolves.toEqual({
      id: 'rfq:abc', invoice: 'lnbc1invoice', amountSats: 5_000, payAmountSats: 5_026, provider: 'ln-solver', expiresAt: 1_900,
    });
    expect(client.receive).toHaveBeenCalledWith({ via: 'lightning', amount: 5_000n });
    expect(client.quote).not.toHaveBeenCalled();
  });

  test('the official mainnet solver is named as the beta it is', async () => {
    const { opts } = setup(swapOf({ market: { solver: 'beta-solver', discoveryPubkey: card.discovery_pubkey } }));
    expect((await receiveLightningIntoArkade(opts, 5_000)).provider).toBe('Arkade Lightning · Beta');
  });

  test.each([
    ['another amount', swapOf({ take: { amount: 4_999n } }), /different amount/],
    ['a fee over the ceiling', swapOf({ give: { amount: 5_000n + BigInt(receiveFeeCeilingSats(5_000)) + 1n } }), /more than this wallet accepts/],
    ['less than the amount', swapOf({ give: { amount: 4_000n } }), /more than this wallet accepts/],
    ['no invoice', swapOf({ artifact: { kind: 'deposit' } }), /did not return a Lightning invoice/],
  ])('a quote with %s is refused and no invoice is shown', async (_name, swap, message) => {
    await expect(receiveLightningIntoArkade(setup(swap).opts, 5_000)).rejects.toThrow(message);
  });

  test('a chosen provider is quoted alone, its price is checked, and only then the swap is stored', async () => {
    const { opts, client } = setup();
    client.quote.mockResolvedValue({ ...swapOf(), id: 'abc' });
    client.accept.mockResolvedValue(swapOf());
    await expect(receiveLightningIntoArkade(opts, 5_000, MAKER)).resolves.toMatchObject({ id: 'rfq:abc', invoice: 'lnbc1invoice' });
    const input = { via: 'lightning', amount: 5_000n, amountOn: 'take' };
    expect(client.quote).toHaveBeenCalledWith(input, { solverId: 'maker-id' });
    expect(client.receive).not.toHaveBeenCalled();

    const dear = setup();
    dear.client.quote.mockResolvedValue({ ...swapOf({ give: { amount: 9_000n } }), id: 'abc' });
    await expect(receiveLightningIntoArkade(dear.opts, 5_000, MAKER)).rejects.toThrow(/more than this wallet accepts/);
    expect(dear.client.accept).not.toHaveBeenCalled();
  });

  test('outcomes read as the phases the Receive screen knows', () => {
    expect((['accepted', 'open', 'funding', 'funded', 'needs_recovery', 'claimed', 'lapsed', 'failed', 'cancelled', 'refunded'] as const).map(receivePhaseOf))
      .toEqual(['prepared', 'prepared', 'prepared', 'funded', 'funded', 'settled', 'failed', 'failed', 'cancelled', 'refunded']);
    expect(isSwapClientId('rfq:abc')).toBe(true);
    expect(isSwapClientId('5f2c')).toBe(false);
  });

  test('reading a receive keeps the client driving and reports its phase; an unknown id is undefined', async () => {
    const { opts, client, wallet } = setup(swapOf(), [{ id: 'rfq:abc', outcome: 'claimed' }]);
    expect(await lightningReceivePhase(wallet, 'rfq:abc')).toBeUndefined(); // no client yet: nothing was received here
    arkadeSwapClient(opts);
    expect(await lightningReceivePhase(wallet, 'rfq:abc')).toBe('settled');
    expect(client.start).toHaveBeenCalled();
    expect(await lightningReceivePhase(wallet, 'rfq:other')).toBeUndefined();
  });
});

describe('Lightning from Arkade', () => {
  test('one binding quote from the chosen provider, with the id the swap will have; nothing is accepted', async () => {
    const { opts, client } = setup();
    const terms = await quoteLightningSend(opts, 'lntbs1invoice', MAKER);
    expect(terms).toMatchObject({ swapId: 'rfq:abc', giveSats: 12_087, takeSats: 12_000, expiresAt: 2_000, refundLocktime: 9_000 });
    expect(client.candidates).toHaveBeenCalledWith({ to: 'lntbs1invoice' });
    expect(client.quote).toHaveBeenCalledWith({ to: 'lntbs1invoice' }, { solverId: 'maker-id' });
    expect(client.accept).not.toHaveBeenCalled();
  });

  test('a provider that does not serve the invoice is refused without a quote', async () => {
    const { opts, client } = setup();
    await expect(quoteLightningSend(opts, 'lntbs1invoice', 'ab'.repeat(32))).rejects.toMatchObject({ name: 'ProviderRefusedError', kind: 'route' });
    expect(client.quote).not.toHaveBeenCalled();
  });

  test.each([
    ['unsupported_payload', undefined, 'protocol', /does not support this kind of swap yet/],
    // The same reason with an error code is about this one invoice, not about the provider.
    ['unsupported_payload', 'invoice_cltv_too_large', 'other', /The provider refused: invoice cltv too large\./],
    ['unsupported_payload', 'invoice_no_route', 'other', /The provider refused: invoice no route\./],
    ['quote_conflict', undefined, 'conflict', /already holds a price for this invoice/],
    ['invoice_expired', undefined, 'other', /The provider refused: invoice expired\./],
  ])('a %s refusal (code %s) reads as "%s"', async (reason, code, kind, message) => {
    const { opts, client } = setup();
    client.quote.mockRejectedValue(refusal(reason, code));
    const error = await quoteLightningSend(opts, 'lntbs1invoice', SOLVER).catch(e => e);
    expect(error).toBeInstanceOf(ProviderRefusedError);
    expect(error.kind).toBe(kind);
    expect(error.message).toMatch(message);
  });

  test('accepting hands the client its own quote and returns the swap\'s state', async () => {
    const { opts, client } = setup();
    const terms = await quoteLightningSend(opts, 'lntbs1invoice', SOLVER);
    await expect(acceptLightningSend(opts, terms)).resolves.toEqual({ id: 'rfq:abc', outcome: 'funded', fundingTxid: 'fundtx', refundLocktime: 9_000 });
    expect(client.accept).toHaveBeenCalledWith(terms.quote);
  });

  test('the client\'s own refusals mean nothing was sent; any other failure does not', () => {
    for (const name of ['InsufficientFunds', 'QuoteExpired', 'SwapRefusal', 'AcceptConflict', 'QuoteVerificationFailed']) {
      expect(sentNothing(Object.assign(new Error('x'), { name }))).toBe(true);
    }
    expect(sentNothing(new ProviderRefusedError('other', 'x'))).toBe(true);
    expect(sentNothing(new Error('socket closed'))).toBe(false);
    expect(sentNothing(new TypeError('x'))).toBe(false);
  });

  test('a swap\'s state is read from the client, which is kept driving', async () => {
    const { opts, client } = setup(swapOf(), [{ id: 'rfq:abc', outcome: 'paid', fundingTxid: 'fundtx', failure: undefined }]);
    await expect(arkadeSwapState(opts, 'rfq:abc')).resolves.toEqual({ outcome: 'paid', fundingTxid: 'fundtx' });
    await expect(arkadeSwapState(opts, 'rfq:none')).resolves.toBeUndefined();
    expect(client.start).toHaveBeenCalled();
  });
});

test('after a restart unfinished swaps are driven again; finished ones are left alone', async () => {
  for (const outcome of ['open', 'funded', 'refunding', 'needs_recovery']) {
    const live = setup(swapOf(), [{ id: 'rfq:1', outcome }]);
    await resumeArkadeSwaps(live.opts);
    expect(live.client.start).toHaveBeenCalled();
  }
  const done = setup(swapOf(), [{ id: 'rfq:1', outcome: 'claimed' }, { id: 'rfq:2', outcome: 'refunded' }]);
  await resumeArkadeSwaps(done.opts);
  expect(done.client.start).not.toHaveBeenCalled();
  await expect(resumeArkadeSwaps({ wallet: {} as any, network: 'mutinynet', swap: setup().module })).resolves.toBeUndefined(); // no database: quiet
});

test('swaps are summarised for the history: direction from the Lightning side, amounts in sats', async () => {
  const listed = [
    { id: 'rfq:s', outcome: 'paid', fundingTxid: 'fund', createdAt: 10, updatedAt: 40, give: { amount: 3_118n }, take: { amount: 3_058n }, route: { give: { corridor: 'arkade' }, take: { corridor: 'lightning' } } },
    { id: 'rfq:r', outcome: 'claimed', lock: { hash: 'ab' }, createdAt: 5, updatedAt: 30, give: { amount: 3_058n }, take: { amount: 3_000n }, route: { give: { corridor: 'lightning' }, take: { corridor: 'arkade' } } },
    { id: 'offer:x', outcome: 'filled', createdAt: 1, updatedAt: 2, give: { amount: 1n }, take: { amount: 1n }, route: { give: { corridor: 'arkade' }, take: { corridor: 'arkade' } } },
  ];
  const { opts, client } = setup(swapOf(), listed);
  expect(await arkadeSwapSummaries(opts)).toEqual([
    { id: 'rfq:s', direction: 'send', giveSats: 3_118, takeSats: 3_058, outcome: 'paid', fundingTxid: 'fund', createdAt: 10, updatedAt: 40 },
    { id: 'rfq:r', direction: 'receive', giveSats: 3_058, takeSats: 3_000, outcome: 'claimed', paymentHash: 'ab', createdAt: 5, updatedAt: 30 },
  ]);
  expect(client.start).not.toHaveBeenCalled(); // reading the history drives nothing
});
