import { assetsOutsideTotal, assetUsdValue, tokenUsdPrice, tokenValueSats, tokenValueUsd, usdToSats } from './portfolio';
import { LIQUID_USDT_ASSET_ID } from '@kaleidoswap/wallet-engine';
import { USDB_TOKEN_ADDRESS } from './flashnet';

const asset = (ticker: string, baseUnits: number, precision = 6, asset_id = ticker) =>
  ({ asset_id, ticker, precision, balance: { spendable: baseUnits } });

test('prices only trusted mainnet asset IDs', () => {
  expect(tokenUsdPrice({ asset_id: LIQUID_USDT_ASSET_ID })).toBe(1);
  expect(tokenUsdPrice({ asset_id: LIQUID_USDT_ASSET_ID, protocol: 'RGB' })).toBeUndefined();
  expect(tokenUsdPrice({ asset_id: USDB_TOKEN_ADDRESS.mainnet, protocol: 'SPARK' })).toBe(1);
  expect(tokenUsdPrice({ asset_id: USDB_TOKEN_ADDRESS.mainnet, protocol: 'RGB' })).toBeUndefined();
  expect(tokenUsdPrice({ asset_id: USDB_TOKEN_ADDRESS.mainnet }, new Set(['SPARK']))).toBeUndefined();
  expect(tokenUsdPrice({ asset_id: 'rgb:usdt' })).toBeUndefined();
  expect(tokenUsdPrice({})).toBeUndefined();
});

test('an asset is valued from the same balance its row shows', () => {
  expect(assetUsdValue(asset('USDT', 12_500_000, 6, LIQUID_USDT_ASSET_ID))).toBe(12.5);
  expect(assetUsdValue(asset('XAUT', 1_000_000))).toBeUndefined();
  // Known dollar assets count even when their ticker says otherwise.
  expect(assetUsdValue(asset('L-USD', 2_000_000, 6, LIQUID_USDT_ASSET_ID))).toBe(2);
  expect(assetUsdValue(asset('USDT', 2_000_000, 6, 'rgb:unverified'))).toBeUndefined();
});

test('the token value joins the total as sats at the live price', () => {
  const assets = [asset('USDT', 30_000_000, 6, LIQUID_USDT_ASSET_ID), asset('USDB', 20_000_000, 6, USDB_TOKEN_ADDRESS.mainnet), asset('XAUT', 5)];
  expect(tokenValueUsd(assets)).toBe(50);
  // $50 at $100,000/BTC = 50,000 sats.
  expect(tokenValueSats(assets, 100_000)).toBe(50_000);
});

test('no price, no token value', () => {
  expect(tokenValueSats([asset('USDT', 1_000_000)], 0)).toBe(0);
  expect(usdToSats(10, NaN)).toBe(0);
});

test('BTC rows and empty balances add nothing', () => {
  expect(tokenValueUsd([{ asset_id: 'BTC', ticker: 'USD', precision: 0, balance: 100 }, asset('USDC', 0)])).toBe(0);
});

test('names the held assets the total leaves out, not priced, empty or one-of-a-kind ones', () => {
  const assets = [
    { asset_id: 'BTC', ticker: 'BTC', precision: 0, balance: { spendable: 1000 } },
    { asset_id: 'rgb:gold', ticker: 'XAUT', precision: 6, balance: { spendable: 40_000 } },
    { asset_id: USDB_TOKEN_ADDRESS.mainnet, ticker: 'USDB', precision: 6, protocol: 'SPARK', balance: { spendable: 40_000_000 } },
    { asset_id: 'rgb:empty', ticker: 'NIL', precision: 0, balance: { spendable: 0 } },
    { asset_id: 'rgb:art', ticker: 'ART', precision: 0, issued_supply: 1, balance: { spendable: 1 } },
  ];
  expect(assetsOutsideTotal(assets)).toEqual(['0.04 XAUT']);
  // On a test network the dollar token has no value either.
  expect(assetsOutsideTotal(assets, new Set(['SPARK']))).toEqual(['0.04 XAUT', '40 USDB']);
});
