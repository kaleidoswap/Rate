/**
 * Which swaps with the KaleidoSwap maker this wallet's own accounts can run, and the on-chain ones:
 * `prepareMakerPair` agrees the terms and saves the swap, `payMakerPair` sends the money, at most once.
 */
import DatabaseService from './DatabaseService';
import type { Network } from './kaleidoPay';
import { arkadeReceiveOptions, receiveAccountChain } from './kaleidoPay/connect';
import { sendPreparingSlots } from './kaleidoPay/rgbL1Pay';
import { isArkadePair, isPairRoute, makerPairRoutes, pairInvoiceSats, pairOutput } from './makerPairs';
import { btcClaimFee, createPair, payPair, swapContext, swapErrorText, swapReceives, type SwapAsset, type SwapPair } from './makerSwaps';
import { swapAssets } from './makerSwaps/context';
import type { MakerRoute } from './makerRoutes';
import { rgbAccountAdapter, rgbAccountIsOnDevice } from './protocols';
import { loadRgbL1Network } from './protocols/rgbL1';

const chainOf = (account: 'SPARK' | 'RGB' | 'ARKADE'): Network | undefined => {
  try { return receiveAccountChain(account); } catch { return undefined; }
};

export const hasOnchainWallet = (network: Network): boolean => rgbAccountIsOnDevice() && chainOf('RGB') === network;

/** The network of an on-chain wallet that is set up here but still connecting, or null. */
export async function onchainWalletStarting(): Promise<'mainnet' | 'mutinynet' | null> {
  if (chainOf('RGB')) return null;
  const wallet = await DatabaseService.getInstance().getActiveWallet().catch(() => null);
  const network = wallet?.encrypted_mnemonic ? await loadRgbL1Network(wallet.encrypted_mnemonic).catch(() => null) : null;
  return !chainOf('RGB') && (network === 'mainnet' || network === 'mutinynet') ? network : null;
}

/** The routes the wallet's own accounts can pay and receive, or could once one is turned on. Bitcoin to bitcoin is a move between accounts (moveFunds.ts), not a swap. */
export const makerRoutesInApp = (routes: MakerRoute[], halted: boolean, claimFeeSat = 0): MakerRoute[] => makerPairRoutes(routes, halted, claimFeeSat);

/** Why this wallet cannot finish a route, or null. Asked before the review, not after the hold. */
export function makerRouteBlocked(route: MakerRoute, network: Network): string | null {
  const where = network === 'mainnet' ? '' : ' on Mutinynet';
  if (!hasOnchainWallet(network)) return `This swap uses the wallet on this phone. Turn on RGB on this phone${where}.`;
  if (isArkadePair(route) && arkadeReceiveOptions()?.network !== network) return `This swap uses your Arkade account. Turn on Arkade${where}.`;
  return swapAssets(network).includes('USDT-RGB') ? null : 'Update the app to swap USDT on RGB.';
}

export type MakerPayment =
  | { state: 'sent' }
  /** The wallet gave no clear answer, so it may have been paid. */
  | { state: 'unconfirmed' };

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
