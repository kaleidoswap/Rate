jest.mock('../protocols/arkadeStorage', () => ({ arkadeSqlExecutorOf: jest.fn(() => undefined) }));
import {
  arkadeSwapClient, isSwapClientId, lightningReceivePhase, receiveFeeCeilingSats, receiveLightningIntoArkade, receivePhaseOf, resumeArkadeSwaps,
} from './arkadeSwapClient';
import card from './arkadeLightningSolver.json';

const repository = {} as any;
const swapOf = (over: Record<string, unknown> = {}) => ({
  id: 'rfq:abc', outcome: 'accepted', expiresAt: 2_000,
  artifact: { kind: 'invoice', bolt11: 'lnbc1invoice' },
  give: { amount: 5_026n }, take: { amount: 5_000n },
  route: { give: { instrument: { expiresAt: 1_900 } } },
  market: { solver: 'ln-solver', discoveryPubkey: 'ff'.repeat(32) },
  ...over,
});
function setup(swap = swapOf(), listed: any[] = []) {
  const client = {
    ready: Promise.resolve(), start: jest.fn(async () => {}), swaps: jest.fn(async () => listed),
    receive: jest.fn(async (_options: { via: string; amount: bigint }) => swap),
  };
  const module = { createSwapClient: jest.fn((_config: Record<string, any>) => client as any) };
  const wallet = {} as any;
  return { client, module, wallet, opts: { wallet, mainnet: false, swap: module, repository } };
}

test('one client per wallet, given the repository; mainnet adds the official Lightning solver card', () => {
  const a = setup();
  expect(arkadeSwapClient(a.opts)).toBe(arkadeSwapClient(a.opts));
  expect(a.module.createSwapClient).toHaveBeenCalledTimes(1);
  expect(a.module.createSwapClient.mock.calls[0][0]).toEqual({ wallet: a.wallet, repository });

  const b = setup();
  arkadeSwapClient({ ...b.opts, mainnet: true });
  expect(b.module.createSwapClient.mock.calls[0][0].discovery.localCards).toEqual([{ card, network: 'bitcoin', label: 'Arkade official Lightning preview' }]);
});

test('without a database there is no client: an invoice must never rest on memory alone', () => {
  const { module, wallet } = setup();
  expect(() => arkadeSwapClient({ wallet, mainnet: false, swap: module })).toThrow(/needs the wallet database/);
  expect(module.createSwapClient).not.toHaveBeenCalled();
});

test('a receive returns the invoice, what the payer pays, the provider and the earlier of the two deadlines', async () => {
  const { opts, client } = setup();
  await expect(receiveLightningIntoArkade(opts, 5_000)).resolves.toEqual({
    id: 'rfq:abc', invoice: 'lnbc1invoice', amountSats: 5_000, payAmountSats: 5_026, provider: 'ln-solver', expiresAt: 1_900,
  });
  expect(client.receive).toHaveBeenCalledWith({ via: 'lightning', amount: 5_000n });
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

test('after a restart unfinished receives are driven again; finished ones are left alone', async () => {
  const live = setup(swapOf(), [{ id: 'rfq:1', outcome: 'open' }]);
  await resumeArkadeSwaps(live.opts);
  expect(live.client.start).toHaveBeenCalled();
  const done = setup(swapOf(), [{ id: 'rfq:1', outcome: 'claimed' }]);
  await resumeArkadeSwaps(done.opts);
  expect(done.client.start).not.toHaveBeenCalled();
  await expect(resumeArkadeSwaps({ wallet: {} as any, mainnet: false, swap: setup().module })).resolves.toBeUndefined(); // no database: quiet
});
