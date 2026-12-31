import type * as SwapSdk from 'kaleidoswap-react-native'

export type { SwapSdk }

let loading: Promise<typeof SwapSdk> | null = null

/** A readable message: SDK errors carry theirs in `inner`. */
export function swapErrorText(error: unknown): string {
  const { inner } = (error ?? {}) as { inner?: unknown }
  const detail = Array.isArray(inner) ? inner[0] : (inner as { message?: unknown } | undefined)?.message
  if (typeof detail === 'string' && detail) return detail
  return error instanceof Error ? error.message : String(error)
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
