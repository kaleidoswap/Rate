/**
 * RGB on this phone — KaleidoSwap App
 * -----------------------------------
 * Host config for the engine's `RgbLibWdkAdapter` (protocol RGB_L1), backed by
 * native rgb-lib through ./rgbLibRn.ts. The app's RGB account is either your
 * RGB Lightning node (paired over NWC) or this on-device wallet; the node wins
 * when both are available (see utils/protocol-bridge.ts).
 *
 * Runs on mainnet (the default), Mutinynet, public Signet or Testnet,
 * switchable: each network is a separate RGB wallet with its own balances,
 * ready flag and cloud backup. rgb-lib names a wallet's folder after the seed,
 * not the network, so the network a seed first started on keeps the original
 * folder and every other network gets a folder of its own (`rgbL1DataFolder`).
 * A native build without rgb-lib keeps the old rule: one network per seed.
 * Mutinynet opens as rgb-lib's custom signet (SIGNET_CUSTOM), which earlier builds
 * (rgb-lib 0.3.0-beta.4) opened as plain SIGNET: that is a different wallet, so it
 * has its own folder, ready flag and cloud backup (`rgbL1DataId`); the SIGNET data
 * those builds left is never touched.
 * RGB state can't be rebuilt from the seed alone: ./rgbBackup.ts uploads
 * rgb-lib's encrypted backup to VSS after every change.
 * Disable entirely with EXPO_PUBLIC_RGB_L1=0.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { rgbL1WalletKey } from './rgbL1WalletKey'
export { rgbL1WalletKey } from './rgbL1WalletKey'
import DatabaseService from '../DatabaseService'
import { libNetwork } from './rgbLibRn'

export const RGB_L1_ENABLED = process.env.EXPO_PUBLIC_RGB_L1 !== '0'

/** The app's rgb-lib module (modules/kaleido-rgb), loaded on first use. */
export function rgbLibModule(): typeof import('../../modules/kaleido-rgb') {
  return require('../../modules/kaleido-rgb')
}

/** A JS bundle may run on a native build without rgb-lib. */
export function isRgbLibNativeAvailable(): boolean {
  try {
    return rgbLibModule().isAvailable()
  } catch {
    return false
  }
}

/** The release installed in this native build, including builds used with an over-the-air JS update. */
export function installedRgbLibVersion(): string | null {
  try {
    return rgbLibModule().nativeRgbLibVersion()
  } catch {
    return null
  }
}

/**
 * Whether the native module can open a wallet in a folder of its own. Without
 * it a seed's RGB stays on one network.
 */
export function isRgbL1NetworkSwitchSupported(): boolean {
  if (!isRgbLibNativeAvailable()) return false
  try {
    return rgbLibModule().supportsSubdir() === true
  } catch {
    return false
  }
}

export const RGB_L1_UPDATE_TO_SWITCH = 'Update the app to switch networks.'

export type RgbL1Network = 'mainnet' | 'mutinynet' | 'signet' | 'testnet'
export const RGB_L1_NETWORKS: readonly RgbL1Network[] = ['mainnet', 'mutinynet', 'signet', 'testnet']
/** What a new wallet uses, matching its Spark and Arkade accounts. */
export const RGB_L1_DEFAULT_NETWORK: RgbL1Network = 'mainnet'
export const RGB_L1_NETWORK_LABEL: Record<RgbL1Network, string> = { mainnet: 'Mainnet', mutinynet: 'Mutinynet', signet: 'Signet', testnet: 'Testnet' }

export interface RgbL1Host {
  network: RgbL1Network
  /** Esplora indexer for the chain. */
  indexerUrl: string
  /** RGB proxy that relays consignments between sender and receiver. */
  transportEndpoint: string
}

const RGB_PROXY_V1 = 'rpcs://proxy-v1.kaleidoswap.com/json-rpc'

/** Upgrade the known legacy proxy paths within their original providers. */
const rgbProxyEndpoint = (endpoint?: string) => (endpoint || RGB_PROXY_V1)
  .replace(/^https:/i, 'rpcs:')
  .replace(/^http:/i, 'rpc:')
  .replace(/^rpcs:\/\/proxy\.kaleidoswap\.com\/json-rpc\/?$/i, RGB_PROXY_V1)
  .replace(/^(rpcs:\/\/proxy\.iriswallet\.com)\/0\.2(\/json-rpc\/?$)/i, '$1/1.0$2')

