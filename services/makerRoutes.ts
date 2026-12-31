import type { Network, PaymentOffer } from './kaleidoPay';
import { isPairRoute, pairOutput } from './makerPairs';
import { isLightningSendMarket, isLightningReceiveMarket, type IntentsMarket } from './kaleidoPay/arkadeIntents';

export interface MakerRoute {
  id: string; kind: 'submarine' | 'reverse' | 'chain' | 'pair'; from: string; to: string;
  rawFrom: string; rawTo: string; pairId: string; pairHash: string; rate: number;
  min: number; max: number; feePercent: number;
  /** On-chain fees the maker adds, in sats: its claim on a submarine swap, lockup plus claim on a reverse one. */
  minerFee: number;
  /** The part of it the maker takes from what it locks: sats, or units of an asset it delivers. */
  lockupFee: number;
  action?: 'send-arkade' | 'receive-arkade' | 'submarine-v2' | 'reverse-v2' | 'onchain-pair'; reason?: string;
  /** The two halves of an 'onchain-pair'. */
  legs?: { into: MakerRoute; out: MakerRoute };
}
export interface MakerCatalog { url: string; network: Network; routes: MakerRoute[]; checkedAt: number; halted: boolean }
const MUTINYNET_MAKERS = new Set([
  'https://maker.signet.kaleidoswap.com',
  'https://maker-next.mutinynet.kaleidoswap.com',
  'https://beta.signet.kaleidoswap.com',
  'https://maker-beta.mutinynet.kaleidoswap.com',
]);
export function makerRoot(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Use an HTTPS maker URL without credentials.');
  return url.href.replace(/\/v2\/?$/, '').replace(/\/$/, '');
}
export function makerNetworkMatches(url: string, advertised: unknown, network: Network): boolean {
  // These hosts run custom signet (Mutinynet), not public Signet or Testnet.
  if (MUTINYNET_MAKERS.has(makerRoot(url))) return network === 'mutinynet' && advertised === 'signet';
  return advertised === network || (network === 'mainnet' && advertised === 'bitcoin');
}
const integer = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const minerFeeOf = (fees: unknown): number => {
  const parts = typeof fees === 'number' ? [fees] : fees && typeof fees === 'object' ? Object.values(fees as Record<string, unknown>) : [];
  return parts.reduce<number>((sum, part) => sum + (typeof part === 'number' && Number.isFinite(part) && part > 0 ? part : 0), 0);
};
const label = (asset: string, layer: string) => asset === 'ARKD' ? 'Bitcoin · Arkade' : asset === 'BTC' ? `Bitcoin · ${layer}` : asset === 'USDT-RGB' ? 'USDT · RGB' : `${asset} · Liquid`;
export function parseMakerCatalog(url: string, network: Network, info: any, books: Record<string, any>, card: any): MakerCatalog {
  url = makerRoot(url);
  if (!makerNetworkMatches(url, info?.network, network)) throw new Error('The maker and wallet are on different networks.');
  if (typeof info?.halted !== 'boolean') throw new Error('The maker did not report its availability.');
  const markets: IntentsMarket[] = Array.isArray(card?.markets) ? card.markets : [];
  const routes: MakerRoute[] = [];
  for (const kind of ['submarine', 'reverse', 'chain'] as const) {
    const book = books[kind];
    if (!book || typeof book !== 'object' || Array.isArray(book)) throw new Error('The maker returned an invalid route catalogue.');
    for (const [from, targets] of Object.entries(book)) {
      if (!targets || typeof targets !== 'object' || Array.isArray(targets)) throw new Error('The maker returned invalid destinations.');
      for (const [to, raw] of Object.entries(targets)) {
        const p: any = raw;
        if (!p || typeof p.pairId !== 'string' || !p.pairId || typeof p.hash !== 'string' || !p.hash ||
          !integer(p.limits?.minimal) || !integer(p.limits?.maximal) || p.limits.maximal < p.limits.minimal ||
          !Number.isFinite(p.rate) || p.rate <= 0 || !Number.isFinite(p.fees?.percentage) || p.fees.percentage < 0 || p.fees.percentage >= 100) throw new Error('The maker returned invalid limits or fees.');
        let action: MakerRoute['action'];
        if (kind === 'submarine' && from === 'ARKD' && to === 'BTC' && markets.some(isLightningSendMarket)) action = 'send-arkade';
        else if (kind === 'reverse' && from === 'BTC' && to === 'ARKD' && markets.some(isLightningReceiveMarket)) action = 'receive-arkade';
        // Bitcoin swaps are created, claimed and refunded on this phone. A swap of an RGB asset also
        // needs the wallet to lock and claim the asset inside the swap, which this build cannot do.
        else if (kind === 'submarine' && from === 'BTC' && to === 'BTC') action = 'submarine-v2';
        else if (kind === 'reverse' && from === 'BTC' && to === 'BTC') action = 'reverse-v2';
        const rgbSwap = (kind === 'submarine' && from === 'USDT-RGB' && to === 'BTC') || (kind === 'reverse' && from === 'BTC' && to === 'USDT-RGB');
        routes.push({
          id: `${kind}:${from}:${to}`, kind, from: label(from, kind === 'reverse' ? 'Lightning' : 'on-chain'), to: label(to, kind === 'submarine' ? 'Lightning' : 'on-chain'),
          rawFrom: from, rawTo: to, pairId: p.pairId, pairHash: p.hash, rate: p.rate,
          min: p.limits.minimal, max: p.limits.maximal, feePercent: p.fees.percentage, minerFee: minerFeeOf(p.fees.minerFees), lockupFee: minerFeeOf(p.fees.minerFees?.lockup ?? p.fees.minerFees),
          action: info.halted ? undefined : action,
          reason: info.halted ? 'The maker has paused swaps.' : action ? undefined : rgbSwap ? 'Swaps of RGB assets cannot be completed in this version of the app yet.' : (from === 'ARKD' || to === 'ARKD') ? 'The maker has not enabled this Intents direction.' : 'Native signing and refund recovery are not available for this route yet.',
        });
      }
    }
  }
  return { url, network, routes, checkedAt: Date.now(), halted: info.halted };
}
/** One side of a route as an asset selector shows it: an asset on a network. */
export interface MakerRouteEnd { key: string; ticker: string; name: string; network: string }
const END_TICKER: Record<string, { ticker: string; name: string; precision: number }> = {
  'BTC': { ticker: 'BTC', name: 'Bitcoin', precision: 0 },
  'ARKD': { ticker: 'BTC', name: 'Bitcoin', precision: 0 },
  'L-BTC': { ticker: 'L-BTC', name: 'Liquid Bitcoin', precision: 0 },
  'USDT-RGB': { ticker: 'USDT', name: 'Tether USD', precision: 6 },
};
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** The source or destination of a route. Its key is unique per asset and network. */
export function makerRouteEnd(route: MakerRoute, side: 'from' | 'to'): MakerRouteEnd {
  const raw = side === 'from' ? route.rawFrom : route.rawTo;
  const label = side === 'from' ? route.from : route.to;
  const meta = END_TICKER[raw] ?? { ticker: raw, name: raw, precision: 0 };
  return { key: label, ticker: meta.ticker, name: meta.name, network: capital(label.split(' · ')[1] ?? '') };
}
const distinct = (ends: MakerRouteEnd[]) => ends.filter((end, i) => ends.findIndex(e => e.key === end.key) === i);
/** Every asset a route starts from, once. */
export const makerRouteSources = (routes: MakerRoute[]): MakerRouteEnd[] => distinct(routes.map(r => makerRouteEnd(r, 'from')));
/** What can be received for the source with this key. */
export const makerRouteTargets = (routes: MakerRoute[], fromKey: string): MakerRouteEnd[] =>
  distinct(routes.filter(r => r.from === fromKey).map(r => makerRouteEnd(r, 'to')));
