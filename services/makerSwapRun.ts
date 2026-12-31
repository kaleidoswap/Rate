/**
 * Runs a bitcoin swap with the KaleidoSwap maker from this wallet's accounts, in two steps:
 * `prepareMakerSwap` agrees the terms and saves the swap, `payMakerSwap` sends the money.
 * A swap is paid at most once, however often the second step is retried.
 */
import DatabaseService from './DatabaseService';
import type { Network } from './kaleidoPay';
import { createArkadeLightningReceive } from './kaleidoPay/arkadeIntents';
import { arkadeReceiveOptions, receiveAccountChain } from './kaleidoPay/connect';
import { sendPreparingSlots } from './kaleidoPay/rgbL1Pay';
import { isPairRoute, makerPairRoutes, pairInvoiceSats, pairOutput } from './makerPairs';
import { btcClaimFee, createPair, payPair, swapContext, swapErrorText, swapReceives, type SwapAsset, type SwapPair } from './makerSwaps';
import { swapAssets } from './makerSwaps/context';
import { makerRouteOtherSide, type MakerRoute } from './makerRoutes';
import {
  blockHeight, createMakerV2ReverseSwap, createMakerV2SubmarineSwap, lightningInvoiceSats, loadMakerV2Swaps, patchMakerV2Swap, type MakerV2SwapRecord,
} from './makerV2';
import { CLAIM_MARGIN_BLOCKS, LOCKUP_CONFIRMATIONS } from './makerV2Settlement';
import { protocolManager, rgbAccountAdapter, rgbAccountIsOnDevice } from './protocols';
import { loadRgbL1Network } from './protocols/rgbL1';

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

/** The network of an on-chain wallet that is set up here but still connecting, or null. */
export async function onchainWalletStarting(): Promise<'mainnet' | 'mutinynet' | null> {
  if (chainOf('RGB')) return null;
  const wallet = await DatabaseService.getInstance().getActiveWallet().catch(() => null);
  const network = wallet?.encrypted_mnemonic ? await loadRgbL1Network(wallet.encrypted_mnemonic).catch(() => null) : null;
  return !chainOf('RGB') && (network === 'mainnet' || network === 'mutinynet') ? network : null;
}

const sparkPays = (network: Network): boolean => chainOf('SPARK') === network;

/** The routes the wallet's own accounts can pay and receive, or could once one is turned on. */
export function makerRoutesInApp(routes: MakerRoute[], network: Network, halted: boolean, claimFeeSat = 0): MakerRoute[] {
  // Spark has no Mutinynet: nothing in the app can pay a Lightning invoice there.
  const payable = (route: MakerRoute) => network === 'mainnet' || sparkPays(network) || (route.action !== 'reverse-v2' && route.action !== 'receive-arkade');
  return [...routes.filter(route => !!route.action && payable(route)), ...makerPairRoutes(routes, halted, claimFeeSat)];
}

/** Why this wallet cannot finish a route, or null. Asked before the review, not after the slide. */
export function makerRouteBlocked(route: MakerRoute, network: Network): string | null {
  const where = network === 'mainnet' ? '' : ' on Mutinynet';
  if (route.action === 'onchain-pair') {
    if (!hasOnchainWallet(network)) return `This swap uses your on-chain wallet. Turn on RGB on this phone${where}.`;
    return swapAssets(network).includes('USDT-RGB') ? null : 'Update the app to swap USDT on RGB.';
  }
  if (route.action === 'submarine-v2' && !hasOnchainWallet(network)) return `This swap is paid on-chain. Turn on RGB on this phone${where} to pay it.`;
  if ((route.action === 'reverse-v2' || route.action === 'receive-arkade') && !sparkPays(network)) return 'This swap is paid over Lightning. Turn on Spark to pay it.';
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

/** How long agreed terms may wait for the payment: the invoice in them expires. */
const TERMS_MS = 60_000;
export const makerSwapTermsOld = (swap: MakerV2SwapRecord, now = Date.now()): boolean => now - swap.createdAt > TERMS_MS;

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
    throw new Error(`This swap is not available right now: KaleidoSwap cannot reach your ${lightningPayoutAccount(network) ?? 'Lightning'} account over Lightning. Nothing was paid.`, { cause: failure });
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
  | { state: 'unconfirmed' };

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
  if (swap.kind === 'submarine' ? !hasOnchainWallet(network) : !sparkPays(network)) {
    throw new Error('The account that pays this swap is not connected. Nothing was paid. Try again.');
  }
  await patchMakerV2Swap(id, { startedAt: Date.now() });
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
      throw new Error(swapErrorText(error), { cause: error });
    }
    // Anything else may have gone out: paying again could pay twice.
    return { state: 'unconfirmed' };
  }
  return { state: 'sent' };
}