// EXPO_PUBLIC_* vars are inlined at build time only on direct member access.
const DEFAULTS: Record<RgbL1Network, RgbL1Host> = {
  signet: {
    network: 'signet',
    indexerUrl: process.env.EXPO_PUBLIC_RGB_L1_SIGNET_INDEXER_URL || 'https://mempool.space/signet/api',
    transportEndpoint: rgbProxyEndpoint(process.env.EXPO_PUBLIC_RGB_L1_SIGNET_PROXY_ENDPOINT),
  },
  testnet: {
    network: 'testnet',
    indexerUrl: process.env.EXPO_PUBLIC_RGB_L1_TESTNET_INDEXER_URL || 'https://blockstream.info/testnet/api',
    transportEndpoint: rgbProxyEndpoint(process.env.EXPO_PUBLIC_RGB_L1_TESTNET_PROXY_ENDPOINT),
  },
  mainnet: {
    network: 'mainnet',
    indexerUrl: process.env.EXPO_PUBLIC_RGB_L1_MAINNET_INDEXER_URL || 'https://blockstream.info/api',
    transportEndpoint: rgbProxyEndpoint(process.env.EXPO_PUBLIC_RGB_L1_MAINNET_PROXY_ENDPOINT),
  },
  mutinynet: {
    network: 'mutinynet',
    // KaleidoSwap's Esplora for Mutinynet (KaleidoSwap's signet).
    indexerUrl: process.env.EXPO_PUBLIC_RGB_L1_INDEXER_URL || 'https://esplora.mutinynet.kaleidoswap.com',
    transportEndpoint: rgbProxyEndpoint(process.env.EXPO_PUBLIC_RGB_L1_PROXY_ENDPOINT),
  },
}

export function rgbL1Host(network: RgbL1Network): RgbL1Host {
  return DEFAULTS[network]
}

const endpointsKey = (mnemonic: string, network: RgbL1Network) => `rgb-l1-endpoints-v1-${network}-${rgbL1WalletKey(mnemonic)}`

