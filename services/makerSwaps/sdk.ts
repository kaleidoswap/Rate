import type * as SwapSdk from 'kaleidoswap-react-native'

export type { SwapSdk }

let loading: Promise<typeof SwapSdk> | null = null

/** A readable message: SDK errors carry theirs in `inner`. */
export function swapErrorText(error: unknown): string {
  const { inner } = (error ?? {}) as { inner?: unknown }
  const detail = Array.isArray(inner) ? inner[0] : (inner as { message?: unknown } | undefined)?.message
  const text = typeof detail === 'string' && detail ? detail : error instanceof Error ? error.message : String(error)
  if (/\brgb_(wallet_)?busy\b/.test(text)) return 'KaleidoSwap is busy with another swap. Try again in a minute.'
  const short = /InsufficientBitcoins: needed: (\d+), available: (\d+)/.exec(text)
  if (!short) return text
  const [needed, held] = short.slice(1).map((n) => Number(n).toLocaleString('en-US'))
  return `Not enough bitcoin: this needs ${needed} sats with the network fee, and you have ${held}. Nothing was paid.`
}

/** The native swap SDK, loaded on first use: builds without it keep working, without swaps. */
export function loadSwapSdk(): Promise<typeof SwapSdk> {
  loading ??= (async () => {
    const sdk = require('kaleidoswap-react-native') as typeof SwapSdk
    await sdk.uniffiInitAsync()
    return sdk
  })().catch((error) => {
    loading = null
    throw new Error('Update the app to use KaleidoSwap swaps.', { cause: error })
  })
  return loading
}
