import lightningPreviewCard from './arkadeLightningSolver.json';
/**
 * Arkade -> Lightning through Arkade Intents (RFQ solvers), as a KaleidoPay swap.
 *
 * Providers are the solvers the network's solver registry lists for the
 * `arkade:BTC -> lightning:BTC` corridor, plus the KaleidoSwap maker from its
 * own signed card; each is reached over its card's Nostr relays.
 *
 * Reviewing a payment never contacts a solver: a provider keeps one live quote
 * per invoice, and a quote shows it the invoice, so quotes are ESTIMATES priced
 * from each provider's published card (fee_bps / fee_flat, min / max). The one
 * binding RFQ goes to the provider the user chose, at execute time, through
 * Arkade's swap client (./arkadeSwapClient.ts), and is refused (nothing funded)
 * when it asks for more than the approved total. The `kaleidoswap/arkade` venue
 * is kept only to finish swaps made before the swap client.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  acceptLightningSend, arkadeSwapState, arkadeSwapSummaries, isSwapClientId, lightningReceivePhase, ProviderRefusedError, quoteLightningSend,
  receiveLightningIntoArkade, resumeArkadeSwaps, sentNothing,
  type ArkadeSwapClientOptions, type ArkadeSwapState, type LightningSendTerms,
} from './arkadeSwapClient';
import { decode as decodeBolt11Raw } from 'light-bolt11-decoder';
import type {
  ArkadeIntentsVenue, ArkadeSwapPhase, ArkadeSwapRecord, ArkadeSwapStore, ReconcileReport,
} from 'kaleidoswap/arkade';
import type { Wallet } from '@arkade-os/sdk';
import type { InvoiceFacts } from '@arkade-os/swap';
import type { RfqTransport } from '@arkade-os/swap/protocol';
import type { AccountQuoteOption, Network, PaymentResult, Preview, Quote, Route, SwapCapability } from './index';
import { PaymentNotSentError } from './errors';

export const ARKADE_SOLVER_REGISTRY = 'https://arkade-os.github.io/solver-registry';
export const ARKADE_INTENTS_SWAP_ID = 'arkade-intents';
const KALEIDOSWAP_PROVIDER = 'kaleidoswap';
const MARKETS_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;
/** How long an estimate is offered for; the binding quote is fetched at execute anyway. */
const QUOTE_TTL_S = 60;
/** The invoice must outlive the swap's funding window by at least this much. */
const INVOICE_MARGIN_S = 120;

// ---------------------------------------------------------------------------
// Lazy module loading. Static require strings so Metro bundles them; executed
// only when an Arkade swap is actually quoted, paid or recovered.
// ---------------------------------------------------------------------------
interface IntentsModules {
  venue: typeof import('kaleidoswap/arkade');
  protocol: typeof import('@arkade-os/swap/protocol');
}
let modules: IntentsModules | null = null;
function load(): IntentsModules {
  modules ??= {
    venue: require('kaleidoswap/arkade'),
    protocol: require('@arkade-os/swap/protocol'),
  };
  return modules;
}

// ---------------------------------------------------------------------------
// Persistent venue store (AsyncStorage). Records hold public data only: the
// signer and preimage are re-derived from the wallet.
// ---------------------------------------------------------------------------
const RECORD_PREFIX = 'kaleidopay-arkade-intents-record:';
export function createAsyncStorageArkadeSwapStore(prefix = RECORD_PREFIX): ArkadeSwapStore {
  const read = async (key: string): Promise<ArkadeSwapRecord | undefined> => {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return undefined;
    try { return JSON.parse(raw) as ArkadeSwapRecord; } catch { return undefined; }
  };
  return {
    async put(record) { await AsyncStorage.setItem(prefix + record.id, JSON.stringify(record)); },
    get: id => read(prefix + id),
    async listPending() {
      const keys = (await AsyncStorage.getAllKeys()).filter(k => k.startsWith(prefix));
      const records = await Promise.all(keys.map(read));
      return records.filter((r): r is ArkadeSwapRecord => !!r && (r.phase === 'prepared' || r.phase === 'funded'));
    },
  };
}
export const arkadeIntentsStore: ArkadeSwapStore = createAsyncStorageArkadeSwapStore();

// ---------------------------------------------------------------------------
// Providers and card-based estimates.
// ---------------------------------------------------------------------------
/** The subset of a solver market (card / registry entry) the estimate reads. */
export interface IntentsMarket {
  solver?: string;
  discovery_pubkey?: string;
  base_asset: { id: string };
  quote_asset: { id: string };
  base_corridor?: string;
  quote_corridor?: string;
  fee_bps: number;
  fee_flat?: string;
  min_base_amount: string; max_base_amount: string;
  min_quote_amount: string; max_quote_amount: string;
  transports?: { nostr?: { relays?: string[] } };
}
export interface IntentsProvider {
  id: string;
  name: string;
  detail: string;
  /** The provider's published market. Its `discovery_pubkey` is how the swap client is pointed at this provider. */
  market: IntentsMarket;
}

/** Where a market's side settles, when it is bitcoin. Cards name it in the asset id ("bolt11:mutinynet/slip44:1"); older ones say "btc" and keep the corridor apart. */
function bitcoinSide(id?: string, corridor?: string): string | null {
  const named = /^([a-z0-9]+):[^/]+\/slip44:[01]$/.exec(id ?? '')?.[1];
  if (named) return named === 'bolt11' ? 'lightning' : named;
  return id === 'btc' ? corridor ?? 'arkade' : null;
}
/** The market's Arkade (we give) and Lightning (solver pays) sides, when it is the BTC send corridor. */
function lightningSendSides(m: IntentsMarket): { ark: 'base' | 'quote'; ln: 'base' | 'quote' } | null {
  const base = bitcoinSide(m?.base_asset?.id, m?.base_corridor), quote = bitcoinSide(m?.quote_asset?.id, m?.quote_corridor);
  if (base === 'arkade' && quote === 'lightning') return { ark: 'base', ln: 'quote' };
  if (base === 'lightning' && quote === 'arkade') return { ark: 'quote', ln: 'base' };
  return null;
}
const bound = (m: IntentsMarket, side: 'base' | 'quote', which: 'min' | 'max') => {
  const v = Number(m[`${which}_${side}_amount` as keyof IntentsMarket]);
  return Number.isSafeInteger(v) && v >= 0 ? v : null;
};
export function isLightningSendMarket(m: IntentsMarket): boolean {
  const sides = lightningSendSides(m);
  return !!sides && (bound(m, sides.ln, 'max') ?? 0) > 0 && Number.isFinite(m.fee_bps) && m.fee_bps >= 0 && m.fee_bps < 10_000;
}

