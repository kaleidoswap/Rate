/**
 * Bitcoin in Arkade ⇄ USDT on RGB. One swap with the maker moves the USDT; its Lightning side is
 * paid from, or lands in, this wallet's Arkade account. Terms are agreed first, then paid once.
 */
import DatabaseService from './DatabaseService';
import {
  checkPaymentStatus, confirmPaymentOffer, executePaymentOffer, PaymentNotSentError, prepareKaleidoPay, previewInput, quotePaymentOffers,
  type Network, type PaymentOffer, type Preview,
} from './kaleidoPay';
import { claimArkadeLightningReceive, createArkadeLightningReceive, type ArkadeLightningReceive } from './kaleidoPay/arkadeIntents';
import { arkadeReceiveOptions } from './kaleidoPay/connect';
import { sendPreparingSlots } from './kaleidoPay/rgbL1Pay';
import { pairInvoiceSats, pairOutput, type MakerPairRoute } from './makerPairs';
import type { MakerPayment } from './makerSwapRun';
import { activeWalletSwaps, swapContext, swapErrorText, type MakerSwap } from './makerSwaps';
import { createReverse, createSubmarine, fundSubmarine } from './makerSwaps/create';
import { swapPhase } from './makerSwaps/phase';
import { getSwap, updateSwap } from './makerSwaps/store';
import { rgbAccountAdapter } from './protocols';

export interface ArkadeSwapTerms {
  swap: MakerSwap;
  /** What leaves the wallet and what reaches it, in each asset's smallest unit. */
  pays: number;
  receives: number;
  agreedAt: number;
  payment?: { preview: Preview; offer: PaymentOffer };
  receive?: ArkadeLightningReceive;
}

const TERMS_MS = 50_000;
export const arkadeTermsOld = (terms: ArkadeSwapTerms, now = Date.now()): boolean => now - terms.agreedAt > TERMS_MS;
/** The maker pays the invoice only once the USDT has confirmed, so it has to live longer than that. */
const MIN_INVOICE_S = (network: string) => (network === 'mainnet' ? 45 * 60 : 6 * 60);

const NO_ROUTE = /invoice_no_route|internal_hop_unsupported/;
// Send's wording tells the user to ask for another invoice; in a swap there is none to ask for.
const SHORT_HOLD = /longer payment window/;
const plain = (error: unknown): Error => new Error(NO_ROUTE.test(String((error as Error)?.message))
  ? 'This swap is not available right now: KaleidoSwap cannot reach your Arkade account. Nothing was paid.' : swapErrorText(error), { cause: error });

/** Agrees a swap that pays about `amount`, in the paid asset's smallest unit. Nothing is paid. */
export async function prepareArkadeSwap({ route, amount, makerUrl, network }: {
  route: MakerPairRoute; amount: number; makerUrl: string; network: Network;
}): Promise<ArkadeSwapTerms> {
  try {
    return await (route.rawFrom === 'ARKD' ? fromArkade : intoArkade)({ route, amount, makerUrl, network });
  } catch (error) { throw plain(error); }
}

type Request = Parameters<typeof prepareArkadeSwap>[0];

async function fromArkade({ route, amount, makerUrl, network }: Request): Promise<ArkadeSwapTerms> {
  const swap = await createReverse(await swapContext(), { makerUrl, asset: 'USDT-RGB', sats: pairInvoiceSats(route, amount) });
  await prepareKaleidoPay();
  const preview = await previewInput(swap.invoice, swap.invoiceSat, `swap-${swap.id}`, { networks: [network] });
  const offers = (await quotePaymentOffers(preview)).filter(o => o.route.sourceId === 'arkade');
  let refused = offers.find(o => o.unavailable)?.unavailable;
  for (const offer of offers.filter(o => o.quote && !o.unavailable).sort((a, b) => a.quote!.totalSat! - b.quote!.totalSat!)) {
    try {
      const pays = await confirmPaymentOffer(preview, offer);
      return { swap, pays, receives: swap.amount, agreedAt: Date.now(), payment: { preview, offer } };
    } catch (error) { refused = error instanceof Error ? error.message : undefined; }
  }
  if (refused && SHORT_HOLD.test(refused)) refused = 'Arkade cannot hold the payment for as long as this swap needs. Nothing was paid.';
  throw new Error(`This swap is not available right now. ${refused ?? 'Arkade cannot pay for it.'}`);
}

