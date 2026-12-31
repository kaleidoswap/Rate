import { loadMakerCatalog, parseMakerCatalog, makerNetworkMatches, makerRoot, makerSendOffers, parseMakerReceiveReceipt, findMakerRoute, makerRouteAmount, makerRouteAskedFor, makerRouteOtherSide, makerRouteRange, makerRouteSats, makerRouteSources, makerRouteTargets, makerRouteUnit } from './makerRoutes';
import { makerPairRoutes, pairInvoiceSats } from './makerPairs';
const url = 'https://maker.signet.kaleidoswap.com';
const pair = { pairId: 'BTC@ARKD/BTC@LN', hash: 'h', rate: 1, fees: { percentage: 0.5 }, limits: { minimal: 10000, maximal: 100000 } };
const market = { base_asset: { id: 'btc' }, quote_asset: { id: 'btc' }, quote_corridor: 'lightning', fee_bps: 50, min_base_amount: '10000', max_base_amount: '100000', min_quote_amount: '10000', max_quote_amount: '100000' };
const info = { network: 'signet', halted: false };
const books = () => ({ submarine: { ARKD: { BTC: pair }, BTC: { BTC: pair } }, reverse: { BTC: { ARKD: pair } }, chain: {} });
test('enables only published routes with a matching Intents direction; native onchain stays unavailable', () => {
  const c = parseMakerCatalog(url, 'mutinynet', info, books(), { markets: [market] });
  expect(c.routes).toHaveLength(3);
  expect(c.routes[0].action).toBe('send-arkade');
  expect(c.routes[1].action).toBe('submarine-v2');
  expect(parseMakerCatalog(url, 'mutinynet', info, books(), null).routes[0].action).toBeUndefined();
});
test.each(['signet', 'testnet', 'mainnet'] as const)('never treats %s as Mutinynet', network => {
  expect(makerNetworkMatches(url, 'signet', network)).toBe(false);
  expect(() => parseMakerCatalog(url, network, info, books(), null)).toThrow('different networks');
});
test.each(['maker.signet', 'beta.signet', 'maker-next.mutinynet', 'maker-beta.mutinynet'])(
  'routes %s only to Mutinynet', host => {
    const origin = `https://${host}.kaleidoswap.com`;
    expect(makerNetworkMatches(origin + '/v2/', 'signet', 'mutinynet')).toBe(true);
    expect(makerNetworkMatches(origin, 'signet', 'signet')).toBe(false);
    expect(makerNetworkMatches(origin, 'bitcoin', 'mainnet')).toBe(false);
    expect(makerNetworkMatches(origin + '.invalid', 'signet', 'mutinynet')).toBe(false);
  },
);
test('halted or invalid maker data fails closed', () => {
  expect(parseMakerCatalog(url, 'mutinynet', { ...info, halted: true }, books(), { markets: [market] }).routes.every(r => !r.action)).toBe(true);
  expect(() => parseMakerCatalog(url, 'mutinynet', { network: 'signet' }, books(), null)).toThrow('availability');
  const invalid = books(); invalid.submarine.ARKD.BTC = { ...pair, limits: { minimal: 1, maximal: NaN } };
  expect(() => parseMakerCatalog(url, 'mutinynet', info, invalid, null)).toThrow('limits');
});
test('normalizes /v2 and refuses embedded credentials or query parameters', () => {
  expect(makerRoot(url + '/v2/')).toBe(url);
  for (const x of ['http://maker.test', 'https://user:secret@maker.test', url + '?token=x']) expect(() => makerRoot(x)).toThrow();
});
test('a timed-out catalogue fetch is reported in plain language', async () => {
  const fetcher = jest.fn(async () => { const error = new Error('The operation was aborted'); error.name = 'AbortError'; throw error; });
  await expect(loadMakerCatalog(url, 'mutinynet', fetcher as any)).rejects.toThrow('The maker did not answer in time');
});
test('fetches v2 catalogue without creating swaps and treats a missing card as unavailable', async () => {
  const calls: string[] = [];
  const fetcher = jest.fn(async (u: string) => {
    calls.push(u); const path = u.slice(url.length);
    const data: any = { '/v2/info': info, '/v2/swap/submarine': books().submarine, '/v2/swap/reverse': {}, '/v2/swap/chain': {} };
    return { ok: path !== '/v1/card', status: path === '/v1/card' ? 404 : 200, json: async () => data[path] };
  });
  const catalog = await loadMakerCatalog(url, 'mutinynet', fetcher as any);
  expect(catalog.routes.filter(r => r.action === 'send-arkade' || r.action === 'receive-arkade')).toHaveLength(0);
  expect(calls).toHaveLength(5);
  expect(fetcher.mock.calls.every(c => c[0].startsWith(url))).toBe(true);
});
test('maker-only handoff excludes other sources, networks, providers and direct payments', () => {
  const offer: any = { id: 'right', providerChoiceId: 'kaleidoswap', route: { sourceId: 'arkade', kind: 'swap', providerId: 'arkade-intents', to: 'ln:mutinynet' } };
  expect(makerSendOffers([offer, { ...offer, providerChoiceId: 'solver:x' }, { ...offer, route: { ...offer.route, to: 'ln:mainnet' } }, { ...offer, route: { ...offer.route, kind: 'direct' } }], 'mutinynet')).toEqual([offer]);
});