/**
 * What the provider's card says paying `amountSat` over Lightning should cost, in sats on
 * the Arkade side. The spread is applied to what we fund (conservative: from = to / (1 - bps)),
 * plus the flat fee. An estimate: the solver's RFQ quote is what binds.
 */
export function estimateLightningSend(m: IntentsMarket, amountSat: number): { feeSat: number } | { unavailable: string } {
  const sides = lightningSendSides(m);
  if (!sides || !isLightningSendMarket(m)) return { unavailable: 'This provider does not pay Lightning from Arkade.' };
  const flat = m.fee_flat === undefined ? 0 : Number(m.fee_flat);
  if (!Number.isSafeInteger(flat) || flat < 0) return { unavailable: 'This provider publishes no usable fee.' };
  const lnMin = bound(m, sides.ln, 'min'), lnMax = bound(m, sides.ln, 'max');
  if (lnMin === null || lnMax === null) return { unavailable: 'This provider publishes no usable limits.' };
  if (amountSat < lnMin) return { unavailable: `Below this provider's minimum of ${lnMin.toLocaleString('en-US')} sats.` };
  if (amountSat > lnMax) return { unavailable: `Above this provider's maximum of ${lnMax.toLocaleString('en-US')} sats.` };
  const feeSat = Math.ceil(amountSat * 10_000 / (10_000 - m.fee_bps)) - amountSat + flat;
  const arkMax = bound(m, sides.ark, 'max'), arkMin = bound(m, sides.ark, 'min');
  if (arkMax !== null && arkMax > 0 && amountSat + feeSat > arkMax) return { unavailable: `Above this provider's maximum of ${arkMax.toLocaleString('en-US')} sats.` };
  if (arkMin !== null && amountSat + feeSat < arkMin) return { unavailable: `Below this provider's minimum of ${arkMin.toLocaleString('en-US')} sats.` };
  return { feeSat };
}

/** A market whose solver can be paid over Lightning and pay out on Arkade. */
export function isLightningReceiveMarket(m: IntentsMarket): boolean {
  const sides = lightningSendSides(m);
  return !!sides && (bound(m, sides.ark, 'max') ?? 0) > 0 && Number.isFinite(m.fee_bps) && m.fee_bps >= 0 && m.fee_bps < 10_000;
}

/**
 * What the sender pays over Lightning for `amountSat` to land on Arkade, by the provider's
 * card: the spread on the Lightning side plus the flat fee. An estimate; the RFQ binds.
 */
export function estimateLightningReceive(m: IntentsMarket, amountSat: number): { payAmountSat: number } | { unavailable: string } {
  const sides = lightningSendSides(m);
  if (!sides || !isLightningReceiveMarket(m)) return { unavailable: 'This provider does not pay out on Arkade.' };
  const flat = m.fee_flat === undefined ? 0 : Number(m.fee_flat);
  if (!Number.isSafeInteger(flat) || flat < 0) return { unavailable: 'This provider publishes no usable fee.' };
  const arkMin = bound(m, sides.ark, 'min'), arkMax = bound(m, sides.ark, 'max');
  if (arkMin === null || arkMax === null) return { unavailable: 'This provider publishes no usable limits.' };
  if (amountSat < arkMin) return { unavailable: `Below this provider's minimum of ${arkMin.toLocaleString('en-US')} sats.` };
  if (amountSat > arkMax) return { unavailable: `Above this provider's maximum of ${arkMax.toLocaleString('en-US')} sats.` };
  const payAmountSat = Math.ceil(amountSat * 10_000 / (10_000 - m.fee_bps)) + flat;
  const lnMax = bound(m, sides.ln, 'max');
  if (lnMax !== null && lnMax > 0 && payAmountSat > lnMax) return { unavailable: `Above this provider's maximum of ${lnMax.toLocaleString('en-US')} sats.` };
  return { payAmountSat };
}