/** Agrees an on-chain to on-chain swap that pays about `amount`, in the paid asset's smallest unit. Nothing is paid. */
export async function prepareMakerPair({ route, amount, makerUrl, costSat }: { route: MakerRoute; amount: number; makerUrl: string; costSat?: number }): Promise<SwapPair> {
  if (!isPairRoute(route)) throw new Error('This swap is not available here.');
  const [from, to] = [route.rawFrom as SwapAsset, route.rawTo as SwapAsset];
  try {
    return await createPair(await swapContext(), { makerUrl, from, to, sats: pairInvoiceSats(route, amount), costSat });
  } catch (error) { throw new Error(swapErrorText(error), { cause: error }); }
}

/** Half a percent: prices move between the estimate and the maker's answer. */
const PAIR_TOLERANCE = 0.005;
/** True when an agreed pair costs more, or delivers less, than the estimate for `amount`. */
export function makerPairNeedsReview(pair: SwapPair, route: MakerRoute, amount: number): boolean {
  return !isPairRoute(route) || pair.into.amount > amount * (1 + PAIR_TOLERANCE) || swapReceives(pair.out) < pairOutput(route, amount) * (1 - PAIR_TOLERANCE);
}

/** A payment with two outputs, and each coin it spends, in vbytes. */
const SEND_VBYTES = 97;
const COIN_VBYTES = 58;

/** What the on-chain wallet pays the network now, in sats: to collect bitcoin from a swap, and to send all of its own. Zeros while it can't say. */
export async function makerWalletFees(network: Network): Promise<{ claim: number; send: number }> {
  if (!hasOnchainWallet(network)) return { claim: 0, send: 0 };
  try {
    const { esplora, rgb } = await swapContext();
    const [feeRate, unspents] = await Promise.all([esplora.feeRate(), rgb.listUnspents()]);
    const coins = Math.max(1, unspents.filter(u => !u.utxo.colorable).length);
    return { claim: btcClaimFee(feeRate), send: Math.ceil(feeRate * (SEND_VBYTES + coins * COIN_VBYTES)) };
  } catch { return { claim: 0, send: 0 }; }
}

/** The on-chain wallet's bitcoin, read again (with `sync`, from the chain first); null when it can't say. */
export async function onchainBitcoin(sync = false): Promise<{ confirmed: number; unconfirmed: number; total: number } | null> {
  if (sync && rgbAccountIsOnDevice()) await swapContext().then(ctx => ctx.rgb.syncWallet()).catch(() => undefined);
  const wallet = rgbAccountAdapter();
  return rgbAccountIsOnDevice() && wallet?.isConnected() ? wallet.getBtcBalance().catch(() => null) : null;
}

/** Pays an agreed pair from the on-chain wallet, once. */
export async function payMakerPair(pair: SwapPair): Promise<MakerPayment> {
  const ctx = await swapContext();
  const pay = () => payPair(ctx, pair.into.id);
  // USDT that stays behind needs a slot of its own; the user is asked before one is created.
  const state = pair.into.rgb ? await sendPreparingSlots(rgbAccountAdapter(), pay, await ctx.esplora.feeRate()) : await pay();
  return { state };
}
