/**
 * Runs a bitcoin swap with the KaleidoSwap maker from this wallet's accounts, in two steps:
 * `prepareMakerSwap` agrees the terms and saves the swap, `payMakerSwap` sends the money.
 * A swap is paid at most once, however often the second step is retried.
 */
import DatabaseService from './DatabaseService';
import type { Network } from './kaleidoPay';
import { createArkadeLightningReceive } from './kaleidoPay/arkadeIntents';
import { arkadeReceiveOptions, receiveAccountChain } from './kaleidoPay/connect';
import { makerRouteOtherSide, type MakerRoute } from './makerRoutes';
import {
  blockHeight, createMakerV2ReverseSwap, createMakerV2SubmarineSwap, lightningInvoiceSats, loadMakerV2Swaps, patchMakerV2Swap, type MakerV2SwapRecord,
} from './makerV2';
import { CLAIM_MARGIN_BLOCKS, LOCKUP_CONFIRMATIONS } from './makerV2Settlement';
import { protocolManager, rgbAccountAdapter, rgbAccountIsOnDevice } from './protocols';

/** How long to wait for Spark. A swap's payment stays open until this wallet claims the bitcoin. */
const SPARK_WAIT_MS = 15_000;
/** Two weeks of blocks: the longest a failed swap may keep bitcoin locked. */
const maxLockBlocks = (network: Network) => (network === 'mutinynet' ? 40_320 : 2_016);
/** A swap out of Lightning needs time to be locked, confirmed and claimed. */
const MIN_CLAIM_BLOCKS = LOCKUP_CONFIRMATIONS + CLAIM_MARGIN_BLOCKS + 6;
/** A difference this small from the amount shown needs no second look. */
const ROUNDING_SATS = 10;

const chainOf = (account: 'SPARK' | 'RGB' | 'ARKADE'): Network | undefined => {
  try { return receiveAccountChain(account); } catch { return undefined; }
};

/** The account that receives a swap's Lightning side on this network: Spark, else Arkade. */
export function lightningPayoutAccount(network: Network): 'Spark' | 'Arkade' | null {
  if (chainOf('SPARK') === network) return 'Spark';
  return arkadeReceiveOptions()?.network === network ? 'Arkade' : null;
}

export const hasOnchainWallet = (network: Network): boolean => rgbAccountIsOnDevice() && chainOf('RGB') === network;
const sparkPays = (network: Network): boolean => chainOf('SPARK') === network;

/** Why this wallet cannot finish a route, or null. Asked before the review, not after the slide. */
export function makerRouteBlocked(route: MakerRoute, network: Network): string | null {
  const where = network === 'mainnet' ? '' : ' on Mutinynet';
  if (route.action === 'submarine-v2' && !lightningPayoutAccount(network)) return `This swap arrives over Lightning. Turn on Arkade${where} to receive it.`;
  if (route.action === 'reverse-v2' && !hasOnchainWallet(network)) return `This swap arrives on-chain. Turn on RGB on this phone${where} to receive it.`;
  if (route.action === 'receive-arkade' && arkadeReceiveOptions()?.network !== network) return `This swap arrives in Arkade. Turn on Arkade${where} to receive it.`;
  return null;
}

/** What the wallet pays (into Lightning) or gets (out of Lightning) on the other side of the swap. */
export const makerSwapOtherSats = (swap: MakerV2SwapRecord): number => (swap.kind === 'submarine' ? swap.expectedAmount : swap.onchainAmount);

/** True when the agreed terms are worse than the estimate the user confirmed. */
export function makerSwapNeedsReview(swap: MakerV2SwapRecord, shownSats: number): boolean {
  const worseBy = swap.kind === 'submarine' ? swap.expectedAmount - shownSats : shownSats - swap.onchainAmount;
  return worseBy > ROUNDING_SATS;
}

/** This wallet pays, claims and refunds bitcoin only. */
const bitcoinOnly = (from: string, to: string): boolean => from === 'BTC' && to === 'BTC';

/** Agrees a swap for `sats` over Lightning. Nothing is paid. */
export async function prepareMakerSwap({ route, sats, network, makerUrl }: { route: MakerRoute; sats: number; network: Network; makerUrl: string }): Promise<MakerV2SwapRecord> {
  if (!bitcoinOnly(route.rawFrom, route.rawTo)) throw new Error('This swap is not available here.');
  const wallet = await DatabaseService.getInstance().getActiveWallet().catch(() => null);
  const common = { makerUrl, from: route.rawFrom, to: route.rawTo, pairHash: route.pairHash, mnemonic: wallet?.encrypted_mnemonic ?? null, network };
  if (route.action === 'reverse-v2') {
    return createMakerV2ReverseSwap({ ...common, invoiceAmount: sats, expected: makerRouteOtherSide(route, sats).amount });
  }
  if (route.action !== 'submarine-v2') throw new Error('This swap is not available here.');
  let failure: unknown;
  for (const makeInvoice of payoutInvoices(route, sats, network)) {
    try {
      const invoice = await makeInvoice();
      // Arkade's provider adds its fee to the invoice, so the price follows the invoice and not what was typed.
      const invoiceSats = lightningInvoiceSats(invoice);
      if (!invoiceSats) throw new Error('Could not create the Lightning invoice for this swap.');
      return await createMakerV2SubmarineSwap({ ...common, invoice, expected: makerRouteOtherSide(route, invoiceSats).amount });
    } catch (error) { failure = error; }
  }
  if (/invoice_no_route|internal_hop_unsupported/.test(failure instanceof Error ? failure.message : '')) {
    throw new Error('KaleidoSwap cannot reach your account over Lightning right now. Nothing was paid. Try again later.', { cause: failure });
  }
  throw failure;
}