test('rejects corrupt restored receipts instead of crashing or creating a replacement', () => {
  for (const raw of ['{', '{}', JSON.stringify({ rfqId: 'x', invoice: 'ln', provider: 'KaleidoSwap', amountSats: 1, payAmountSats: 0, expiresAt: 42 })]) expect(() => parseMakerReceiveReceipt(raw)).toThrow();
});

describe('routes as asset selector entries', () => {
  const c = parseMakerCatalog(url, 'mutinynet', info, {
    submarine: { BTC: { BTC: pair }, 'USDT-RGB': { BTC: { ...pair, limits: { minimal: 10_000_000, maximal: 598_006_589 } } } },
    reverse: { BTC: { BTC: pair, 'USDT-RGB': pair } }, chain: {},
  }, null);

  test('bitcoin swaps can be done here; swaps of an RGB asset are listed with the reason they cannot', () => {
    const action = (id: string) => c.routes.find(r => r.id === id)!;
    expect(action('submarine:BTC:BTC').action).toBe('submarine-v2');
    expect(action('reverse:BTC:BTC').action).toBe('reverse-v2');
    for (const id of ['submarine:USDT-RGB:BTC', 'reverse:BTC:USDT-RGB']) {
      expect(action(id).action).toBeUndefined();
      expect(action(id).reason).toBe('Swaps of RGB assets cannot be completed in this version of the app yet.');
    }
  });

  test('every source appears once, as an asset on a network', () => {
    expect(makerRouteSources(c.routes)).toEqual([
      { key: 'Bitcoin · on-chain', ticker: 'BTC', name: 'Bitcoin', network: 'On-chain' },
      { key: 'USDT · RGB', ticker: 'USDT', name: 'Tether USD', network: 'RGB' },
      { key: 'Bitcoin · Lightning', ticker: 'BTC', name: 'Bitcoin', network: 'Lightning' },
    ]);
  });

  test('a source lists only what it can be swapped for, and the pair resolves to its route', () => {
    expect(makerRouteTargets(c.routes, 'Bitcoin · Lightning').map(e => e.key)).toEqual(['Bitcoin · on-chain', 'USDT · RGB']);
    expect(makerRouteTargets(c.routes, 'Bitcoin · on-chain').map(e => e.key)).toEqual(['Bitcoin · Lightning']);
    expect(findMakerRoute(c.routes, 'Bitcoin · Lightning', 'USDT · RGB')?.id).toBe('reverse:BTC:USDT-RGB');
    expect(findMakerRoute(c.routes, 'USDT · RGB', 'USDT · RGB')).toBeUndefined();
    expect(findMakerRoute(c.routes, undefined, 'USDT · RGB')).toBeUndefined();
  });

  test('the amount asked for is the Lightning side, in sats: paid on a reverse swap, received on a submarine one', () => {
    const reverse = findMakerRoute(c.routes, 'Bitcoin · Lightning', 'Bitcoin · on-chain')!;
    expect(makerRouteAmount(reverse)).toEqual({ side: 'from', min: 10_000, max: 100_000 });
    expect(makerRouteRange(reverse)).toBe('Min 10,000 · Max 100,000 sats');
    const submarine = findMakerRoute(c.routes, 'Bitcoin · on-chain', 'Bitcoin · Lightning')!;
    expect(makerRouteAmount(submarine)).toEqual({ side: 'to', min: 10_000, max: 100_000 });
    // A token source's limits are in its smallest unit and convert at the route's rate.
    const usdt = { ...findMakerRoute(c.routes, 'USDT · RGB', 'Bitcoin · Lightning')!, rate: 0.002 };
    expect(makerRouteAmount(usdt)).toEqual({ side: 'to', min: 20_000, max: 1_196_013 });
  });

  test('the other side is estimated with the maker\'s percentage and on-chain fees', () => {
    const fees = { percentage: 0.4, minerFees: { lockup: 2080, claim: 200 } };
    const priced = parseMakerCatalog(url, 'mutinynet', info, {
      submarine: { BTC: { BTC: { ...pair, fees: { percentage: 0.3, minerFees: 930 } } }, 'USDT-RGB': { BTC: { ...pair, rate: 0.002 } } },
      reverse: { BTC: { BTC: { ...pair, fees } } }, chain: {},
    }, null).routes;
    const reverse = findMakerRoute(priced, 'Bitcoin · Lightning', 'Bitcoin · on-chain')!;
    expect(reverse.minerFee).toBe(2280);
    expect(makerRouteOtherSide(reverse, 20_000)).toEqual({ amount: 17_640, unit: 'sats', decimals: 0 }); // 20,000 − 0.4% − 2,280
    expect(makerRouteOtherSide(reverse, 1_000).amount).toBe(0); // never negative
    const submarine = findMakerRoute(priced, 'Bitcoin · on-chain', 'Bitcoin · Lightning')!;
    expect(makerRouteOtherSide(submarine, 80_000)).toEqual({ amount: 81_170, unit: 'sats', decimals: 0 }); // 80,000 + 0.3% + 930
    const usdt = findMakerRoute(priced, 'USDT · RGB', 'Bitcoin · Lightning')!;
    expect(makerRouteOtherSide(usdt, 20_000)).toMatchObject({ unit: 'USDT', decimals: 2 });
    expect(makerRouteOtherSide(usdt, 20_000).amount).toBeCloseTo(10.05, 6); // 10 USDT + 0.5%
  });

  test('the other side can be typed: the route is asked for what comes to it', () => {
    const route = (kind: 'submarine' | 'reverse') => ({ kind, rawFrom: 'BTC', rawTo: 'BTC', rate: 1, feePercent: 0.4, minerFee: 2_280, min: 10_000, max: 1_900_000 }) as any;
    for (const other of [8_000, 17_640, 17_641, 1_500_000]) {
      const asked = makerRouteAskedFor(route('reverse'), other)!;
      expect(makerRouteOtherSide(route('reverse'), asked).amount).toBeGreaterThanOrEqual(other); // receives at least it
      expect(makerRouteOtherSide(route('reverse'), asked - 1).amount).toBeLessThan(other); // and pays no more than needed
    }
    for (const other of [12_345, 80_000, 80_001, 1_900_000]) {
      const asked = makerRouteAskedFor(route('submarine'), other)!;
      expect(makerRouteOtherSide(route('submarine'), asked).amount).toBeLessThanOrEqual(other); // never costs more
      expect(makerRouteOtherSide(route('submarine'), asked + 1).amount).toBeGreaterThan(other);
    }
    expect(makerRouteAskedFor(route('submarine'), 500)).toBe(1); // less than the network fee: under the minimum
    expect(makerRouteAskedFor(route('reverse'), 5_000_000)).toBeGreaterThan(1_900_000); // over the maximum, and said so
  });

  test('a typed amount is whole sats or nothing', () => {
    expect(makerRouteSats('80000')).toBe(80_000);
    for (const bad of ['', '12,5', '1e5', '0', '-4']) expect(makerRouteSats(bad)).toBeNull();
  });
});