async function intoArkade({ route, amount, makerUrl, network }: Request): Promise<ArkadeSwapTerms> {
  const options = arkadeReceiveOptions();
  if (options?.network !== network) throw new Error('Arkade is not connected.');
  const ctx = await swapContext();
  let failure: unknown;
  // The maker settles its own invoice without a Lightning route; another provider's needs one.
  for (const providerId of ['kaleidoswap', undefined]) {
    try {
      const receive = await createArkadeLightningReceive({ ...options, providerId }, pairOutput(route, amount));
      if (receive.expiresAt - Date.now() / 1000 < MIN_INVOICE_S(network)) throw new Error('The Arkade provider gives too little time for this swap.');
      const swap = await createSubmarine(ctx, { makerUrl, asset: 'USDT-RGB', invoice: receive.invoice });
      return { swap, pays: swap.amount, receives: receive.amountSats, agreedAt: Date.now(), receive };
    } catch (error) { failure ??= error; }
  }
  throw failure;
}

/** Half a percent: prices move between the estimate and the answer. */
const TOLERANCE = 0.005;
export const arkadeSwapNeedsReview = (terms: ArkadeSwapTerms, route: MakerPairRoute, amount: number): boolean =>
  terms.pays > amount * (1 + TOLERANCE) || terms.receives < pairOutput(route, amount) * (1 - TOLERANCE);

/** Pays agreed terms from this wallet, once. */
export async function payArkadeSwap(terms: ArkadeSwapTerms, costSat: number): Promise<MakerPayment> {
  const ctx = await swapContext();
  const { id } = terms.swap;
  if (!terms.payment) {
    await updateSwap(ctx.walletId, id, { costSat, arkade: { sats: terms.receives, rfqId: terms.receive!.rfqId } });
    try {
      // USDT that stays behind needs a slot of its own; the user is asked before one is created.
      await sendPreparingSlots(rgbAccountAdapter(), () => fundSubmarine(ctx, id), await ctx.esplora.feeRate());
      return { state: 'sent' };
    } catch (error) {
      if ((await getSwap(ctx.walletId, id)).fundingStartedAt) return { state: 'unconfirmed' };
      throw plain(error);
    }
  }
  const { status } = await ctx.client(terms.swap.makerUrl).getSwap(id);
  if (status !== 'swap.created') throw new Error('The maker closed this swap. Nothing was paid. Start a new one.');
  const attemptId = `swap-${id}`;
  // Marked first, and only once: after this the swap is followed whatever happens here.
  await updateSwap(ctx.walletId, id, saved => {
    if (saved.paidAt) throw new Error('This swap was already paid. Follow it in Your swaps.');
    return { paidAt: Date.now(), costSat, arkade: { sats: terms.pays, attemptId } };
  });
  try {
    const result = await executePaymentOffer(terms.payment.preview, terms.payment.offer, attemptId);
    return { state: result.status === 'unknown' && !result.reference ? 'unconfirmed' : 'sent' };
  } catch (error) {
    if (!(error instanceof PaymentNotSentError)) return { state: 'unconfirmed' };
    await updateSwap(ctx.walletId, id, { paidAt: undefined, arkade: undefined });
    throw error;
  }
}

/** The Arkade side still has something to collect or to wait for. */
export function arkadeSideOpen(swap: MakerSwap): boolean {
  if (!swap.arkade) return false;
  const phase = swapPhase(swap);
  return swap.kind === 'reverse' ? !!swap.paidAt && phase === 'closed' && !swap.arkade.returnedAt
    : !!swap.fundingStartedAt && !swap.arkade.arrivedAt && !['paid', 'refunded', 'closed'].includes(phase);
}

let running: Promise<void> | null = null;

/** Collects bitcoin that swaps deliver to Arkade, and notes what failed ones gave back. */
export function followArkadeSwaps(): Promise<void> {
  running ??= (async () => {
    const open = (await activeWalletSwaps()).filter(arkadeSideOpen);
    const walletId = open.length ? (await DatabaseService.getInstance().getActiveWallet())?.id : undefined;
    if (walletId == null) return;
    await prepareKaleidoPay();
    for (const swap of open) {
      const { arkade } = swap;
      try {
        if (arkade!.attemptId) {
          const result = await checkPaymentStatus('arkade', arkade!.attemptId);
          if (result.status === 'failed') await updateSwap(walletId, swap.id, { arkade: { ...arkade!, returnedAt: Date.now() } });
        } else {
          const options = arkadeReceiveOptions();
          if (options?.network !== swap.network) continue;
          if (await claimArkadeLightningReceive(options.wallet, options.arkServerUrl, arkade!.rfqId!) === 'settled') {
            await updateSwap(walletId, swap.id, { arkade: { ...arkade!, arrivedAt: Date.now() } });
          }
        }
      } catch { /* the next pass tries again */ }
    }
  })().finally(() => { running = null; });
  return running;
}
