import type { Network } from './kaleidoPay'

const NEXT_ORIGIN_ALIAS = 'https://maker-next.mutinynet.kaleidoswap.com'
const LEGACY_NEXT_ORIGIN = 'https://maker.signet.kaleidoswap.com'

export const DEFAULT_MAKER_V2_URL = `${
  process.env.EXPO_PUBLIC_MUTINYNET_MAKER_ALIASES === '1' ? NEXT_ORIGIN_ALIAS : LEGACY_NEXT_ORIGIN
}/v2`

export function normalizeMakerV2Url(raw: string): string {
  const url = new URL(raw.trim())
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS maker URL without credentials.')
  }
  const clean = url.href.replace(/\/+$/, '')
  return clean.endsWith('/v2') ? clean : `${clean}/v2`
}

export function resolveDefaultMakerV2Url(network: Network, overrideUrl?: string | null): string | null {
  if (overrideUrl?.trim()) return normalizeMakerV2Url(overrideUrl)
  const envUrl = process.env.EXPO_PUBLIC_MAKER_URL?.trim()
  if (envUrl) return normalizeMakerV2Url(envUrl)
  if (network === 'mutinynet' || network === 'signet') return DEFAULT_MAKER_V2_URL
  return null
}

/** The partner key goes only to the makers it was issued for. */
export function partnerApiKey(makerV2Url: string): string | null {
  const key = process.env.EXPO_PUBLIC_SIGNET_PARTNER_API_KEY?.trim()
  const ours = makerV2Url === `${LEGACY_NEXT_ORIGIN}/v2` || makerV2Url === `${NEXT_ORIGIN_ALIAS}/v2`
  return key && ours ? key : null
}