/** The KaleidoSwap maker's corridor root: its /v2 base without the /v2 (RN's URL has no settable pathname). */
export function makerCorridorRoot(makerUrl: string | null | undefined): string | null {
  const url = makerUrl?.trim().replace(/\/+$/, '');
  if (!url || /[?#]/.test(url) || !/^https?:\/\/[^/\s]+/i.test(url)) return null;
  if (/\/v2$/i.test(url)) return url.slice(0, -3);
  return /^https?:\/\/[^/\s]+$/i.test(url) ? url : null;
}

const SIGNET_MAKER_ROOT = 'https://maker.signet.kaleidoswap.com';

/** The build's partner key (EXPO_PUBLIC_KALEIDOSWAP_PARTNER_KEY), sent only to the default signet maker. */
export function makerPartnerKey(makerRoot: string | null, configured = process.env.EXPO_PUBLIC_KALEIDOSWAP_PARTNER_KEY): string | undefined {
  const key = configured?.trim();
  return key && makerRoot === SIGNET_MAKER_ROOT ? key : undefined;
}

/** `fetch` that attributes requests to `root` with the partner key; anything else passes through untouched. */
export function withPartnerKey(fetchImpl: typeof fetch, root: string, key: string | undefined): typeof fetch {
  if (!key) return fetchImpl;
  return ((input: any, init?: any) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input);
    if (url !== root && !url.startsWith(`${root}/`)) return fetchImpl(input, init);
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${key}`);
    return fetchImpl(input, { ...(init ?? {}), headers });
  }) as typeof fetch;
}

/** Solver-registry network name: the Ark server's own (`getInfo().network`) when known. */
export function registryNetwork(arkNetwork: string | undefined, network: Network): string {
  if (arkNetwork && ['bitcoin', 'signet', 'mutinynet', 'regtest'].includes(arkNetwork)) return arkNetwork;
  return network === 'mainnet' ? 'bitcoin' : network === 'testnet' ? 'signet' : network;
}

function timedFetch(fetchImpl: typeof fetch): typeof fetch {
  return ((input: any, init?: any) => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), FETCH_TIMEOUT_MS);
    return fetchImpl(input, { ...(init ?? {}), ...(controller ? { signal: controller.signal } : {}) })
      .finally(() => clearTimeout(timer));
  }) as typeof fetch;
}
const short = (key: string) => (key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key);

// ---------------------------------------------------------------------------
// BOLT11 facts the venue needs (its own decode; the venue takes facts, not a decoder).
// ---------------------------------------------------------------------------
export function invoiceFacts(invoice: string): InvoiceFacts {
  const raw = invoice.trim().replace(/^lightning:/i, '');
  const d: any = decodeBolt11Raw(raw);
  const sec = (n: string) => d.sections?.find((s: any) => s.name === n)?.value;
  const msat = Number(sec('amount'));
  const paymentHash = String(sec('payment_hash') ?? '').toLowerCase();
  const timestamp = Number(sec('timestamp'));
  const expiry = Number(d.expiry ?? sec('expiry') ?? 3600);
  if (!Number.isSafeInteger(msat) || msat <= 0) throw new Error('Arkade swaps can only pay Lightning invoices that state an amount.');
  if (msat % 1000 !== 0) throw new Error('The invoice amount is not a whole number of sats.');
  if (!/^[0-9a-f]{64}$/.test(paymentHash) || !Number.isSafeInteger(timestamp)) throw new Error('The Lightning invoice could not be read.');
  return { raw, paymentHash, amountSats: msat / 1000, expiresAt: timestamp + (Number.isSafeInteger(expiry) ? expiry : 3600) };
}

// ---------------------------------------------------------------------------
// Provider discovery, shared by Lightning sends and receives: the KaleidoSwap maker
// (over HTTP) first, then the solvers the registry lists (over Nostr).
// ---------------------------------------------------------------------------
interface ProviderSourceOptions {
  network: Network;
  arkNetwork: () => string | undefined;
  makerUrl?: string | null;
  registryUrl?: string;
  /** Already timed. */
  fetchImpl: typeof fetch;
}
type Listed = IntentsProvider | { id: string; name: string; unavailable: string };

function createProviderSource(opts: ProviderSourceOptions, accept: (m: IntentsMarket) => boolean, makerUnavailable: string) {
  const { network, fetchImpl } = opts;
  const makerRoot = makerCorridorRoot(opts.makerUrl);
  let cached: { at: number; key: string; list: IntentsProvider[] } | null = null;

  async function makerProvider(): Promise<Listed | null> {
    if (!makerRoot) return null;
    const name = 'KaleidoSwap';
    try {
      const res = await withPartnerKey(fetchImpl, makerRoot, makerPartnerKey(makerRoot))(`${makerRoot}/v1/card`, { method: 'GET' });
      const card = await res.json();
      const market = (Array.isArray(card?.markets) ? card.markets as IntentsMarket[] : []).find(accept);
      if (!res.ok || !market) return { id: KALEIDOSWAP_PROVIDER, name, unavailable: makerUnavailable };
      const discovery = typeof card.discovery_pubkey === 'string' ? card.discovery_pubkey : undefined;
      return {
        id: KALEIDOSWAP_PROVIDER, name, detail: 'KaleidoSwap maker',
        market: { ...market, discovery_pubkey: discovery },
      };
    } catch {
      return { id: KALEIDOSWAP_PROVIDER, name, unavailable: 'KaleidoSwap did not publish its fees, so no estimate is available.' };
    }
  }

  async function registryProviders(): Promise<IntentsProvider[]> {
    const { protocol } = load();
    // Official mainnet Lightning preview is deliberately absent from the registry.
    // Source: https://docs.arkadeos.com/intents/developer-preview#lightning-solver-card
    // Pinned 2026-10-13; review this signed card against the docs before releases.
    // Discovery validates its schema; binding RFQ terms remain checked before funding.
    const discoveryNetwork = registryNetwork(opts.arkNetwork(), network);
    const markets = await protocol.discoverMarkets({
      localCards: discoveryNetwork === 'bitcoin'
        ? [{ card: lightningPreviewCard, network: 'bitcoin', label: 'Arkade official Lightning preview' }]
        : [],
      network: registryNetwork(opts.arkNetwork(), network) as any,
      registryUrl: `${opts.registryUrl ?? ARKADE_SOLVER_REGISTRY}/${registryNetwork(opts.arkNetwork(), network)}.json`,
      fetchImpl,
    }) as unknown as IntentsMarket[];
    const out: IntentsProvider[] = [];
    for (const market of markets) {
      const key = market.discovery_pubkey?.toLowerCase();
      const relays = market.transports?.nostr?.relays?.filter(r => /^wss:\/\//i.test(r)) ?? [];
      if (!key || !/^[0-9a-f]{64}$/.test(key) || !relays.length || !accept(market)) continue;
      if (out.some(p => p.id === `solver:${key}`)) continue; // markets come ranked; keep the best per solver
      out.push({
        id: `solver:${key}`, name: key === lightningPreviewCard.discovery_pubkey ? 'Arkade Lightning · Beta' : market.solver ? `${market.solver}` : 'Arkade solver', detail: `Arkade Intents solver ${short(key)}`,
        market,
      });
    }
    return out;
  }

  return async function providers(): Promise<Listed[]> {
    const key = `${registryNetwork(opts.arkNetwork(), network)}|${makerRoot}`;
    if (cached && cached.key === key && Date.now() - cached.at < MARKETS_TTL_MS) return cached.list;
    const [maker, solvers] = await Promise.all([makerProvider(), registryProviders().catch(() => [] as IntentsProvider[])]);
    // The maker is reached over HTTP; drop its own registry listing so it isn't offered twice.
    const makerKey = maker && 'market' in maker ? maker.market.discovery_pubkey?.toLowerCase() : undefined;
    const list: Listed[] = [...(maker ? [maker] : []), ...solvers.filter(s => !makerKey || s.id !== `solver:${makerKey}`)];
    if (list.every(p => 'market' in p)) cached = { at: Date.now(), key, list: list as IntentsProvider[] };
    return list;
  };
}

// ---------------------------------------------------------------------------
// The swap half of the Arkade account.
// ---------------------------------------------------------------------------
export interface ArkadeIntentsOptions {
  sourceId: string;
  /** The source rail (e.g. 'ark'). */
  rail: string;
  network: Network;
  /** The connected Arkade SDK wallet (`ArkadeWdkAdapter.rawWallet`); throws or returns null when disconnected. */
  wallet: () => Wallet | null;
  arkServerUrl: () => string | undefined;
  /** The Ark server's network name (getInfo().network), for the solver registry. */
  arkNetwork: () => string | undefined;
  /** Fee for the Ark transaction that funds the lockup; null when unknown. */
  fundingFee: () => number | null;
  /** Spendable Arkade balance in sats; null when unreadable. */
  balance: () => Promise<number | null>;
  /** KaleidoSwap maker /v2 base URL (from the RGB network config), if configured. */
  makerUrl?: string | null;
  registryUrl?: string;
  store?: ArkadeSwapStore;
  fetchImpl?: typeof fetch;
}

interface Approval { providerId: string; facts: InvoiceFacts; terms: string; fundingFee: number; /** The binding total the user was shown. */ confirmedTotal?: number }
interface AttemptRef { rfqId: string; providerId: string; fundAmountSats: number; fundingTxid?: string }

export function resultOfPhase(phase: ArkadeSwapPhase | undefined, reference?: string): PaymentResult {
  switch (phase) {
    case 'settled': return { status: 'completed', reference };
    case 'refunded': return { status: 'failed', resolution: 'refunded', reference, detail: 'The swap was refunded to your Arkade wallet. The recipient was not paid.' };
    case 'cancelled': return { status: 'failed', reference, detail: 'The swap expired without funding. Nothing was sent.' };
    case 'failed': case 'needs_recovery': return { status: 'unknown', reference, detail: 'Funds need recovery. Keep this wallet available and check again; do not pay again.' };
    case 'prepared': case 'funded': return { status: 'pending', reference };
    default: return { status: 'unknown', reference };
  }
}

/** A send's state in the swap client, as a payment result. */
export function resultOfSwap(state: ArkadeSwapState | undefined, reference: string): PaymentResult {
  if (!state) return { status: 'unknown', reference };
  const returns = state.refundLocktime ? ` after ${new Date(state.refundLocktime * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}` : '';
  switch (state.outcome) {
    case 'paid': case 'claimed': case 'filled': return { status: 'completed', reference: state.fundingTxid ?? reference };
    case 'refunded': return { status: 'failed', resolution: 'refunded', reference, detail: 'The swap was refunded to your Arkade wallet. The recipient was not paid.' };
    case 'refunding': return { status: 'unknown', reference, detail: 'The recipient was not paid. Your sats are returning to your Arkade wallet.' };
    case 'cancelling': case 'cancelled': return { status: 'failed', reference, detail: 'The swap was cancelled. Nothing was sent.' };
    case 'needs_recovery': return { status: 'unknown', reference, detail: `Funds need recovery${state.blockedReason ? ` (${state.blockedReason})` : ''}. Keep this wallet available and check again; do not pay again.` };
    case 'failed': case 'lapsed':
      // Without a funding transaction nothing ever left the wallet.
      return state.fundingTxid
        ? { status: 'unknown', reference, detail: `The provider did not pay. Your sats return to your Arkade wallet${returns}; keep this wallet available.` }
        : { status: 'failed', reference, detail: 'The swap expired without funding. Nothing was sent.' };
    default: return { status: 'pending', reference }; // accepted, funding, funded, open
  }
}

export function createArkadeIntentsSwap(opts: ArkadeIntentsOptions) {
  const { network } = opts;
  const to = `ln:${network}`;
  const store = opts.store ?? arkadeIntentsStore;
  const fetchImpl = timedFetch(opts.fetchImpl ?? fetch);
  const providers = createProviderSource(
    { network, arkNetwork: opts.arkNetwork, makerUrl: opts.makerUrl, registryUrl: opts.registryUrl, fetchImpl },
    isLightningSendMarket, 'KaleidoSwap does not offer Arkade → Lightning right now.',
  );
  const approved = new WeakMap<Quote, Approval>();
  const attemptKey = (attemptId: string) => `kaleidopay-arkade-ln-${opts.sourceId}-${attemptId}`;

  function check(preview: Preview, route: Route): InvoiceFacts {
    if (route.kind !== 'swap' || route.to !== to || route.sourceId !== opts.sourceId || route.providerId !== ARKADE_INTENTS_SWAP_ID) {
      throw new Error('This account pays Lightning only through an Arkade Intents swap.');
    }
    if (!preview.code.invoice) throw new Error('Arkade swaps pay Lightning invoices (BOLT11), not offers.');
    const facts = invoiceFacts(preview.code.invoice);
    if (facts.amountSats !== preview.request.amountSat) throw new Error('The invoice asks for a different amount than this payment.');
    if (facts.expiresAt <= Math.floor(Date.now() / 1000) + INVOICE_MARGIN_S) {
      throw new PaymentNotSentError('The Lightning invoice has expired or expires too soon. Ask for a fresh invoice.', 'replace-invoice');
    }
    return facts;
  }
  const terms = (preview: Preview, route: Route) => JSON.stringify({ request: preview.request, invoice: preview.code.invoice, route });

  async function quoteOptions(preview: Preview, route: Route): Promise<AccountQuoteOption[]> {
    const facts = check(preview, route);
    const fundingFee = opts.fundingFee();
    const [list, balance, refused] = await Promise.all([providers(), opts.balance().catch(() => null), unsupportedProviders()]);
    if (!list.length) throw new Error('No Arkade swap provider pays Lightning on this network right now.');
    const now = Math.floor(Date.now() / 1000);
    if (facts.expiresAt <= now + INVOICE_MARGIN_S) {
      throw new PaymentNotSentError('The Lightning invoice has expired or expires too soon. Ask for a fresh invoice.', 'replace-invoice');
    }
    const expiresAt = Math.min(now + QUOTE_TTL_S, facts.expiresAt - INVOICE_MARGIN_S);
    return list.map(p => {
      const option: AccountQuoteOption = { id: p.id, name: p.name, detail: 'detail' in p ? p.detail : undefined };
      if (!('market' in p)) { option.unavailable = p.unavailable; return option; }
      if (refused.has(providerKey(p))) { option.unavailable = `${p.name} does not support this kind of swap yet.`; return option; }
      if (fundingFee === null) { option.unavailable = 'Arkade did not report its transaction fee, so a complete quote is not available.'; return option; }
      const estimate = estimateLightningSend(p.market, preview.request.amountSat);
      if ('unavailable' in estimate) { option.unavailable = estimate.unavailable; return option; }
      const feeSat = estimate.feeSat + fundingFee;
      const totalSat = preview.request.amountSat + feeSat;
      if (balance === null) { option.unavailable = 'Could not read your Arkade balance.'; return option; }
      if (totalSat > balance) { option.unavailable = `Insufficient Arkade balance (${totalSat.toLocaleString('en-US')} sats needed).`; return option; }
      option.detail = `${p.detail} · estimated from the provider's published fee; the final price is confirmed before paying and never exceeds this total`;
      option.quote = { recipientSat: preview.request.amountSat, feeSat, totalSat, expiresAt, estimatedSeconds: 30 };
      approved.set(option.quote, { providerId: p.id, facts, terms: terms(preview, route), fundingFee });
      return option;
    });
  }

  const clientOptions = (wallet: Wallet) => swapClientOptions({
    wallet, network, arkNetwork: opts.arkNetwork(), makerUrl: opts.makerUrl, fetchImpl: opts.fetchImpl,
  });

  /** One reconcile pass over every stored swap; the transport is never used by reconcile. */
  let recovery: { venue: ArkadeIntentsVenue; wallet: Wallet } | null = null;
  function recoveryVenue(): ArkadeIntentsVenue | null {
    let wallet: Wallet | null;
    try { wallet = opts.wallet(); } catch { return null; }
    const arkServerUrl = opts.arkServerUrl();
    if (!wallet || !arkServerUrl) return null;
    const current = recovery as { venue: ArkadeIntentsVenue; wallet: Wallet } | null;
    if (current && current.wallet === wallet) return current.venue;
    const venue = new (load().venue.ArkadeIntentsVenue)({ wallet, arkServerUrl, store, transport: idleTransport });
    recovery = { wallet, venue };
    return venue;
  }
  let reconciling: Promise<ReconcileReport | null> | null = null;
  function reconcile(): Promise<ReconcileReport | null> {
    reconciling ??= (async () => {
      const venue = recoveryVenue();
      // Receives made through Arkade's swap client resume there; the venue keeps earlier swaps.
      let wallet: Wallet | null = null;
      try { wallet = opts.wallet(); } catch { /* not connected */ }
      if (wallet) void clientOptions(wallet).then(resumeArkadeSwaps).catch(() => undefined);
      return venue ? venue.reconcile() : null;
    })().catch(() => null).finally(() => { reconciling = null; });
    return reconciling;
  }

  /** Binding prices already asked for, by invoice: a provider gives one price per invoice at a time. */
  const held = new Map<string, { key: string; terms: LightningSendTerms }>();

  async function bind(client: ArkadeSwapClientOptions, provider: IntentsProvider, facts: InvoiceFacts): Promise<LightningSendTerms> {
    const key = providerKey(provider);
    if (!key) throw new PaymentNotSentError(`${provider.name} cannot be reached for this swap. Choose another way to pay.`);
    const kept = held.get(facts.raw);
    if (kept?.key === key && kept.terms.expiresAt > Math.floor(Date.now() / 1000) + 5) return kept.terms;
    // The one binding RFQ. Nothing is stored or funded by it.
    let binding: LightningSendTerms;
    try { binding = await quoteLightningSend(client, facts.raw, key); }
    catch (error) {
      const message = error instanceof Error ? error.message : 'no answer';
      if (error instanceof ProviderRefusedError && error.kind === 'protocol') {
        await rememberUnsupported(key);
        throw new PaymentNotSentError(`${provider.name} does not support this kind of swap yet. Choose another provider. Nothing was sent.`, 'retry-price');
      }
      if (error instanceof ProviderRefusedError && error.kind === 'conflict') {
        throw new PaymentNotSentError(`${provider.name} already holds a price for this invoice. Wait a few minutes or ask for a fresh invoice. Nothing was sent.`);
      }
      if (message.includes('invoice_cltv_too_large') || /invoice cltv too large/i.test(message)) {
        throw new PaymentNotSentError('This Lightning invoice requires a longer payment window than the provider supports. Ask for a different invoice or choose another provider. Nothing was sent.');
      }
      if (/invoice(?:[ _-]has)?[ _-]expired|expired[ _-]invoice/i.test(message)) {
        throw new PaymentNotSentError('The provider reported that this Lightning invoice expired. Ask for a fresh invoice.', 'replace-invoice');
      }
      if (/(?:quote|price)(?:[ _-]has)?[ _-]expired|expired[ _-](?:quote|price)/i.test(message)) {
        throw new PaymentNotSentError('The provider price expired before paying. Refresh the price to try again.', 'retry-price');
      }
      throw new PaymentNotSentError(`${provider.name} did not give a usable quote (${message}). Choose another way to pay.`);
    }
    held.set(facts.raw, { key, terms: binding });
    return binding;
  }

  /** The provider's binding price for an approved quote, in sats, held until it is paid or expires. */
  async function confirm(preview: Preview, route: Route, quote: Quote): Promise<number> {
    const approval = approved.get(quote);
    const wallet = opts.wallet();
    if (!approval || approval.terms !== terms(preview, route)) throw new Error('Refresh the price to continue.');
    if (!wallet) throw new Error('Arkade is not connected.');
    const provider = (await providers()).find(p => p.id === approval.providerId);
    if (!provider || !('market' in provider)) throw new Error('That swap provider is no longer available.');
    const total = (await bind(await clientOptions(wallet), provider, check(preview, route))).giveSats + approval.fundingFee;
    if (total > quote.totalSat!) throw new Error(`${provider.name} now asks ${total.toLocaleString('en-US')} sats, more than its published price.`);
    approval.confirmedTotal = total;
    return total;
  }

  const executions = new Map<string, Promise<PaymentResult>>();
  function execute(preview: Preview, route: Route, quote: Quote, attemptId: string): Promise<PaymentResult> {
    const current = executions.get(attemptId);
    if (current) return current;
    const task = executeOnce(preview, route, quote, attemptId).finally(() => executions.delete(attemptId));
    executions.set(attemptId, task);
    return task;
  }
  async function executeOnce(preview: Preview, route: Route, quote: Quote, attemptId: string): Promise<PaymentResult> {
    const prior = await AsyncStorage.getItem(attemptKey(attemptId));
    if (prior) return status(attemptId); // never fund an attempt twice
    let approval: Approval, facts: InvoiceFacts, provider: IntentsProvider, wallet: Wallet | null, arkServerUrl: string;
    try {
      approval = approved.get(quote)!;
      if (!approval || approval.terms !== terms(preview, route)) {
        throw new PaymentNotSentError('Review the payment again to get a fresh quote.', 'retry-price');
      }
      // Consume before the first provider await: two attempt IDs cannot reuse one approval.
      approved.delete(quote);
      facts = check(preview, route);
      if (quote.expiresAt <= Math.floor(Date.now() / 1000)) {
        throw new PaymentNotSentError('The Arkade price expired. Refresh the price before paying.', 'retry-price');
      }
      const listed = (await providers()).find(p => p.id === approval.providerId);
      if (!listed || !('market' in listed)) throw new Error('That swap provider is no longer available. Choose another way to pay.');
      provider = listed;
      wallet = opts.wallet();
      arkServerUrl = opts.arkServerUrl()!;
      if (!wallet || !arkServerUrl) throw new Error('Arkade is not connected.');
    } catch (error) {
      if (error instanceof PaymentNotSentError) throw error;
      throw new PaymentNotSentError(error instanceof Error ? error.message : 'Review the payment again.');
    }
    approved.delete(quote);

    const client = await clientOptions(wallet);
    const binding = await bind(client, provider, facts);
    held.delete(facts.raw);
    const spend = binding.giveSats + approval.fundingFee;
    if (binding.takeSats !== quote.recipientSat || binding.giveSats < binding.takeSats) {
      throw new PaymentNotSentError('The provider quoted a different payment. Nothing was sent.');
    }
    if (spend > quote.totalSat!) {
      throw new PaymentNotSentError(`${provider.name} now asks ${spend.toLocaleString('en-US')} sats, more than the ${quote.totalSat!.toLocaleString('en-US')} you approved. Nothing was sent.`);
    }
    if (approval.confirmedTotal !== undefined && spend > approval.confirmedTotal) {
      throw new PaymentNotSentError(`The price went up to ${spend.toLocaleString('en-US')} sats from the ${approval.confirmedTotal.toLocaleString('en-US')} you approved. Refresh the price to try again. Nothing was sent.`, 'retry-price');
    }
    const checkFundingDeadline = () => {
      const now = Math.floor(Date.now() / 1000);
      if (facts.expiresAt <= now + INVOICE_MARGIN_S) {
        throw new PaymentNotSentError('The Lightning invoice has expired or expires too soon. Ask for a fresh invoice.', 'replace-invoice');
      }
      // The estimate was valid when authorized. The binding quote now owns the funding deadline.
      if (binding.expiresAt <= now + 5) {
        throw new PaymentNotSentError('The Arkade price expired before paying. Refresh the price to try again.', 'retry-price');
      }
    };
    checkFundingDeadline();
    const balance = await opts.balance().catch(() => null);
    if (balance === null || spend > balance) throw new PaymentNotSentError('Insufficient Arkade balance. Nothing was sent.');
    checkFundingDeadline();

    // Recovery data first: link this attempt to the swap the client is about to store.
    const ref: AttemptRef = { rfqId: binding.swapId, providerId: provider.id, fundAmountSats: binding.giveSats };
    await AsyncStorage.setItem(attemptKey(attemptId), JSON.stringify(ref));
    // Accepting stores the swap and its secrets, then funds the lockup. Past the client's own
    // refusals a failure may have moved funds: it is not "not sent".
    let accepted: ArkadeSwapState;
    try { accepted = await acceptLightningSend(client, binding); }
    catch (error) {
      if (sentNothing(error)) {
        await AsyncStorage.removeItem(attemptKey(attemptId));
        const name = (error as { name?: string }).name;
        throw new PaymentNotSentError(name === 'InsufficientFunds' ? 'Insufficient Arkade balance. Nothing was sent.'
          : name === 'QuoteExpired' ? 'The Arkade price expired before paying. Refresh the price to try again.'
            : `The swap could not start (${error instanceof Error ? error.message : 'unknown error'}). Nothing was sent.`,
        name === 'QuoteExpired' ? 'retry-price' : undefined);
      }
      return { status: 'unknown', reference: binding.swapId, detail: 'The payment could not be confirmed. Do not pay again until this one is resolved.' };
    }
    if (accepted.fundingTxid) await AsyncStorage.setItem(attemptKey(attemptId), JSON.stringify({ ...ref, fundingTxid: accepted.fundingTxid }));
    return resultOfSwap(accepted, binding.swapId);
  }

  async function status(attemptId: string): Promise<PaymentResult> {
    const raw = await AsyncStorage.getItem(attemptKey(attemptId));
    if (!raw) return { status: 'unknown' };
    let ref: AttemptRef;
    try { ref = JSON.parse(raw); } catch { return { status: 'unknown' }; }
    if (isSwapClientId(ref.rfqId)) {
      let wallet: Wallet | null = null;
      try { wallet = opts.wallet(); } catch { /* not connected */ }
      if (!wallet) return { status: 'unknown', reference: ref.rfqId };
      const state = await clientOptions(wallet).then(o => arkadeSwapState(o, ref.rfqId)).catch(() => undefined);
      return resultOfSwap(state, ref.rfqId);
    }
    let record = await store.get(ref.rfqId);
    if (record && (record.phase === 'prepared' || record.phase === 'funded')) {
      await reconcile();
      record = await store.get(ref.rfqId);
    }
    if (!record) return { status: 'unknown', reference: ref.rfqId };
    // Funded but not yet notified reads as prepared; with a funding txid it is in flight.
    if (record.phase === 'prepared' && !ref.fundingTxid) return { status: 'unknown', reference: ref.rfqId };
    return resultOfPhase(record.phase, ['settled', 'refunded'].includes(record.phase) ? record.resolvedTxid ?? ref.rfqId : ref.rfqId);
  }

  const swaps: SwapCapability[] = [{ id: ARKADE_INTENTS_SWAP_ID, from: opts.rail, to, network }];
  return {
    swaps,
    providerNames: { [ARKADE_INTENTS_SWAP_ID]: 'Arkade Intents (Lightning)' },
    quoteOptions,
    confirm,
    execute,
    status,
    /** Runs one reconcile pass over stored swaps (claims, refunds, cancellations). Never pays. */
    recover: reconcile,
  };
}

