/**
 * Lightning in and out of Arkade through Arkade's swap client (`@arkade-os/swap`).
 *
 * The client discovers the solvers, negotiates a binding quote, keeps the swap's
 * record and secrets in its repository before any value moves, funds the lockup
 * for a send, claims the solver's lockup for a receive, and refunds a send the
 * solver never paid. This module gives it the wallet's own database and the
 * provider cards the app trusts, and reads its swaps back in the app's terms.
 */
import type { Wallet } from '@arkade-os/sdk';
import type { AssetSwapRepository, Outcome, SwapClient } from '@arkade-os/swap';
import type { ArkadeSwapPhase } from 'kaleidoswap/arkade';
import lightningPreviewCard from './arkadeLightningSolver.json';
import { arkadeSqlExecutorOf } from '../protocols/arkadeStorage';

/** The parts of `@arkade-os/swap` used here; injected in tests. */
export interface ArkadeSwapModule {
  createSwapClient(config: Record<string, unknown>): SwapClient;
  IndexedDbAssetSwapRepository?: new () => AssetSwapRepository;
}

export interface ArkadeSwapClientOptions {
  wallet: Wallet;
  /** The solver registry's name for the wallet's network: 'bitcoin', 'mutinynet', 'signet', 'regtest'. */
  network: string;
  /** The KaleidoSwap maker's signed solver card, when it publishes one. */
  makerCard?: unknown;
  fetchImpl?: typeof fetch;
  /** Test seams. */
  swap?: ArkadeSwapModule;
  repository?: AssetSwapRepository;
}

export interface LightningReceiveSwap {
  id: string;
  invoice: string;
  amountSats: number;
  payAmountSats: number;
  provider: string;
  expiresAt: number;
}

/** A binding quote for paying an invoice, not yet accepted. Nothing is stored or funded. */
export interface LightningSendTerms {
  /** The id the swap will have once accepted. */
  swapId: string;
  /** What leaves the wallet into the lockup, fee included. */
  giveSats: number;
  /** What the recipient gets. */
  takeSats: number;
  /** Unix seconds after which the quote cannot be accepted. */
  expiresAt: number;
  /** Unix seconds after which an unpaid lockup comes back to the wallet. */
  refundLocktime?: number;
  /** The client's own quote, handed back to `acceptLightningSend`. */
  quote: unknown;
}

export interface ArkadeSwapState {
  outcome: Outcome;
  fundingTxid?: string;
  refundLocktime?: number;
  failure?: string;
  blockedReason?: string;
}

/** Ids this client issues, as opposed to the earlier venue's bare RFQ ids. */
export const isSwapClientId = (id: string): boolean => id.startsWith('rfq:');

/** The most a provider may add to a receive before the invoice is refused: 2% plus 100 sats. */
export const receiveFeeCeilingSats = (amountSats: number): number => Math.ceil(amountSats * 0.02) + 100;

/**
 * Where the client keeps its swaps: the wallet's own SQLite database on a
 * phone, IndexedDB in the browser preview. Never memory: a swap whose secret is
 * lost on restart is money that cannot be claimed or refunded.
 */
function repositoryFor(wallet: Wallet, swap: ArkadeSwapModule): AssetSwapRepository | null {
  const executor = arkadeSqlExecutorOf((wallet as { walletRepository?: unknown }).walletRepository);
  if (executor) {
    const { SQLiteAssetSwapRepository } = require('@arkade-os/swap/repositories/sqlite');
    return new SQLiteAssetSwapRepository(executor);
  }
  if (typeof indexedDB !== 'undefined' && swap.IndexedDbAssetSwapRepository) return new swap.IndexedDbAssetSwapRepository();
  return null;
}

const clients = new WeakMap<object, SwapClient>();

