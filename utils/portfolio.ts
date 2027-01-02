/**
 * What the wallet's tokens are worth, in dollars and in sats.
 *
 * Dollar stablecoins are valued at $1 (the extension's fixed-USD policy); every
 * other token has no known price and adds nothing to the total. Amounts use the
 * same balance the asset rows show (getAssetBaseUnitBalance), so the rows and the
 * headline total always agree.
 */
import { formatAssetAmount, getAssetBaseUnitBalance, type AssetBalanceLike } from './assetAmount';
import { getAssetFamily } from './account-routing';
import { LIQUID_USDT_ASSET_ID } from '@kaleidoswap/wallet-engine';
import { USDB_TOKEN_ADDRESS } from './flashnet';
import { FIAT_SYMBOLS } from './fiat-symbols';
import { UTEXO_USDT } from '../services/protocols/utexoUsdt';

const SATS_PER_BTC = 100_000_000;

export interface PricedAsset {
  asset_id?: string;
  protocol?: string | null;
  ticker?: string | null;
  name?: string | null;
  precision?: number | null;
  balance: AssetBalanceLike;
}

/** Only known mainnet assets receive a fixed USD price. Tickers are issuer-controlled. */
export function tokenUsdPrice(
  asset: Pick<PricedAsset, 'asset_id' | 'protocol'>,
  testProtocols?: ReadonlySet<string>,
): number | undefined {
  const id = asset.asset_id?.toLowerCase();
  if (!id) return undefined;
  const protocol = asset.protocol?.toUpperCase() ?? getAssetFamily(id);
  if (testProtocols?.has(protocol)) return undefined;
  if (id === LIQUID_USDT_ASSET_ID && (!asset.protocol || protocol === 'LIQUID')) return 1;
  if (protocol === 'SPARK' && id === USDB_TOKEN_ADDRESS.mainnet) return 1;
  if (protocol === 'RGB' && asset.asset_id === UTEXO_USDT.mainnet) return 1;
  return undefined;
}

/** Whole-token amount of an asset row (base units divided by its precision). */
export function assetDisplayAmount(asset: PricedAsset): number {
  return getAssetBaseUnitBalance(asset.balance) / Math.pow(10, asset.precision || 0);
}

/**
 * Dollar value of an asset's balance, or undefined when it has no price.
 */
export function assetUsdValue(asset: PricedAsset, testProtocols?: ReadonlySet<string>): number | undefined {
  const price = tokenUsdPrice(asset, testProtocols);
  if (price === undefined) return undefined;
  const value = assetDisplayAmount(asset) * price;
  return Number.isFinite(value) ? value : undefined;
}

export function usdToSats(usd: number, btcPriceUSD: number): number {
  if (!btcPriceUSD || btcPriceUSD <= 0 || !Number.isFinite(usd)) return 0;
  return Math.round((usd / btcPriceUSD) * SATS_PER_BTC);
}

/** Total dollar value of the priced tokens. */
export function tokenValueUsd(assets: readonly PricedAsset[], testProtocols?: ReadonlySet<string>): number {
  let usd = 0;
  for (const asset of assets) {
    if (asset.asset_id === 'BTC') continue;
    const value = assetUsdValue(asset, testProtocols);
    if (value && value > 0) usd += value;
  }
  return usd;
}

/** Priced tokens as sats, to add to the bitcoin total. 0 until a BTC price is known. */
export function tokenValueSats(
  assets: readonly PricedAsset[],
  btcPriceUSD: number,
  testProtocols?: ReadonlySet<string>,
): number {
  return usdToSats(tokenValueUsd(assets, testProtocols), btcPriceUSD);
}

/** "€1,234.50", "CHF 12.00", "¥1,235"; sub-cent values keep up to four decimals so they don't read as €0.00. */
export function formatFiat(value: number, currency: string): string {
  const abs = Math.abs(value);
  // Yen has no minor unit.
  const [min, max] = currency === 'JPY' ? [0, 0] : [2, abs > 0 && abs < 0.01 ? 4 : 2];
  const figure = value.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  const symbol = FIAT_SYMBOLS[currency] ?? currency;
  return symbol === currency ? `${currency} ${figure}` : `${symbol}${figure}`;
}

export function formatUsd(value: number): string {
  return formatFiat(value, 'USD');
}

/** A one-of-a-kind item: nobody expects it in a money total. */
function isCollectible(asset: PricedAsset & { issued_supply?: number | null; schema?: string | null }): boolean {
  return !asset.precision && (asset.issued_supply === 1 || asset.schema?.toUpperCase() === 'UDA');
}

/** Held, but without a known price, so the total can't count it. */
export function isOutsideTotal(asset: PricedAsset, testProtocols?: ReadonlySet<string>): boolean {
  return !!asset.asset_id && asset.asset_id !== 'BTC' && getAssetBaseUnitBalance(asset.balance) > 0
    && !isCollectible(asset) && tokenUsdPrice(asset, testProtocols) === undefined;
}

/** The held assets the total leaves out, as "0.04 XAUT". */
export function assetsOutsideTotal(assets: readonly PricedAsset[], testProtocols?: ReadonlySet<string>): string[] {
  return assets.filter(asset => isOutsideTotal(asset, testProtocols)).map(asset =>
    `${formatAssetAmount(getAssetBaseUnitBalance(asset.balance), asset.precision || 0)} ${asset.ticker?.trim() || asset.name?.trim() || 'asset'}`);
}