describe('on-chain bitcoin and USDT', () => {
  const leg = (over: object) => ({ rawTo: 'BTC', from: 'Bitcoin · on-chain', to: 'USDT · RGB', pairId: 'p', ...over }) as any;
  const legs = [
    leg({ kind: 'submarine', rawFrom: 'BTC', rate: 1, min: 25_000, max: 1_900_000, feePercent: 0.3, minerFee: 1_240, lockupFee: 1_240 }),
    leg({ kind: 'submarine', rawFrom: 'USDT-RGB', from: 'USDT · RGB', rate: 0.00195, min: 10_000_000, max: 900_000_000, feePercent: 0.65, minerFee: 1_352, lockupFee: 1_352 }),
    leg({ kind: 'reverse', rawFrom: 'BTC', rate: 1, min: 10_000, max: 1_900_000, feePercent: 0.4, minerFee: 3_040, lockupFee: 2_840, to: 'Bitcoin · on-chain' }),
    leg({ kind: 'reverse', rawFrom: 'BTC', rawTo: 'USDT-RGB', rate: 512, min: 50_000, max: 1_900_000, feePercent: 0.65, minerFee: 2_686_222, lockupFee: 2_686_222 }),
  ];
  const [toUsdt, toBtc] = makerPairRoutes(legs, false);
  test('is priced as one swap, inside the limits of both halves', () => {
    expect(toUsdt).toMatchObject({ min: 51_390, feePercent: 0.95, rawFrom: 'BTC', rawTo: 'USDT-RGB' });
    expect(pairInvoiceSats(toUsdt, toUsdt.min)).toBe(50_000);
    expect(pairInvoiceSats(toUsdt, toUsdt.max)).toBeLessThanOrEqual(1_000_000);
    expect(makerRouteAmount(toUsdt).side).toBe('from');
    expect(makerRouteOtherSide(toUsdt, 90_000)).toMatchObject({ unit: 'USDT', amount: expect.closeTo(42.32, 1) });
    expect(makerRouteRange(toBtc)).toMatch(/^Min 10 · Max [\d.,]+ USDT$/);
    expect(makerRouteOtherSide(toBtc, 20_000_000)).toMatchObject({ unit: 'sats', amount: expect.closeTo(34_200, -3) });
    expect(makerRouteSats('12.5', makerRouteUnit(toBtc).decimals)).toBe(12_500_000);
    expect(makerRouteSats('1.1234567', 6)).toBeNull();
  });
  test('USDT to receive, or bitcoin to receive for USDT, can be typed', () => {
    const forUsdt = makerRouteAskedFor(toUsdt, 42_000_000)!;
    expect(makerRouteOtherSide(toUsdt, forUsdt).amount).toBeGreaterThanOrEqual(42);
    expect(makerRouteOtherSide(toUsdt, forUsdt).amount).toBeLessThan(42.01);
    const forBtc = makerRouteAskedFor(toBtc, 30_000)!;
    expect(makerRouteOtherSide(toBtc, forBtc).amount).toBeGreaterThanOrEqual(30_000);
    expect(makerRouteOtherSide(toBtc, forBtc - 1).amount).toBeLessThan(30_000);
  });
  test('counts what collecting the bitcoin costs this wallet, and nothing for USDT', () => {
    const [usdt, btc] = makerPairRoutes(legs, false, 1_064);
    expect(makerRouteOtherSide(btc, 20_000_000).amount).toBe(makerRouteOtherSide(toBtc, 20_000_000).amount - 1_064);
    expect(btc.minerFee).toBe(toBtc.minerFee + 1_064);
    expect(makerRouteOtherSide(usdt, 90_000)).toEqual(makerRouteOtherSide(toUsdt, 90_000));
  });
  test('needs both halves and a maker that is open', () => {
    expect(makerPairRoutes(legs.slice(0, 3), false).map(r => r.id)).toEqual(['pair:USDT-RGB:BTC']);
    expect(makerPairRoutes(legs, true)).toEqual([]);
  });
});