/** The wallet's one swap client. Creating it also resumes swaps left unfinished by an earlier run. */
export function arkadeSwapClient(opts: ArkadeSwapClientOptions): SwapClient {
  const existing = clients.get(opts.wallet);
  if (existing) return existing;
  const swap = opts.swap ?? (require('@arkade-os/swap') as ArkadeSwapModule);
  const repository = opts.repository ?? repositoryFor(opts.wallet, swap);
  if (!repository) throw new Error('Lightning through Arkade needs the wallet database, which is not available on this device.');
  const localCards = [
    // Official mainnet Lightning preview is deliberately absent from the registry.
    // Source: https://docs.arkadeos.com/intents/developer-preview#lightning-solver-card
    ...(opts.network === 'bitcoin' ? [{ card: lightningPreviewCard, network: 'bitcoin', label: 'Arkade official Lightning preview' }] : []),
    ...(opts.makerCard ? [{ card: opts.makerCard, network: opts.network, label: 'KaleidoSwap' }] : []),
  ];
  const client = swap.createSwapClient({
    wallet: opts.wallet,
    repository,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(localCards.length ? { discovery: { localCards } } : {}),
  });
  clients.set(opts.wallet, client);
  // An unreadable repository rejects `ready`; the next call then reports it instead of an unhandled rejection here.
  void client.ready.catch(() => undefined);
  return client;
}

const sats = (value: unknown, what: string): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`The swap provider returned an invalid ${what}.`);
  return n;
};

const keyOf = (candidate: any): string => String(candidate?.card?.discovery_pubkey ?? '').toLowerCase();

/** The client's id for the solver whose card carries `providerKey`, among those that serve `input`. */
async function solverIdFor(client: SwapClient, input: Record<string, unknown>, providerKey: string): Promise<string> {
  const candidates: any[] = await (client as any).candidates(input);
  const found = candidates.find(candidate => keyOf(candidate) === providerKey.toLowerCase());
  if (!found) throw new ProviderRefusedError('route', 'This provider does not offer this swap right now.');
  return String(found.solverId);
}

/** Why a provider gave no quote, in the words of the app. Thrown before anything is stored or funded. */
export class ProviderRefusedError extends Error {
  readonly name = 'ProviderRefusedError';
  constructor(
    /** 'protocol': the provider does not speak this swap contract. 'conflict': it already holds a quote for this invoice. */
    readonly kind: 'protocol' | 'conflict' | 'route' | 'other',
    message: string,
  ) { super(message); }
}

function refusalOf(error: unknown): ProviderRefusedError | null {
  if (error instanceof ProviderRefusedError) return error;
  const e = error as { name?: string; reason?: string; errorCode?: string; message?: string } | null;
  if (e?.name !== 'SwapRefusal') return null;
  // `unsupported_payload` alone means the provider could not read the request, which is how one
  // that lacks the swap contract answers (the client's own version fallback reads it the same way).
  // With an error code it is a refusal of this one request: an invoice it cannot pay, a window too long.
  if (e.reason === 'unsupported_payload' && !e.errorCode) return new ProviderRefusedError('protocol', 'This provider does not support this kind of swap yet.');
  if (e.reason === 'quote_conflict') return new ProviderRefusedError('conflict', 'This provider already holds a price for this invoice. Wait a few minutes, or ask for a fresh invoice.');
  const why = e.errorCode ?? e.reason;
  return new ProviderRefusedError('other', why ? `The provider refused: ${why.replace(/_/g, ' ')}.` : e.message ?? 'The provider refused.');
}

/** True for the client's own refusals, all thrown before any value moves. */
export function sentNothing(error: unknown): boolean {
  if (error instanceof ProviderRefusedError) return true;
  const name = (error as { name?: string } | null)?.name ?? '';
  return ['AmbiguousDestination', 'UnsupportedRoute', 'DiscoverySnapshotUnavailable', 'AmountMismatch', 'AmountEncodingUnsupported',
    'QuoteVerificationFailed', 'SwapRefusal', 'QuoteExpired', 'MaxFeeExceeded', 'InsufficientFunds', 'AcceptConflict', 'InconsistentRoute',
    'OperatorUnreachable', 'MissingCorridorDep', 'SolverUnavailable', 'SolverResponseInvalid', 'SolverRoutesUnavailable'].includes(name);
}