/** Reconcile never negotiates, so the recovery venue gets a transport that refuses to. */
const idleTransport: RfqTransport = {
  requestQuote: async () => { throw new Error('recovery venue does not quote'); },
  status: async () => null,
  close: async () => undefined,
};

// ---------------------------------------------------------------------------
// Lightning -> Arkade: receive a Lightning payment into Arkade. A provider's hold
// invoice is shown to the sender; once it is paid the provider locks the sats on
// Arkade and the wallet claims them (revealing the preimage settles the invoice).
// ---------------------------------------------------------------------------
export interface ArkadeLightningReceiveOptions {
  /** Explicit route selection must never fall back to another provider. */
  providerId?: string;
  network: Network;
  /** The connected Arkade SDK wallet (`ArkadeWdkAdapter.rawWallet`). */
  wallet: Wallet;
  arkServerUrl: string;
  /** The Ark server's network name (getInfo().network), for the solver registry. */
  arkNetwork?: string;
  makerUrl?: string | null;
  registryUrl?: string;
  store?: ArkadeSwapStore;
  fetchImpl?: typeof fetch;
}

export interface ArkadeLightningReceive {
  rfqId: string;
  /** The invoice the sender pays. */
  invoice: string;
  /** What lands on Arkade, sats. */
  amountSats: number;
  /** What the sender pays, sats (amount plus the provider's fee). */
  payAmountSats: number;
  provider: string;
  /** Invoice expiry, unix seconds. */
  expiresAt: number;
}

