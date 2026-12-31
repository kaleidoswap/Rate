import PriceService from './PriceService';

test('fetches the dollar price with every other currency, so both are from the same moment', async () => {
  const fetchMock = jest.fn(async (_url: string) => ({ ok: true, json: async () => ({ bitcoin: { usd: 100_000, eur: 90_000 } }) }));
  global.fetch = fetchMock as any;
  expect(await PriceService.getInstance().getBitcoinRates(['EUR'])).toEqual({ usd: 100_000, eur: 90_000 });
  expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain('vs_currencies=usd,eur');
});