export const findMakerRoute = (routes: MakerRoute[], fromKey: string | undefined, toKey: string | undefined): MakerRoute | undefined =>
  routes.find(r => r.from === fromKey && r.to === toKey);
const bitcoinEnd = (raw: string) => (END_TICKER[raw]?.precision ?? 0) === 0;
/**
 * The amount a route is asked for is its Lightning side, in sats: what is paid on a reverse
 * swap, what is received on a submarine one. The maker publishes limits in the source asset's
 * smallest unit, so a submarine route's are converted at its rate.
 */
export function makerRouteAmount(route: MakerRoute): { side: 'from' | 'to'; min: number; max: number } {
  if (route.kind === 'pair') return { side: 'from', min: route.min, max: route.max };
  if (route.kind === 'submarine') return { side: 'to', min: Math.ceil(route.min * route.rate), max: Math.floor(route.max * route.rate) };
  return { side: 'from', min: route.min, max: route.max };
}
/** What the typed amount is in: sats, or USDT when a pair pays with it. Amounts are whole smallest units. */
export function makerRouteUnit(route: MakerRoute): { unit: string; decimals: number } {
  const meta = route.kind === 'pair' ? END_TICKER[route.rawFrom] : undefined;
  return meta?.precision ? { unit: meta.ticker, decimals: meta.precision } : { unit: 'sats', decimals: 0 };
}
/** What a swap of the typed amount costs in sats: the maker's percentage and the network fees. */
export function makerCostSat(route: MakerRoute, amount: number): { swap: number; network: number } {
  const sats = route.kind === 'pair' && !bitcoinEnd(route.rawFrom) ? amount * route.rate : amount;
  return { swap: Math.round(sats * route.feePercent / 100), network: route.minerFee };
}
/** "Min 77,500 · Max 1,221,989 sats". */
export function makerRouteRange(route: MakerRoute): string {
  const { min, max } = makerRouteAmount(route);
  const { unit, decimals } = makerRouteUnit(route);
  const text = (n: number) => (n / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `Min ${text(min)} · Max ${text(max)} ${unit}`;
}
/** A typed amount in its smallest unit, or null. */
export function makerRouteSats(typed: string, decimals = 0): number | null {
  const [, whole, fraction = ''] = /^(\d+)(?:\.(\d*))?$/.exec(typed.trim()) ?? [];
  if (!whole || fraction.length > decimals || (!decimals && typed.includes('.'))) return null;
  const sats = Number(whole + fraction.padEnd(decimals, '0'));
  return Number.isSafeInteger(sats) && sats > 0 ? sats : null;
}
/**
 * An estimate of the other side for `sats` on the Lightning side: what a submarine swap
 * costs, or what a reverse swap delivers, with the maker's percentage and on-chain fees.
 * The maker's own figures at creation are what binds.
 */
export function makerRouteOtherSide(route: MakerRoute, sats: number): { amount: number; unit: string; decimals: number } {
  if (isPairRoute(route)) {
    const { ticker, precision } = END_TICKER[route.rawTo];
    return { amount: pairOutput(route, sats) / 10 ** precision, unit: precision ? ticker : 'sats', decimals: precision ? 2 : 0 };
  }
  const other = route.kind === 'submarine' ? route.rawFrom : route.rawTo;
  const meta = END_TICKER[other] ?? { ticker: other, name: other, precision: 0 };
  const miner = bitcoinEnd(other) ? route.minerFee : 0;
  const smallest = route.kind === 'submarine'
    ? (sats / route.rate) * (1 + route.feePercent / 100) + miner
    : sats * route.rate * (1 - route.feePercent / 100) - miner;
  return {
    amount: Math.max(0, meta.precision ? smallest / 10 ** meta.precision : Math.round(smallest)),
    unit: meta.precision ? meta.ticker : 'sats', decimals: meta.precision ? 2 : 0,
  };
}

/** What the side opposite the asked one is in, like `makerRouteUnit`. */
export function makerRouteOtherUnit(route: MakerRoute): { unit: string; decimals: number } {
  const meta = END_TICKER[route.kind === 'submarine' ? route.rawFrom : route.rawTo];
  return meta?.precision ? { unit: meta.ticker, decimals: meta.precision } : { unit: 'sats', decimals: 0 };
}

/**
 * The amount to ask for so that the other side comes to `other` (smallest units): the least that
 * delivers it, or the most it can pay for. At least 1, which is under every route's minimum; null when no amount is enough.
 */
export function makerRouteAskedFor(route: MakerRoute, other: number): number | null {
  const { decimals } = makerRouteOtherUnit(route);
  const gives = (asked: number) => Math.round(makerRouteOtherSide(route, asked).amount * 10 ** decimals);
  let high = Math.max(1, makerRouteAmount(route).max);
  while (gives(high) < other) { high *= 2; if (!Number.isSafeInteger(high)) return null; }
  let low = 0; // gives(low) < other <= gives(high)
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (gives(middle) < other) low = middle; else high = middle;
  }
  if (makerRouteAmount(route).side === 'from' || gives(high) === other) return high;
  return Math.max(1, low);
}