// One provider source per network and maker, so its market cache survives between
// receives (each amount change asks for a new invoice).
const receiveSources = new Map<string, ReturnType<typeof createProviderSource>>();
function receiveProviders(opts: ArkadeLightningReceiveOptions) {
  const key = [opts.network, opts.arkNetwork, opts.makerUrl, opts.registryUrl].join('|');
  // An injected fetch (tests) gets a source of its own.
  let source = opts.fetchImpl ? undefined : receiveSources.get(key);
  if (!source) {
    const fetchImpl = timedFetch(opts.fetchImpl ?? fetch);
    source = createProviderSource(
      { network: opts.network, arkNetwork: () => opts.arkNetwork, makerUrl: opts.makerUrl, registryUrl: opts.registryUrl, fetchImpl },
      isLightningReceiveMarket, 'KaleidoSwap does not offer Lightning → Arkade right now.',
    );
    if (!opts.fetchImpl) receiveSources.set(key, source);
  }
  return source;
}

// The KaleidoSwap maker's signed solver card, which lets the swap client ask it too.
const makerCards = new Map<string, Promise<unknown>>();
function makerCard(makerRoot: string | null, fetchImpl?: typeof fetch): Promise<unknown> {
  if (!makerRoot) return Promise.resolve(undefined);
  const read = () => withPartnerKey(timedFetch(fetchImpl ?? fetch), makerRoot, makerPartnerKey(makerRoot))(`${makerRoot}/v1/card`, { method: 'GET' })
    .then(async res => (res.ok ? await res.json() : undefined)).catch(() => undefined);
  if (fetchImpl) return read(); // an injected fetch (tests) is never cached
  let card = makerCards.get(makerRoot);
  if (!card) {
    card = read();
    makerCards.set(makerRoot, card);
    void card.then(value => { if (!value) makerCards.delete(makerRoot); }); // ask again next time
  }
  return card;
}

