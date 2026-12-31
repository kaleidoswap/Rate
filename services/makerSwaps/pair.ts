/** Swaps between two on-chain assets of this wallet: see services/makerPairs.ts. */
import { createReverse, createSubmarine, fundSubmarine } from './create'
import type { SwapContext } from './context'
import { swapErrorText } from './sdk'
import { getSwap, updateSwap, type MakerSwap, type SwapAsset } from './store'

export interface SwapPair {
  /** Locks what the wallet pays. */
  into: MakerSwap
  /** Delivers what the wallet receives. */
  out: MakerSwap
}

/** Agrees both halves with the maker and saves them. Nothing is paid. */
export async function createPair(ctx: SwapContext, params: { makerUrl: string; from: SwapAsset; to: SwapAsset; sats: number; costSat?: number }): Promise<SwapPair> {
  if (params.from === params.to) throw new Error('Choose two different assets.')
  const { makerUrl, from, to, sats, costSat } = params
  const out = await createReverse(ctx, { makerUrl, asset: to, sats })
  // The maker is paid only with the preimage this wallet shows when it takes its side.
  const into = await createSubmarine(ctx, { makerUrl, asset: from, invoice: out.invoice })
  if (into.preimageHash !== out.preimageHash) throw new Error('The two halves of this swap do not match. Nothing was paid.')
  return {
    into: await updateSwap(ctx.walletId, into.id, { pairedWith: out.id, costSat }),
    out: await updateSwap(ctx.walletId, out.id, { pairedWith: into.id }),
  }
}

const paying = new Map<string, Promise<'sent' | 'unconfirmed'>>()

/** Pays an agreed pair from this wallet, once. `unconfirmed`: the send gave no clear answer. */
export function payPair(ctx: SwapContext, intoId: string): Promise<'sent' | 'unconfirmed'> {
  let run = paying.get(intoId)
  if (!run) {
    run = pay(ctx, intoId).finally(() => paying.delete(intoId))
    paying.set(intoId, run)
  }
  return run
}

async function pay(ctx: SwapContext, intoId: string): Promise<'sent' | 'unconfirmed'> {
  const into = await getSwap(ctx.walletId, intoId)
  if (into.fundingStartedAt) throw new Error('This swap was already paid. Follow it in Your swaps.')
  if (!into.pairedWith) throw new Error('This swap is incomplete. Nothing was paid.')
  const out = await getSwap(ctx.walletId, into.pairedWith)
  const { status } = await ctx.client(out.makerUrl).getSwap(out.id)
  if (status !== 'swap.created') throw new Error('The maker closed this swap. Nothing was paid. Start a new one.')
  // Marked first: once the lock is out, its other half must be followed whatever happens here.
  await updateSwap(ctx.walletId, out.id, { paidAt: Date.now() })
  try {
    await fundSubmarine(ctx, intoId)
    return 'sent'
  } catch (error) {
    if ((await getSwap(ctx.walletId, intoId)).fundingStartedAt) return 'unconfirmed'
    await updateSwap(ctx.walletId, out.id, { paidAt: undefined })
    throw new Error(swapErrorText(error), { cause: error })
  }
}