export async function loadMakerCatalog(url: string, network: Network, fetcher: typeof fetch = fetch): Promise<MakerCatalog> {
  const root = makerRoot(url);
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const get = async (path: string, optional = false) => {
      const r = await fetcher(`${root}${path}`, { signal: controller.signal });
      if (!r.ok) { if (optional) return null; throw new Error(`Maker catalogue unavailable (${r.status}).`); }
      return r.json();
    };
    const [info, submarine, reverse, chain, card] = await Promise.all([get('/v2/info'), get('/v2/swap/submarine'), get('/v2/swap/reverse'), get('/v2/swap/chain'), get('/v1/card', true).catch(() => null)]);
    return parseMakerCatalog(root, network, info, { submarine, reverse, chain }, card);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (/abort/i.test(message) || (error instanceof Error && error.name === 'AbortError')) {
      throw new Error('The maker did not answer in time. Try again.', { cause: error });
    }
    throw error;
  } finally { clearTimeout(timer); }
}
/** Restricts the existing reviewed/journalled Send flow to the exact maker route. */
export function makerSendOffers(offers: PaymentOffer[], network: Network): PaymentOffer[] {
  return offers.filter(o => o.route.kind === 'swap' && o.route.sourceId === 'arkade' && o.route.providerId === 'arkade-intents' && o.route.to === `ln:${network}` && o.providerChoiceId === 'kaleidoswap');
}

/** Public UI receipt only; cryptographic recovery remains in the SDK's durable store. */
export function parseMakerReceiveReceipt(raw: string): import('./kaleidoPay/arkadeIntents').ArkadeLightningReceive {
  const r = JSON.parse(raw);
  if (!r || typeof r.rfqId !== 'string' || !r.rfqId || typeof r.invoice !== 'string' || !r.invoice || r.provider !== 'KaleidoSwap' ||
    !integer(r.amountSats) || !integer(r.payAmountSats) || r.payAmountSats < r.amountSats || !integer(r.expiresAt)) throw new Error('Invalid saved maker request');
  return r;
}