async function swapClientOptions(
  opts: Pick<ArkadeLightningReceiveOptions, 'wallet' | 'network' | 'arkNetwork' | 'makerUrl' | 'fetchImpl'>,
): Promise<ArkadeSwapClientOptions> {
  const card = await makerCard(makerCorridorRoot(opts.makerUrl), opts.fetchImpl);
  return { wallet: opts.wallet, network: registryNetwork(opts.arkNetwork, opts.network), ...(card ? { makerCard: card } : {}), fetchImpl: opts.fetchImpl };
}

/** The Lightning swaps behind this wallet's Arkade history, for naming its rows. */
export async function arkadeSwapHistory(
  opts: Pick<ArkadeLightningReceiveOptions, 'wallet' | 'network' | 'arkNetwork' | 'makerUrl' | 'fetchImpl'>,
): Promise<Awaited<ReturnType<typeof arkadeSwapSummaries>>> {
  return arkadeSwapSummaries(await swapClientOptions(opts));
}

const providerKey = (provider: IntentsProvider): string => provider.market.discovery_pubkey?.toLowerCase() ?? '';

// Providers that answered that they do not speak the swap client's contract, so a payment is
// not offered through one of them again right away. Kept for this run of the app only: a
// provider wrongly remembered would lose the user Lightning from Arkade, so nothing is stored.
const UNSUPPORTED_KEY = 'kaleidopay-arkade-unsupported-providers';
let unsupported: Set<string> | null = null;
async function unsupportedProviders(): Promise<Set<string>> {
  if (!unsupported) {
    unsupported = new Set();
    // Earlier builds stored this list for a day and filled it too easily: drop what they left.
    void AsyncStorage.removeItem(UNSUPPORTED_KEY).catch(() => undefined);
  }
  return new Set(unsupported);
}
async function rememberUnsupported(key: string): Promise<void> {
  await unsupportedProviders();
  unsupported!.add(key);
}
/** Test seam: forget which providers refused. */
export function forgetUnsupportedProviders(): void { unsupported = null; }