function receiveOf(swap: any, amountSats: number): LightningReceiveSwap {
  const invoice = swap?.artifact?.kind === 'invoice' ? String(swap.artifact.bolt11 ?? '') : '';
  if (!invoice) throw new Error('The swap provider did not return a Lightning invoice.');
  const lands = sats(swap.take?.amount, 'amount');
  const pays = sats(swap.give?.amount, 'amount');
  if (lands !== amountSats) throw new Error('The swap provider quoted a different amount.');
  if (pays < lands || pays - lands > receiveFeeCeilingSats(amountSats)) {
    throw new Error(`The swap provider asks for ${(pays - lands).toLocaleString('en-US')} sats in fees, more than this wallet accepts. No invoice was created.`);
  }
  const invoiceExpiry = Number(swap.route?.give?.instrument?.expiresAt);
  const quoteExpiry = Number(swap.expiresAt);
  const expiresAt = Math.min(...[invoiceExpiry, quoteExpiry].filter(n => Number.isFinite(n) && n > 0));
  const preview = swap.market?.discoveryPubkey === lightningPreviewCard.discovery_pubkey;
  return {
    id: String(swap.id), invoice, amountSats, payAmountSats: pays,
    provider: preview ? 'Arkade Lightning · Beta' : typeof swap.market?.solver === 'string' && swap.market.solver ? swap.market.solver : 'Arkade solver',
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : Math.floor(Date.now() / 1000) + 600,
  };
}

/**
 * Ask for a Lightning invoice that pays `amountSats` into the wallet. Returns
 * only after the swap is stored, so the invoice can always be claimed later.
 * With `providerKey` only that provider is asked; otherwise the client asks the
 * solvers in its own order and moves on when one refuses.
 */
export async function receiveLightningIntoArkade(opts: ArkadeSwapClientOptions, amountSats: number, providerKey?: string): Promise<LightningReceiveSwap> {
  const client: any = arkadeSwapClient(opts);
  await client.ready;
  try {
    if (!providerKey) return receiveOf(await client.receive({ via: 'lightning', amount: BigInt(amountSats) }), amountSats);
    const input = { via: 'lightning', amount: BigInt(amountSats), amountOn: 'take' };
    const quote = await client.quote(input, { solverId: await solverIdFor(client, input, providerKey) });
    // Check the price before the swap is stored: an accepted receive stays open until its invoice expires.
    receiveOf({ ...quote, id: `rfq:${quote.id}` }, amountSats);
    return receiveOf(await client.accept(quote), amountSats);
  } catch (error) {
    throw refusalOf(error) ?? error;
  }
}

/** One binding quote from the chosen provider for paying `invoice`. Nothing is stored or funded. */
export async function quoteLightningSend(opts: ArkadeSwapClientOptions, invoice: string, providerKey: string): Promise<LightningSendTerms> {
  const client: any = arkadeSwapClient(opts);
  await client.ready;
  try {
    const input = { to: invoice };
    const quote = await client.quote(input, { solverId: await solverIdFor(client, input, providerKey) });
    return {
      swapId: `rfq:${quote.id}`, quote,
      giveSats: sats(quote.give?.amount, 'amount'), takeSats: sats(quote.take?.amount, 'amount'),
      expiresAt: sats(quote.expiresAt, 'expiry'),
      ...(Number.isSafeInteger(Number(quote.refundLocktime)) ? { refundLocktime: Number(quote.refundLocktime) } : {}),
    };
  } catch (error) {
    throw refusalOf(error) ?? error;
  }
}

/**
 * Store the swap, then fund its lockup from the wallet. The client throws its
 * own refusals before any value moves (`sentNothing`); any other failure may
 * have funded the lockup, and the swap's state says which.
 */
export async function acceptLightningSend(opts: ArkadeSwapClientOptions, terms: LightningSendTerms): Promise<ArkadeSwapState & { id: string }> {
  const client: any = arkadeSwapClient(opts);
  const swap = await client.accept(terms.quote);
  return { id: String(swap.id), ...stateOf(swap) };
}

