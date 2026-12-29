/**
 * The adapter behind "RGB on this phone" (protocol RGB_L1), chosen per platform.
 *
 * On a phone it is the engine's RgbLibWdkAdapter over native rgb-lib (see
 * ./rgbLibRn.ts and ./engine.ts). The browser preview has no native rgb-lib and
 * swaps this one file for rgb-lib's wasm build (preview/web/stubs/rgbL1Adapter.js),
 * so the rest of the app is the same code in both.
 */
import { RgbLibWdkAdapter } from '@kaleidoswap/wallet-engine/adapters/wdk'

export function createRgbL1Adapter() {
  return new RgbLibWdkAdapter()
}

/** Module loaders the platform's adapter needs registered at boot. None on a phone. */
export function registerRgbL1PlatformModules(): void {}