/** What the cheapest provider's card says a Lightning payment into Arkade costs its sender, in sats. An estimate. */
export async function estimateArkadeLightningReceive(opts: ArkadeLightningReceiveOptions, amountSats: number): Promise<number> {
  const listed = (await receiveProviders(opts)()).map(p => ('market' in p ? estimateLightningReceive(p.market, amountSats) : p));
  const prices = listed.flatMap(e => ('payAmountSat' in e ? [e.payAmountSat] : []));
  if (prices.length) return Math.min(...prices);
  throw new Error(listed.flatMap(e => ('unavailable' in e ? [e.unavailable] : []))[0] ?? 'No swap provider receives Lightning into Arkade right now.');
}

/**
 * Ask for a Lightning invoice that pays `amountSats` into this Arkade wallet, through
 * Arkade's swap client. Without a chosen provider the client asks the solvers in its own
 * order (the KaleidoSwap maker among them) and moves on when one refuses; with one, only
 * that provider is asked. Nothing is spent by the wallet.
 */
export async function createArkadeLightningReceive(opts: ArkadeLightningReceiveOptions, amountSats: number): Promise<ArkadeLightningReceive> {
  if (!Number.isSafeInteger(amountSats) || amountSats <= 0) throw new Error('Set an amount: Lightning into Arkade needs one.');
  if (!opts.wallet || !opts.arkServerUrl) throw new Error('Arkade is not connected.');
  let chosen: IntentsProvider | undefined;
  if (opts.providerId) {
    // Explicit route selection must never fall back to another provider.
    const listed = (await receiveProviders(opts)()).find(p => p.id === opts.providerId);
    if (!listed) throw new Error('No swap provider receives Lightning into Arkade on this network right now.');
    if (!('market' in listed)) throw new Error(`${listed.name}: ${listed.unavailable}`);
    const estimate = estimateLightningReceive(listed.market, amountSats);
    if ('unavailable' in estimate) throw new Error(`${listed.name}: ${estimate.unavailable}`);
    if (!providerKey(listed)) throw new Error(`${listed.name} cannot be reached for this swap.`);
    chosen = listed;
  }
  try {
    const receive = await receiveLightningIntoArkade(await swapClientOptions(opts), amountSats, chosen ? providerKey(chosen) : undefined);
    return {
      rfqId: receive.id, invoice: receive.invoice, amountSats, payAmountSats: receive.payAmountSats,
      provider: chosen?.name ?? receive.provider, expiresAt: receive.expiresAt,
    };
  } catch (error) {
    if (chosen && error instanceof ProviderRefusedError) throw new Error(`${chosen.name}: ${error.message}`, { cause: error });
    throw error;
  }
}