const stateOf = (swap: any): ArkadeSwapState => ({
  outcome: swap.outcome,
  ...(swap.fundingTxid ? { fundingTxid: String(swap.fundingTxid) } : {}),
  ...(Number.isSafeInteger(Number(swap.refundLocktime)) ? { refundLocktime: Number(swap.refundLocktime) } : {}),
  ...(swap.failure ? { failure: String(swap.failure) } : {}),
  ...(swap.blockedReason ? { blockedReason: String(swap.blockedReason) } : {}),
});

/** Where a swap of this wallet stands. Also makes sure the client is driving its swaps. */
export async function arkadeSwapState(opts: ArkadeSwapClientOptions, id: string): Promise<ArkadeSwapState | undefined> {
  const client = arkadeSwapClient(opts);
  await client.ready;
  await client.start();
  const found = (await client.swaps()).find(swap => swap.id === id);
  return found ? stateOf(found) : undefined;
}

/** A receive's outcome in the phases the Receive screen already understands. */
export function receivePhaseOf(outcome: Outcome): ArkadeSwapPhase {
  switch (outcome) {
    case 'claimed': case 'paid': case 'filled': return 'settled';
    // The solver's lockup is there; the client is claiming it (or needs another pass to).
    case 'funded': case 'needs_recovery': return 'funded';
    case 'cancelling': case 'cancelled': return 'cancelled';
    case 'refunding': case 'refunded': return 'refunded';
    case 'lapsed': case 'failed': return 'failed';
    default: return 'prepared'; // accepted, funding, open: the invoice is not paid yet
  }
}

/** Where a receive stands. Also makes sure the client is driving its swaps. */
export async function lightningReceivePhase(wallet: Wallet, id: string): Promise<ArkadeSwapPhase | undefined> {
  const client = clients.get(wallet);
  if (!client) return undefined;
  await client.ready;
  await client.start();
  const found = (await client.swaps()).find(swap => swap.id === id);
  return found ? receivePhaseOf(found.outcome) : undefined;
}

const LIVE: Outcome[] = ['accepted', 'funding', 'funded', 'open', 'cancelling', 'refunding', 'needs_recovery'];

/** Resume the wallet's unfinished swaps after a restart: claims, payments in flight and refunds. Safe to call often. */
export async function resumeArkadeSwaps(opts: ArkadeSwapClientOptions): Promise<void> {
  try {
    const client = arkadeSwapClient(opts);
    await client.ready;
    if ((await client.swaps()).some(swap => LIVE.includes(swap.outcome))) await client.start();
  } catch { /* No database or no network: the next pass tries again. */ }
}

/** What the wallet's swaps were, for naming its Arkade history. Reading them starts nothing and moves nothing. */
export async function arkadeSwapSummaries(opts: ArkadeSwapClientOptions): Promise<Array<{
  id: string; direction: 'send' | 'receive'; giveSats: number; takeSats: number; outcome: string; fundingTxid?: string; paymentHash?: string; createdAt: number; updatedAt: number;
}>> {
  const client = arkadeSwapClient(opts);
  await client.ready;
  return (await client.swaps()).flatMap((swap: any) => {
    const give = Number(swap.give?.amount); const take = Number(swap.take?.amount);
    const lightningIn = swap.route?.give?.corridor === 'lightning'; const lightningOut = swap.route?.take?.corridor === 'lightning';
    if (!Number.isSafeInteger(give) || !Number.isSafeInteger(take) || lightningIn === lightningOut) return [];
    return [{
      id: String(swap.id), direction: lightningIn ? 'receive' as const : 'send' as const, giveSats: give, takeSats: take, outcome: String(swap.outcome),
      ...(swap.fundingTxid ? { fundingTxid: String(swap.fundingTxid) } : {}),
      ...(swap.lock?.hash ? { paymentHash: String(swap.lock.hash) } : {}), createdAt: Number(swap.createdAt), updatedAt: Number(swap.updatedAt),
    }];
  });
}