/** The wallet's endpoints: its own indexer/proxy when set in Settings, else the network defaults. */
export async function loadRgbL1Host(mnemonic: string, network: RgbL1Network): Promise<RgbL1Host> {
  const saved = await DatabaseService.getInstance().getSetting(endpointsKey(mnemonic, network))
  let custom: Partial<RgbL1Host> = {}
  try { custom = saved ? JSON.parse(saved) : {} } catch { /* a bad value falls back to the defaults */ }
  // The former Mutinynet default may be stored alongside a custom proxy.
  if (network === 'mutinynet' && typeof custom.indexerUrl === 'string' &&
    /^https:\/\/esplora\.signet\.kaleidoswap\.com\/*$/i.test(custom.indexerUrl.trim())) {
    delete custom.indexerUrl
  }
  return {
    ...DEFAULTS[network],
    ...(custom.indexerUrl ? { indexerUrl: custom.indexerUrl } : {}),
    ...(custom.transportEndpoint ? { transportEndpoint: rgbProxyEndpoint(custom.transportEndpoint) } : {}),
  }
}

/** An Esplora indexer is https; an RGB proxy is rpcs:// (or https://) — plain http only for a local test setup. */
export function validateRgbEndpoint(kind: 'indexer' | 'proxy', value: string): string {
  const v = value.trim()
  const schemes = kind === 'indexer' ? ['https:', 'http:'] : ['rpcs:', 'rpc:', 'https:', 'http:']
  let url: URL
  try { url = new URL(v) } catch { throw new Error(`Enter a valid ${kind === 'indexer' ? 'indexer' : 'proxy'} URL.`) }
  if (!schemes.includes(url.protocol)) throw new Error(`The ${kind} URL must start with ${schemes.map((p) => `${p}//`).join(' or ')}.`)
  return v.replace(/\/+$/, '')
}

/** Saves this wallet's endpoints; null clears them back to the network defaults. */
export async function saveRgbL1Endpoints(mnemonic: string, network: RgbL1Network, endpoints: { indexerUrl: string; transportEndpoint: string } | null): Promise<void> {
  const value = endpoints
    ? JSON.stringify({ indexerUrl: validateRgbEndpoint('indexer', endpoints.indexerUrl), transportEndpoint: validateRgbEndpoint('proxy', endpoints.transportEndpoint) })
    : ''
  await DatabaseService.getInstance().setSetting(endpointsKey(mnemonic, network), value)
}

const settingKey = (mnemonic: string) => `rgb-l1-network-v1-${rgbL1WalletKey(mnemonic)}`
const pinnedKey = (mnemonic: string) => `rgb-l1-pinned-network-v1-${rgbL1WalletKey(mnemonic)}`
const homeKey = (mnemonic: string) => `rgb-l1-home-network-v1-${rgbL1WalletKey(mnemonic)}`
const readyKey = (mnemonic: string, dataId: string) => `rgb-l1-ready-v1-${dataId}-${rgbL1WalletKey(mnemonic)}`
const isNetwork = (v: string | null | undefined): v is RgbL1Network => !!v && (RGB_L1_NETWORKS as readonly string[]).includes(v)

/**
 * The network last chosen for this wallet's RGB on this phone (it stays set
 * when RGB on this phone is turned off again).
 */
export async function pinnedRgbL1Network(mnemonic: string): Promise<RgbL1Network | null> {
  const db = DatabaseService.getInstance()
  const pinned = await db.getSetting(pinnedKey(mnemonic))
  if (isNetwork(pinned)) return pinned
  // Turned on before networks were pinned: that was Mutinynet.
  const current = await db.getSetting(settingKey(mnemonic))
  return isNetwork(current) ? current : null
}

/** The network this wallet runs RGB on, or null when RGB on this phone is off. */
export async function loadRgbL1Network(mnemonic: string): Promise<RgbL1Network | null> {
  if (!RGB_L1_ENABLED) return null
  const saved = await DatabaseService.getInstance().getSetting(settingKey(mnemonic))
  return isNetwork(saved) ? saved : null
}

/**
 * The network whose RGB data is in rgb-lib's original folder for this seed: the
 * first one it started on here. Never changes once set, so data never moves.
 * Wallets from before it was saved: the pinned network if it started, else
 * whichever network did.
 */
export async function rgbL1HomeNetwork(mnemonic: string): Promise<RgbL1Network | null> {
  const db = DatabaseService.getInstance()
  const saved = await db.getSetting(homeKey(mnemonic))
  if (isNetwork(saved)) return saved
  // Only the networks' own wallets (mainnet, Mutinynet as SIGNET) ever used the original folder.
  const started = async (network: RgbL1Network) => (await db.getSetting(readyKey(mnemonic, network))) === '1'
  const pinned = await pinnedRgbL1Network(mnemonic)
  if (pinned && (await started(pinned))) return pinned
  for (const network of RGB_L1_NETWORKS) if (await started(network)) return network
  return null
}

/** Mutinynet's wallet as rgb-lib's custom signet. */
export const RGB_L1_CUSTOM_SIGNET_ID = 'mutinynet-signetcustom'

/**
 * Which RGB wallet `network` opens: the network itself, or RGB_L1_CUSTOM_SIGNET_ID
 * for Mutinynet. Keys the wallet's folder, ready flag and cloud backup.
 */
export function rgbL1DataId(network: RgbL1Network): string {
  return network === 'mutinynet' ? RGB_L1_CUSTOM_SIGNET_ID : network
}

/** Test networks always use their own folders: old Mutinynet SIGNET data may occupy the original one. */
const usesOwnFolder = (network: RgbL1Network) => network !== 'mainnet'

/** The folder rgb-lib keeps a network's wallet in when it isn't in the original one. */
export const rgbL1Subdir = (network: RgbL1Network) => `rgb-${rgbL1DataId(network)}`

/**
 * Where `network`'s RGB data lives: null for rgb-lib's original folder (the home
 * network, or the first network to start), else a folder of its own. Throws on
 * a native build that can't open another folder.
 */
export async function rgbL1DataFolder(mnemonic: string, network: RgbL1Network): Promise<string | null> {
  if (usesOwnFolder(network)) {
    if (!isRgbL1NetworkSwitchSupported()) throw new Error(`RGB on this phone needs an app update for ${RGB_L1_NETWORK_LABEL[network]}.`)
    return rgbL1Subdir(network)
  }
  const home = await rgbL1HomeNetwork(mnemonic)
  if (!home || home === network) return null
  if (!isRgbL1NetworkSwitchSupported()) {
    throw new Error(`RGB on this phone already runs on ${RGB_L1_NETWORK_LABEL[home]} for this wallet. ${RGB_L1_UPDATE_TO_SWITCH}`)
  }
  return rgbL1Subdir(network)
}

/**
 * `rgbL1DataFolder`, saving the home network first when there is none yet. Call
 * right before rgb-lib creates the wallet's data (open or restore).
 */
export async function claimRgbL1DataFolder(mnemonic: string, network: RgbL1Network): Promise<string | null> {
  const db = DatabaseService.getInstance()
  if (!usesOwnFolder(network) && !isNetwork(await db.getSetting(homeKey(mnemonic)))) {
    await db.setSetting(homeKey(mnemonic), (await rgbL1HomeNetwork(mnemonic)) ?? network)
  }
  return rgbL1DataFolder(mnemonic, network)
}

/** A checked restore for this wallet and network. A failed backup cannot claim the folder. */
export function rgbL1Restorer(mnemonic: string, network: RgbL1Network): (path: string, password: string) => Promise<void> {
  return async (path, password) => {
    const lib = rgbLibModule()
    const nativeNetwork = libNetwork(network)
    const keys = await lib.restoreKeys(nativeNetwork, mnemonic)
    const folder = await rgbL1DataFolder(mnemonic, network)
    await lib.restoreBackupForWallet(path, password, folder, nativeNetwork, keys)
    await claimRgbL1DataFolder(mnemonic, network)
  }
}

/**
 * The network this wallet's RGB is stuck on: only on a native build that can't
 * switch, once a network started (or was restored). Null when it can change.
 */
export async function lockedRgbL1Network(mnemonic: string): Promise<RgbL1Network | null> {
  if (isRgbL1NetworkSwitchSupported()) return null
  return rgbL1HomeNetwork(mnemonic)
}

/**
 * Turns RGB on this phone on (on `network`) or off (null). Choosing another
 * network switches to that network's own RGB wallet (see ./engine.ts,
 * `switchRgbL1Network`); a native build that can't switch refuses.
 */
export async function saveRgbL1Network(mnemonic: string, network: RgbL1Network | null): Promise<void> {
  if (network && !isNetwork(network)) throw new Error('Unsupported RGB network.')
  const db = DatabaseService.getInstance()
  if (network) {
    const locked = await lockedRgbL1Network(mnemonic)
    if (locked && locked !== network) {
      throw new Error(`RGB on this phone already runs on ${RGB_L1_NETWORK_LABEL[locked]} for this wallet. ${RGB_L1_UPDATE_TO_SWITCH}`)
    }
    await db.setSetting(pinnedKey(mnemonic), network)
  }
  await db.setSetting(settingKey(mnemonic), network ?? '')
}

/**
 * Whether RGB on this phone has opened for this seed and network here before.
 * Until it has, the first start looks for a cloud backup to restore.
 */
export async function isRgbL1Ready(mnemonic: string, network: RgbL1Network): Promise<boolean> {
  return (await DatabaseService.getInstance().getSetting(readyKey(mnemonic, rgbL1DataId(network)))) === '1'
}

/** The networks this seed's RGB has started on here. */
export async function readyRgbL1Networks(mnemonic: string): Promise<RgbL1Network[]> {
  const ready = await Promise.all(RGB_L1_NETWORKS.map((n) => isRgbL1Ready(mnemonic, n)))
  return RGB_L1_NETWORKS.filter((_, i) => ready[i])
}

export async function markRgbL1Ready(mnemonic: string, network: RgbL1Network): Promise<void> {
  await claimRgbL1DataFolder(mnemonic, network).catch(() => undefined) // a home network, if none yet
  await DatabaseService.getInstance().setSetting(readyKey(mnemonic, rgbL1DataId(network)), '1')
}

/**
 * Password for rgb-lib's encrypted backup, derived from the seed: the file is
 * useless without the seed anyway, and the user has no extra secret to lose.
 */
export function rgbBackupPassword(mnemonic: string): string {
  return bytesToHex(sha256(utf8ToBytes(`kaleidoswap/rgb-l1/backup/v1:${mnemonic.trim()}`)))
}

/** rgb-lib's original folder in the adapter's `dataDir` (see ./rgbLibRn.ts). */
export const RGB_L1_BASE_FOLDER = '.'

/** The adapter config for `manager.connect('RGB_L1', …)`; `folder` from `claimRgbL1DataFolder`. */
export function buildRgbL1Config(mnemonic: string, host: RgbL1Host, folder: string | null = null) {
  return {
    protocol: 'RGB_L1' as const,
    mnemonic,
    network: host.network,
    // The folder inside the app's RGB data folder (modules/kaleido-rgb decides where that is).
    dataDir: folder ?? RGB_L1_BASE_FOLDER,
    indexerUrl: host.indexerUrl,
    transportEndpoint: host.transportEndpoint,
  }
}