interface ClaimContext { venue: ArkadeIntentsVenue; flight?: Promise<ArkadeSwapPhase | undefined> }
const claimVenues = new WeakMap<object, Map<ArkadeSwapStore, Map<string, ClaimContext>>>();
/** One idempotent recovery pass, scoped to this wallet, store, server and receipt. */
export async function claimArkadeLightningReceive(
  wallet: Wallet, arkServerUrl: string, rfqId: string, store: ArkadeSwapStore = arkadeIntentsStore,
): Promise<ArkadeSwapPhase | undefined> {
  if (!wallet || !arkServerUrl) return undefined;
  if (isSwapClientId(rfqId)) return lightningReceivePhase(wallet, rfqId);
  let stores = claimVenues.get(wallet);
  if (!stores) { stores = new Map(); claimVenues.set(wallet, stores); }
  let contexts = stores.get(store);
  if (!contexts) { contexts = new Map(); stores.set(store, contexts); }
  const key = JSON.stringify([arkServerUrl, rfqId]);
  let context = contexts.get(key);
  if (!context) {
    // Do not reconcile unrelated wallets' records in the shared AsyncStorage store.
    const scoped: ArkadeSwapStore = {
      put: record => store.put(record), get: id => id === rfqId ? store.get(id) : Promise.resolve(undefined),
      listPending: async () => (await store.listPending()).filter(record => record.id === rfqId),
    };
    context = { venue: new (load().venue.ArkadeIntentsVenue)({ wallet, arkServerUrl, store: scoped, transport: idleTransport }) };
    contexts.set(key, context);
  }
  const current = context;
  current.flight ??= (async () => {
    const before = await store.get(rfqId);
    if (!before) return undefined;
    if (['settled', 'cancelled', 'refunded', 'failed'].includes(before.phase)) return before.phase;
    // Migrate existing prepared receipts too, before the SDK's expiry fast path.
    if (before.phase === 'prepared' && before.invoice) {
      const invoiceExpiry = invoiceFacts(before.invoice).expiresAt;
      if (invoiceExpiry > (before.invoiceExpiresAt ?? 0)) await store.put({ ...before, invoiceExpiresAt: invoiceExpiry });
    }
    // claimReceive alone does not run the prepared-record expiry/grace check.
    await current.venue.reconcile();
    const after = await store.get(rfqId);
    if (!after || ['settled', 'cancelled', 'refunded', 'failed'].includes(after.phase)) return after?.phase;
    return (await current.venue.claimReceive(rfqId, { waitSeconds: 0 }))?.phase;
  })().finally(() => { current.flight = undefined; });
  return current.flight;
}