/** The ways to be paid over Lightning, in the order to try them. */
function payoutInvoices(route: MakerRoute, sats: number, network: Network): (() => Promise<string>)[] {
  const account = lightningPayoutAccount(network);
  if (!account) throw new Error(makerRouteBlocked(route, network) ?? 'No account can receive this swap.');
  if (account === 'Arkade') {
    const options = arkadeReceiveOptions()!;
    const from = (providerId?: string) => async () => (await createArkadeLightningReceive({ ...options, providerId }, sats)).invoice.trim();
    // The maker settles its own invoice without a Lightning route; another provider's needs one.
    return [from('kaleidoswap'), from()];
  }
  return [() => sparkInvoice(route, sats)];
}

async function sparkInvoice(route: MakerRoute, sats: number): Promise<string> {
  const spark: any = protocolManager.getAdapterIfAvailable('SPARK');
  // Without the BTC_LN layer Spark returns a Spark invoice, which the maker cannot pay.
  const made = await spark.createInvoice({ layer: 'BTC_LN', amount: sats, description: `KaleidoSwap ${route.from} → ${route.to}` });
  return String(typeof made === 'string' ? made : made?.invoice ?? made?.paymentRequest ?? '').trim();
}

export type MakerPayment =
  | { state: 'sent' }
  /** The wallet gave no clear answer, so it may have been paid. */
  | { state: 'unconfirmed' }
  /** No account here can pay: the user pays this from another wallet. */
  | { state: 'external'; pay: string };

const definitelyNotSent = (error: unknown) =>
  /insufficient|not enough/i.test(`${(error as { code?: string })?.code ?? ''} ${error instanceof Error ? error.message : String(error)}`);

/** Pays a prepared swap from this wallet, once. */
export async function payMakerSwap(id: string, network: Network): Promise<MakerPayment> {
  const swap = (await loadMakerV2Swaps()).find(s => s.id === id);
  if (!swap) throw new Error('This swap is no longer saved on this phone.');
  if (!bitcoinOnly(swap.from, swap.to)) throw new Error('This wallet can only swap bitcoin. Nothing was paid.');
  if (swap.startedAt) throw new Error('This swap was already paid. Follow it below.');
  const left = swap.timeoutBlockHeight - await blockHeight(network).catch(() => { throw new Error('Could not check this swap\'s time limit. Nothing was paid. Try again.'); });
  if (swap.kind === 'submarine' ? !(left > 0 && left <= maxLockBlocks(network)) : !(left >= MIN_CLAIM_BLOCKS)) {
    throw new Error('The maker set an unsafe time limit for this swap. Nothing was paid.');
  }
  await patchMakerV2Swap(id, { startedAt: Date.now() });
  if (swap.kind === 'submarine' ? !hasOnchainWallet(network) : !sparkPays(network)) {
    await patchMakerV2Swap(id, { external: true });
    return { state: 'external', pay: swap.kind === 'submarine' ? swap.address : swap.invoice };
  }
  try {
    if (swap.kind === 'submarine') {
      const wallet: any = rgbAccountAdapter();
      const sent = await wallet.sendBtcOnchain({ address: swap.address, amount: swap.expectedAmount });
      const txid = typeof sent === 'string' ? sent : sent?.txid;
      if (typeof txid === 'string' && txid) await patchMakerV2Swap(id, { status: 'transaction.mempool', txid });
    } else {
      const spark: any = protocolManager.getAdapterIfAvailable('SPARK');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const paying = Promise.resolve(spark.payInvoice({ invoice: swap.invoice }));
      paying.catch(() => undefined); // a failure after the wait shows up as the swap's own status
      await Promise.race([paying, new Promise<void>(resolve => { timer = setTimeout(resolve, SPARK_WAIT_MS); })]).finally(() => clearTimeout(timer));
    }
  } catch (error) {
    if (definitelyNotSent(error)) {
      await patchMakerV2Swap(id, { startedAt: undefined });
      throw error;
    }
    // Anything else may have gone out: paying again could pay twice.
    return { state: 'unconfirmed' };
  }
  return { state: 'sent' };
}
