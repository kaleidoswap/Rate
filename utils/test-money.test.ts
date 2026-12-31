import { hasMarketValue } from './test-money';

it('gives test coins no market value', () => {
  for (const chain of ['Mutinynet', 'signet', 'regtest', 'testnet']) expect(hasMarketValue(chain)).toBe(false);
  for (const chain of ['mainnet', 'Bitcoin', undefined, null]) expect(hasMarketValue(chain)).toBe(true);
});
