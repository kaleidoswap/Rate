import DatabaseService from '../DatabaseService'
import { protocolManager } from '../protocols'
import { loadRgbL1Host } from '../protocols/rgbL1'
import { rgbL1WalletKey } from '../protocols/rgbL1WalletKey'
import type { RgbLibRnAccount } from '../protocols/rgbLibRn'
import { MUTINYNET_RGB_USDT } from '../protocols/utexoUsdt'
import { normalizeMakerV2Url, partnerApiKey } from '../makerUrl'
import { Esplora } from './chain'
import { loadSwapSdk, type SwapSdk } from './sdk'
import type { SwapAsset } from './store'

/** USDT per network, pinned: a swap for any other contract is refused. Mainnet waits for a live test. */
const USDT_CONTRACTS: Record<string, string> = { mutinynet: MUTINYNET_RGB_USDT }

/** Everything a swap needs of the active wallet. */
export interface SwapContext {
  sdk: typeof SwapSdk
  walletId: number
  mnemonic: string
  network: string
  esplora: Esplora
  rgb: RgbLibRnAccount
  usdt?: string
  /** One client per maker: a create must come from the client that read the prices. */
  client(makerUrl: string): SwapSdk.SwapClientInterface
}

const clients = new Map<string, SwapSdk.SwapClientInterface>()

/** The RGB wallet on this phone: it holds the bitcoin and the USDT that swaps move. */
function phoneWallet(): RgbLibRnAccount | null {
  const adapter = protocolManager.getAdapterIfAvailable('RGB_L1') as unknown as { isConnected(): boolean; account?: RgbLibRnAccount } | null
  return adapter?.isConnected() ? adapter.account ?? null : null
}

/** Which swap assets the connected wallet can lock, claim and refund. */
export function swapAssets(network: string): SwapAsset[] {
  const rgb = phoneWallet()
  if (!rgb || rgb.network !== network) return []
  return rgb.supportsHtlc() && USDT_CONTRACTS[network] ? ['BTC', 'USDT-RGB'] : ['BTC']
}

export async function swapContext(): Promise<SwapContext> {
  const wallet = await DatabaseService.getInstance().getActiveWallet()
  if (!wallet?.encrypted_mnemonic || wallet.id == null) throw new Error('Unlock your wallet first.')
  const mnemonic = wallet.encrypted_mnemonic
  const rgb = phoneWallet()
  if (!rgb || rgb.ownerKey !== rgbL1WalletKey(mnemonic)) throw new Error('Turn on RGB on this phone to use swaps.')
  if (rgb.network !== 'mutinynet' && rgb.network !== 'mainnet') throw new Error('Swaps are not available on this network.')
  const sdk = await loadSwapSdk()
  const host = await loadRgbL1Host(mnemonic, rgb.network)
  return {
    sdk, mnemonic, rgb, walletId: wallet.id, network: rgb.network,
    esplora: new Esplora(host.indexerUrl.replace(/\/+$/, '')),
    usdt: USDT_CONTRACTS[rgb.network],
    client(makerUrl) {
      const url = normalizeMakerV2Url(makerUrl)
      let client = clients.get(url)
      if (!client) {
        const key = partnerApiKey(url)
        client = key ? sdk.SwapClient.kaleidoMaker(url, key, undefined) : new sdk.SwapClient(url, undefined)
        clients.set(url, client)
      }
      return client
    },
  }
}

export function sdkNetwork(ctx: SwapContext): SwapSdk.Network {
  return ctx.network === 'mainnet' ? ctx.sdk.Network.Mainnet : ctx.sdk.Network.Signet
}

export function sdkChain(ctx: SwapContext): SwapSdk.Chain {
  return ctx.sdk.Chain.Bitcoin.new(ctx.network === 'mainnet' ? ctx.sdk.BitcoinChain.Bitcoin : ctx.sdk.BitcoinChain.BitcoinSignet)
}

export function masterKey(ctx: SwapContext): SwapSdk.SwapMasterKeyInterface {
  return ctx.sdk.SwapMasterKey.fromWalletMnemonic(ctx.mnemonic, undefined, sdkNetwork(ctx))
}
