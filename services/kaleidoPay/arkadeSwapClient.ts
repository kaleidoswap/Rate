/**
 * Lightning into Arkade through Arkade's swap client (`@arkade-os/swap`).
 *
 * The client discovers the solvers, negotiates the quote, keeps the swap's
 * record and secrets in its repository before it shows an invoice, and claims
 * the solver's lockup into the wallet once the invoice is paid. This module
 * gives it the wallet's own database and reads its swaps back in the app's
 * terms. Nothing here spends from the wallet.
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
  /** True on Bitcoin mainnet, where the official Lightning solver is not in the registry yet. */
  mainnet: boolean;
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

/** Ids this client issues, as opposed to the earlier venue's bare RFQ ids. */
export const isSwapClientId = (id: string): boolean => id.startsWith('rfq:');

/** The most a provider may add to a receive before the invoice is refused: 2% plus 100 sats. */
export const receiveFeeCeilingSats = (amountSats: number): number => Math.ceil(amountSats * 0.02) + 100;

/**
 * Where the client keeps its swaps: the wallet's own SQLite database on a
 * phone, IndexedDB in the browser preview. Never memory: an invoice whose claim
 * secret is lost on restart is a payment that cannot be claimed.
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
  if (!repository) throw new Error('Lightning into Arkade needs the wallet database, which is not available on this device.');
  const client = swap.createSwapClient({
    wallet: opts.wallet,
    repository,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    // Official mainnet Lightning preview is deliberately absent from the registry.
    // Source: https://docs.arkadeos.com/intents/developer-preview#lightning-solver-card
    ...(opts.mainnet ? { discovery: { localCards: [{ card: lightningPreviewCard, network: 'bitcoin', label: 'Arkade official Lightning preview' }] } } : {}),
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

/**
 * Ask for a Lightning invoice that pays `amountSats` into the wallet. Returns
 * only after the swap is stored, so the invoice can always be claimed later.
 */
export async function receiveLightningIntoArkade(opts: ArkadeSwapClientOptions, amountSats: number): Promise<LightningReceiveSwap> {
  const client = arkadeSwapClient(opts);
  await client.ready;
  const swap: any = await (client as any).receive({ via: 'lightning', amount: BigInt(amountSats) });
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

/** Resume the wallet's unfinished swaps after a restart. Safe to call often. */
export async function resumeArkadeSwaps(opts: ArkadeSwapClientOptions): Promise<void> {
  try {
    const client = arkadeSwapClient(opts);
    await client.ready;
    if ((await client.swaps()).some(swap => receivePhaseOf(swap.outcome) === 'funded' || receivePhaseOf(swap.outcome) === 'prepared')) await client.start();
  } catch { /* No database or no network: the next pass tries again. */ }
}
