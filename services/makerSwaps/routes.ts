import type { MakerRoute } from '../makerRoutes'
import { formatSwapAmount } from '../../utils/swap-amount'
import type { SwapAsset } from './store'
import { expectedLock, expectedPayout, MAX_SWAP_SAT } from './terms'

const routeAsset = (route: MakerRoute) => (route.action === 'reverse-v2' ? route.rawTo : route.rawFrom) as SwapAsset

/** Withdraws the maker swaps this phone's RGB wallet can't claim and refund by itself. */
export function usableRoutes(routes: MakerRoute[], assets: SwapAsset[]): MakerRoute[] {
  return routes.map((route) => {
    if (route.action !== 'submarine-v2' && route.action !== 'reverse-v2') return route
    if (assets.includes(routeAsset(route))) return route
    return {
      ...route, action: undefined,
      reason: assets.length ? 'Update the app to swap USDT on RGB.' : 'Turn on RGB on this phone to use this swap.',
    }
  })
}

/** The Lightning amounts, in sats, a route takes. A submarine limit is on the asset locked. */
export function invoiceRange(route: MakerRoute): { min: number; max: number } {
  if (route.action !== 'submarine-v2') return { min: route.min, max: Math.min(route.max, MAX_SWAP_SAT) }
  const max = Math.floor((route.max * route.rate - route.networkFee) / (1 + route.feePercent / 100)) - 1
  return { min: Math.ceil(route.min * route.rate), max: Math.min(max, MAX_SWAP_SAT) }
}

/** About what the on-chain side of a swap moves for `sats` over Lightning, network fees included. */
export function routeEstimate(route: MakerRoute, sats: number): string {
  const asset = routeAsset(route)
  return route.action === 'submarine-v2'
    ? `You send about ${formatSwapAmount(asset, expectedLock(sats, route))}`
    : `You receive about ${formatSwapAmount(asset, expectedPayout(sats, route))}`
}
