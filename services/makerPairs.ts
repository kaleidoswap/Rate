/**
 * Bitcoin ⇄ USDT on RGB in this phone's wallet, the bitcoin on-chain or in Arkade. The maker sells this as two swaps
 * joined by one Lightning invoice it settles inside itself: the wallet locks one asset to pay the
 * invoice whose payment releases the other. Arkade pays or issues that invoice itself, through the
 * maker's Arkade market. This file prices the two halves as a single route.
 */
import type { MakerRoute } from './makerRoutes';

/** ARKD is bitcoin in Arkade. */
export type PairAsset = 'BTC' | 'USDT-RGB' | 'ARKD';
const PAIRS: [PairAsset, PairAsset][] = [['BTC', 'USDT-RGB'], ['ARKD', 'USDT-RGB'], ['USDT-RGB', 'BTC'], ['USDT-RGB', 'ARKD']];
/** The most one swap may move, in sats. */
export const MAX_SWAP_SAT = 1_000_000;

export interface MakerPairRoute extends MakerRoute { action: 'onchain-pair'; legs: { into: MakerRoute; out: MakerRoute }; claimFee: number }
export const isPairRoute = (route: MakerRoute | undefined): route is MakerPairRoute => route?.action === 'onchain-pair' && !!route.legs;
/** One side of the pair is Arkade, so only the USDT moves on chain. */
export const isArkadePair = (route: MakerRoute | undefined): route is MakerPairRoute => isPairRoute(route) && (route.rawFrom === 'ARKD' || route.rawTo === 'ARKD');

/** What locking pays the maker for an invoice of `sats`, in the locked asset's smallest unit. */
const lockFor = (leg: MakerRoute, sats: number) => Math.ceil((sats + Math.ceil(sats * leg.feePercent / 100) + leg.lockupFee) / leg.rate);

/** The invoice, in sats, that locking `amount` can pay. */
export function pairInvoiceSats({ legs: { into } }: MakerPairRoute, amount: number): number {
  let sats = Math.floor((amount * into.rate - into.lockupFee) / (1 + into.feePercent / 100));
  while (sats > 0 && lockFor(into, sats) > amount) sats -= 1;
  return Math.max(0, sats);
}

/** An estimate of what paying `amount` delivers, in the received asset's smallest unit. */
export function pairOutput(route: MakerPairRoute, amount: number): number {
  const { out } = route.legs;
  // The maker takes its published fees from what it locks; collecting bitcoin then costs this wallet a
  // network fee of its own, while a USDT claim is paid by the bitcoin locked next to it.
  const fee = (out.rawTo === 'BTC' ? out.minerFee : out.lockupFee) + route.claimFee;
  return Math.max(0, Math.floor(pairInvoiceSats(route, amount) * out.rate * (1 - out.feePercent / 100)) - fee);
}

/** The pairs a catalogue can serve. The single legs may be unusable alone, as USDT ones are. `claimFeeSat`: what collecting bitcoin costs now. */
export function makerPairRoutes(routes: MakerRoute[], halted: boolean, claimFeeSat = 0): MakerPairRoute[] {
  if (halted) return [];
  return PAIRS.flatMap(([from, to]) => {
    const into = routes.find(r => r.kind === 'submarine' && r.rawFrom === from && r.rawTo === 'BTC');
    const out = routes.find(r => r.kind === 'reverse' && r.rawFrom === 'BTC' && r.rawTo === to);
    if (!into || !out || (from === 'ARKD' && into.action !== 'send-arkade') || (to === 'ARKD' && out.action !== 'receive-arkade')) return [];
    const min = Math.max(into.min, lockFor(into, out.min));
    const max = Math.min(into.max, lockFor(into, Math.min(out.max, MAX_SWAP_SAT)) - 1);
    if (max < min) return [];
    const claimFee = to === 'BTC' ? claimFeeSat : 0;
    return [{
      id: `pair:${from}:${to}`, kind: 'pair' as const, action: 'onchain-pair' as const, legs: { into, out }, claimFee,
      from: into.from, to: out.to, rawFrom: from, rawTo: to, pairId: `${into.pairId}+${out.pairId}`, pairHash: '',
      rate: into.rate * out.rate, min, max, feePercent: Number((into.feePercent + out.feePercent).toFixed(4)),
      // Shown in sats: the second leg charges in the asset it delivers.
      minerFee: Math.round(into.lockupFee + (to === 'BTC' ? out.minerFee : out.lockupFee / out.rate)) + claimFee, lockupFee: into.lockupFee,
    }];
  });
}
