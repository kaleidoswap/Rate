/**
 * rgb-lib on React Native, shaped like the WDK RGB module
 * -------------------------------------------------------
 * The wallet engine's `RgbLibWdkAdapter` (protocol RGB_L1: BTC + RGB assets
 * on-chain, no Lightning) drives a WDK module, `@utexo/wdk-wallet-rgb`, which
 * needs a Node/Bare runtime. On the phone we hand the engine this module
 * instead (see ./engine.ts, `registerWdkModule`): the same `WalletManagerRgb` /
 * account surface, backed by RGB-Tools' rgb-lib bindings through the app's own
 * Expo module, modules/kaleido-rgb (rgb-lib-kotlin on Android, rgb-lib-swift on iOS).
 *
 * Only the calls the adapter makes are implemented. rgb-lib keeps its data in
 * the app's private files; the adapter's `dataDir` names a folder inside them
 * for this wallet (see `rgbLibSubdir`), else rgb-lib's original folder.
 */
import { signWebRgbMessage } from '../webrgb/message'
import { rgbL1WalletKey } from './rgbL1WalletKey'
import type * as RgbLib from '../../modules/kaleido-rgb'
import { RGB_COLLECTIBLE_RECEIVE_AMOUNT_ERROR, RGB_PROXY_V1_RECEIVE_DURATION_ERROR } from '../../utils/rgb-receive'

type RgbModule = typeof RgbLib
type LibNetwork = RgbLib.BitcoinNetwork

export interface RgbLibRnOptions {
  /** App network name: 'mutinynet' is rgb-lib's custom signet (SIGNET_CUSTOM), 'signet' the default one. */
  network: string
  /** A folder name keeps the wallet in its own folder; anything else ('.') uses the original one. */
  dataDir?: string
  indexerUrl?: string
  transportEndpoint?: string
}

/** rgb-lib's network for an app network name. Mutinynet is a custom signet. */
export function libNetwork(network: string): LibNetwork {
  switch (network) {
    case 'mainnet': return 'MAINNET'
    case 'testnet': return 'TESTNET'
    case 'testnet4': return 'TESTNET4'
    case 'regtest': return 'REGTEST'
    case 'signet': return 'SIGNET'
    case 'mutinynet': return 'SIGNET_CUSTOM'
    default: throw new Error(`Unsupported RGB network: ${network}`)
  }
}

/**
 * The usual three schemas plus IFA on test networks. The BFA fork adds BFA on
 * test networks and rejects both IFA and BFA on mainnet.
 */
export function rgbLibSchemas(network: string, supportsBfa = true): RgbLib.AssetSchema[] {
  if (network === 'mainnet') return ['NIA', 'CFA', 'UDA']
  return supportsBfa ? ['NIA', 'CFA', 'UDA', 'IFA', 'BFA'] : ['NIA', 'CFA', 'UDA', 'IFA']
}

/** The folder to open the wallet in, or null for rgb-lib's original folder. */
export function rgbLibSubdir(dataDir?: string | null): string | null {
  return dataDir && /^[A-Za-z0-9_-]{1,64}$/.test(dataDir) ? dataDir : null
}

// rgb-lib only moves an incoming transfer forward (and syncs the chain) when asked;
// reads refresh at most this often so balances stay current without hammering the indexer.
const REFRESH_EVERY_MS = 30_000
const DEFAULT_FEE_RATE = 2
// Proxy v1 tolerates up to five minutes of clock skew on each side.
const PROXY_CLOCK_SKEW_SECONDS = 300
const INVOICE_EXPIRATION_MARGIN_SECONDS = 2 * PROXY_CLOCK_SKEW_SECONDS
// The output a sender creates for a witness invoice: rgb-lib's colorable-UTXO size, above dust.
const WITNESS_OUTPUT_SAT = 1000
// A swap can take days to time out; its payout receive must still be open then.
const HTLC_PAYOUT_SECONDS = 30 * 86_400
/** Recipient IDs may include a chain prefix, e.g. Mutinynet `sbc:wvout:…`. */
const isWitnessRecipient = (recipientId: string) => /(^|:)wvout:/i.test(recipientId)

/**
 * What the wallet offers beyond sending and receiving: each call kaleido-rgb's
 * Wallet has, so a feature the wallet lacks stays hidden instead of failing.
 */
export interface RgbDeviceCapabilities {
  metadata: boolean
  issueUda: boolean
  /** IFA issuance and inflation; rgb-lib refuses IFA on mainnet. */
  issueIfa: boolean
  inflate: boolean
  drain: boolean
  deleteTransfers: boolean
}

type MaybeWallet = { [K in keyof RgbLib.Wallet]?: unknown }

/** The amount a fungible (or inflation-right) assignment carries. */
const assignmentAmount = (a: RgbLib.Assignment): number | undefined => ('amount' in a ? a.amount : undefined)

/** 'RECEIVE_WITNESS' → 'ReceiveWitness', as the RGB node names transfer kinds and statuses. */
function pascal(value: string): string {
  return value.toLowerCase().replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase())
}

function invalidInvoice(message: string): Error {
  return Object.assign(new Error(message), { code: 'RGB_INVOICE_INVALID' })
}

/** The account the adapter talks to, over one native rgb-lib wallet. */
export class RgbLibRnAccount {
  private lastRefresh = 0
  private refreshing: Promise<boolean> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private udaIds = new Set<string>()
  private readonly supportsBfa: boolean

  constructor(
    private readonly lib: RgbModule,
    private readonly wallet: RgbLib.Wallet,
    private readonly transportEndpoint: string,
    /** Called after anything that changes what a backup holds (send, receive, settle). */
    private readonly onChange: () => void = () => undefined,
    /** App network name ('mainnet', 'mutinynet', …). */
    readonly network: string = '',
    /** Diagnostics (./rgbDiagnostics.ts): background failures nobody awaits. */
    private readonly onEvent: (stage: string, detail?: string) => void = () => undefined,
    readonly ownerKey?: string,
    readonly signMessage?: (message: string) => string,
  ) {
    this.supportsBfa = lib.supportsBfa?.() === true
  }

  private schemas(): RgbLib.AssetSchema[] {
    return rgbLibSchemas(this.network, this.supportsBfa)
  }

  capabilities(): RgbDeviceCapabilities {
    const w = this.wallet as MaybeWallet
    const has = (name: keyof RgbLib.Wallet) => typeof w[name] === 'function'
    const ifa = this.schemas().includes('IFA')
    return {
      metadata: has('getAssetMetadata'),
      issueUda: has('issueAssetUda'),
      issueIfa: ifa && has('issueAssetIfa'),
      inflate: ifa && has('inflate'),
      drain: has('drainTo'),
      deleteTransfers: has('deleteTransfers'),
    }
  }

  /**
   * rgb-lib keeps one local database: its calls run one at a time, in the order
   * they were made, whichever screen or background job makes them.
   */
  private serial<T>(call: () => Promise<T>): Promise<T> {
    const run = this.queue.then(call)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** Advance pending transfers and sync, at most every REFRESH_EVERY_MS (or now with force). True when a transfer moved. */
  private async refresh(force = false): Promise<boolean> {
    if (this.refreshing) return this.refreshing
    if (!force && Date.now() - this.lastRefresh < REFRESH_EVERY_MS) return false
    this.refreshing = (async () => {
      try {
        const updated = await this.serial(async () => {
          const result = await this.wallet.refresh(null, [], false)
          // refresh() only reaches the chain for pending transfers: sync, or BTC deposits stay unseen.
          await this.wallet.sync().catch((e) => this.onEvent('sync_failed', errorText(e)))
          return result
        })
        this.lastRefresh = Date.now()
        const moved = !!updated && Object.keys(updated).length > 0
        if (moved) this.onChange() // a transfer moved: settle, receive, fail
        return moved
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  /** The check of pending transfers under way, which holds every other call; null when idle. */
  transferCheck(): Promise<unknown> | null {
    return this.refreshing
  }

  /** Advance pending transfers now (Receive and the asset screen poll this). True when one moved. */
  refreshTransfers(): Promise<boolean> {
    return this.refresh(true)
  }

  /** The adapter's readiness probe and BTC balance source: `{ address, btcBalance }`. */
  async registerWallet(): Promise<{ address: string; btcBalance: RgbLib.BtcBalance }> {
    // A failed sync still leaves the last known balance.
    await this.refresh().catch((e) => this.onEvent('refresh_failed', errorText(e)))
    const address = await this.serial(() => this.wallet.getAddress())
    const btcBalance = await this.serial(() => this.wallet.getBtcBalance(true))
    return { address, btcBalance }
  }

  getAddress(): Promise<string> {
    return this.serial(() => this.wallet.getAddress())
  }

  // The adapter calls these without awaiting: never let them reject.
  refreshWallet(): Promise<void> {
    return this.refresh(true).then(() => undefined, (e) => this.onEvent('refresh_failed', errorText(e)))
  }

  syncWallet(): Promise<void> {
    return this.serial(() => this.wallet.sync()).catch((e) => this.onEvent('sync_failed', errorText(e)))
  }

  /**
   * Sync with the chain, then the BTC balance, as one queued call. Receive polls this to see
   * a deposit while it is still in the mempool (`future` above `settled`); unlike
   * registerWallet it does not also move every pending transfer, which can take far longer.
   */
  syncedBtcBalance(): Promise<RgbLib.BtcBalance> {
    return this.serial(async () => {
      await this.wallet.sync()
      return this.wallet.getBtcBalance(true)
    })
  }

  /**
   * Every asset under `nia`, the list the adapter reads: NIA, IFA and BFA tokens, CFA named
   * by their name, and UDA collectibles (one unit each).
   */
  async listAssets(): Promise<RgbLib.Assets> {
    await this.refresh().catch(() => undefined)
    const assets = await this.serial(() => this.wallet.listAssets(this.schemas()))
    const cfa = (assets.cfa ?? []).map((a) => ({ ...a, ticker: a.name }))
    const ifa = (assets.ifa ?? []).map((a) => ({ ...a, issuedSupply: a.knownCirculatingSupply ?? a.initialSupply }))
    const bfa = (assets.bfa ?? []).map((a) => ({ ...a, assetSchema: 'BFA' as const, ticker: a.ticker ?? a.name, issuedSupply: a.knownCirculatingSupply }))
    const uda = (assets.uda ?? []).map((a) => ({ ...a, issuedSupply: 1 }))
    this.udaIds = new Set(uda.map((a) => a.assetId))
    return { ...assets, nia: [...(assets.nia ?? []), ...cfa, ...ifa, ...bfa, ...uda] as RgbLib.AssetNia[] }
  }

  /**
   * An RGB invoice. No asset id receives any asset (a new one); amount 0 asks for any
   * amount. Witness by default: the sender creates the output, so no colorable UTXO
   * is needed here. Takes the engine's camelCase options and the node's snake_case
   * ones (Receive passes the latter), and answers in both.
   */
  async receiveAsset(params: {
    assetId?: string | null; asset_id?: string | null
    amount?: number
    witness?: boolean
    durationSeconds?: number; duration_seconds?: number
    minConfirmations?: number; min_confirmations?: number
  } = {}, beforeCommit?: () => void) {
    const assetId = params.assetId ?? params.asset_id ?? null
    const duration = params.durationSeconds ?? params.duration_seconds ?? null
    if (this.supportsBfa && duration !== null &&
      (!Number.isSafeInteger(duration) || duration <= PROXY_CLOCK_SKEW_SECONDS + INVOICE_EXPIRATION_MARGIN_SECONDS)) {
      throw invalidInvoice(RGB_PROXY_V1_RECEIVE_DURATION_ERROR)
    }
    const amount = params.amount ?? 0
    const collectible = assetId !== null && this.udaIds.has(assetId)
    if (collectible && amount > 0 && amount !== 1) {
      throw invalidInvoice(RGB_COLLECTIBLE_RECEIVE_AMOUNT_ERROR)
    }
    const assignment: RgbLib.Assignment = amount > 0
      ? (collectible ? { type: 'NON_FUNGIBLE' } : { type: 'FUNGIBLE', amount })
      : { type: 'ANY' }
    const receive = params.witness === false ? this.wallet.blindReceive.bind(this.wallet) : this.wallet.witnessReceive.bind(this.wallet)
    const transportEndpoints = [this.transportEndpoint]
    const receiveArgs = [
      assetId, assignment, duration,
      transportEndpoints, params.minConfirmations ?? params.min_confirmations ?? 1,
    ] as const
    const data = await this.serial(() => {
      beforeCommit?.()
      return this.supportsBfa ? receive(...receiveArgs, 'REQUIRED') : receive(...receiveArgs)
    })
    this.onChange()
    return { ...data, recipient_id: data.recipientId, expiration_timestamp: data.expirationTimestamp }
  }

  /** Proxy v1 needs a verifiable recipient and time to collect its acknowledgement. */
  private proxySendExpiration(invoice: RgbLib.InvoiceData): number {
    const expiry = invoice.expirationTimestamp
    if (!invoice.transportEndpoints?.length || !invoice.publicKey || !/^[a-f0-9]{64}$/i.test(invoice.publicKey)
        || !invoice.encryption || expiry == null || !Number.isSafeInteger(expiry)) {
      throw invalidInvoice('This RGB request needs a proxy v1 invoice with encryption and an expiry. Ask the recipient for a new invoice.')
    }
    const now = Math.floor(Date.now() / 1000)
    if (expiry <= now) throw invalidInvoice('This RGB invoice has expired. Ask the recipient for a new invoice.')
    const operationExpiry = Math.min(now + this.lib.DEFAULT_SEND_SECONDS, expiry - INVOICE_EXPIRATION_MARGIN_SECONDS)
    if (operationExpiry <= now + PROXY_CLOCK_SKEW_SECONDS) {
      throw invalidInvoice('This RGB invoice needs more than 15 minutes remaining. Ask the recipient for a new invoice.')
    }
    return operationExpiry
  }

  private checkInvoiceAssignment(invoice: RgbLib.InvoiceData): void {
    const type = invoice.assignment?.type
    if (type === 'LINK_RIGHT' || type === 'MINT_RIGHT' || type === 'INFLATION_RIGHT') {
      throw invalidInvoice('This RGB invoice requests an asset right. Ask the recipient for an asset payment invoice.')
    }
  }

  /** Send an RGB asset to an invoice (the adapter's `sendAsset`). */
  async transfer(params: {
    token: string
    recipient: string
    amount: number
    feeRate?: number
    minConfirmations?: number
    witnessData?: { amountSat: number; blinding?: string }
  }, beforeCommit?: () => void): Promise<RgbLib.OperationResult> {
    const invoice = await this.lib.decodeInvoice(params.recipient)
    if (invoice.expirationTimestamp != null && invoice.expirationTimestamp <= Math.floor(Date.now() / 1000)) {
      throw invalidInvoice('This RGB invoice has expired. Ask the recipient for a new invoice.')
    }
    if (this.network && invoice.network !== libNetwork(this.network)) {
      throw Object.assign(new Error('This RGB invoice belongs to a different network. Switch to the recipient’s network.'), { code: 'RGB_INVOICE_INVALID' })
    }
    if (invoice.assetId && invoice.assetId !== params.token) throw Object.assign(new Error('The invoice asks for a different asset.'), { code: 'RGB_INVOICE_INVALID' })
    // rgb-lib uses Fungible(0) for an open-amount invoice tied to a fungible asset.
    if (invoice.assignment?.type === 'FUNGIBLE' && invoice.assignment.amount > 0 && invoice.assignment.amount !== params.amount) {
      throw Object.assign(new Error('The invoice asks for a different amount.'), { code: 'RGB_INVOICE_INVALID' })
    }
    this.checkInvoiceAssignment(invoice)
    // An OTA JS bundle can run on an older BFA native binary (e.g. bfa.7 vs bfa.8)
    // whose rgb-lib already requires senderTransportEndpoint on send().
    const nativeVer = (this.lib as { nativeRgbLibVersion?: () => string | null }).nativeRgbLibVersion?.() ?? ''
    const hasProxyV1Fields = Boolean(invoice.publicKey || invoice.encryption)
    const proxyV1Send = this.supportsBfa || hasProxyV1Fields
    const needsSenderEndpoint = proxyV1Send || /-bfa\b/i.test(nativeVer)
    if (proxyV1Send) this.proxySendExpiration(invoice)
    const endpoints = invoice.transportEndpoints?.length ? invoice.transportEndpoints : [this.transportEndpoint]
    // A witness invoice asks the sender to create the receiving output: fund it with
    // rgb-lib's usual colorable-UTXO size unless the caller chose otherwise.
    const witnessData = params.witnessData ?? (isWitnessRecipient(invoice.recipientId) ? { amountSat: WITNESS_OUTPUT_SAT } : undefined)
    // A collectible moves whole: a UDA is sent as its one non-fungible unit.
    const nonFungible = this.udaIds.has(params.token) || invoice.assignment?.type === 'NON_FUNGIBLE'
    const recipient: RgbLib.Recipient = {
      recipientId: invoice.recipientId,
      assignment: nonFungible ? { type: 'NON_FUNGIBLE' } : { type: 'FUNGIBLE', amount: params.amount },
      transportEndpoints: endpoints,
      ...(witnessData ? { witnessData } : {}),
      ...(proxyV1Send ? { publicKey: invoice.publicKey, encryption: invoice.encryption, expirationTimestamp: invoice.expirationTimestamp } : {}),
    }
    const result = await this.serial(async () => {
      // A queued refresh/backup may have held the wallet beyond the invoice deadline.
      if (invoice.expirationTimestamp != null && invoice.expirationTimestamp <= Math.floor(Date.now() / 1000)) {
        throw invalidInvoice('This RGB invoice has expired. Ask the recipient for a new invoice.')
      }
      beforeCommit?.()
      const recipients = { [params.token]: [recipient] }
      const feeRate = params.feeRate ?? DEFAULT_FEE_RATE
      const minConfirmations = params.minConfirmations ?? 1
      if (proxyV1Send) {
        return this.wallet.send(recipients, false, feeRate, minConfirmations, this.proxySendExpiration(invoice), this.transportEndpoint)
      }
      if (needsSenderEndpoint && this.transportEndpoint) {
        return this.wallet.send(recipients, false, feeRate, minConfirmations, invoice.expirationTimestamp ?? undefined, this.transportEndpoint)
      }
      try {
        return await this.wallet.send(
          recipients, false, feeRate, minConfirmations,
          ...(invoice.expirationTimestamp != null ? [invoice.expirationTimestamp] : []),
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (this.transportEndpoint && /missing sender transport endpoint/i.test(msg)) {
          return this.wallet.send(recipients, false, feeRate, minConfirmations, invoice.expirationTimestamp ?? undefined, this.transportEndpoint)
        }
        throw err
      }
    })
    this.lastRefresh = 0 // the next read picks the transfer up
    this.onChange()
    return result
  }

  /** Reads invoice terms even when the invoice is no longer payable. */
  inspectInvoice(invoice: string): Promise<RgbLib.InvoiceData> {
    return this.lib.decodeInvoice(invoice)
  }

  /** An RGB invoice decoded on the device, in the RGB node's shape (what Send reads). */
  async decodeRgbInvoice(invoice: string) {
    const d = await this.lib.decodeInvoice(invoice)
    this.checkInvoiceAssignment(d)
    if (this.supportsBfa) this.proxySendExpiration(d)
    const assignment: RgbLib.Assignment = d.assignment?.type === 'FUNGIBLE' && d.assignment.amount === 0 ? { type: 'ANY' } : d.assignment
    const fungible = assignment?.type === 'FUNGIBLE' && assignment.amount
    return {
      ...d,
      asset_id: d.assetId,
      recipient_id: d.recipientId,
      transport_endpoints: d.transportEndpoints,
      expiration_timestamp: d.expirationTimestamp,
      ...(d.publicKey ? { public_key: d.publicKey } : {}),
      assignment: fungible ? { type: 'Fungible', value: fungible } : { type: pascal(assignment?.type ?? 'ANY') },
    }
  }

  /** Plain BTC on-chain send; resolves to the txid. */
  async sendTransaction(params: { to: string; value: number; feeRate?: number }): Promise<string> {
    const txid = await this.serial(() => this.wallet.sendBtc(params.to, params.value, params.feeRate ?? DEFAULT_FEE_RATE))
    this.onChange()
    return txid
  }

  /** BTC history, with rgb-lib's confirmation time in the shape the adapter reads. */
  async listTransactions() {
    const txs = await this.serial(() => this.wallet.listTransactions(true))
    return txs.map((t) => ({ ...t, confirmation_time: t.confirmationTime ? { timestamp: t.confirmationTime.timestamp } : undefined }))
  }

  /** Transfers in the node's shape (Activity reads `kind`, `status`, `created_at`, `requested_assignment.value`). */
  async listTransfers(assetId: string | null) {
    const transfers = await this.serial(() => this.wallet.listTransfers(assetId))
    return transfers.map((t) => ({
      ...t,
      kind: pascal(t.kind),
      status: pascal(t.status),
      created_at: t.createdAt,
      updated_at: t.updatedAt,
      requested_assignment: t.requestedAssignment ? { ...t.requestedAssignment, value: assignmentAmount(t.requestedAssignment) } : undefined,
      batch_transfer_idx: t.batchTransferIdx,
      recipient_id: t.recipientId,
      amount: t.assignments?.reduce((sum, a) => sum + (assignmentAmount(a) ?? 0), 0),
    }))
  }

  /**
   * Marks a transfer still waiting for its counterparty as failed, which frees
   * what it reserved (rgb-lib refuses any other). True when it was failed.
   */
  async failTransfer(batchTransferIdx: number): Promise<boolean> {
    const failed = await this.serial(() => this.wallet.failTransfers(batchTransferIdx, false, false))
    this.lastRefresh = 0
    if (failed) this.onChange()
    return failed
  }

  /** Removes a failed transfer from the wallet's history (rgb-lib refuses any other). */
  async deleteTransfer(batchTransferIdx: number): Promise<boolean> {
    const deleted = await this.serial(() => this.wallet.deleteTransfers(batchTransferIdx, false))
    if (deleted) this.onChange()
    return deleted
  }

  /** Removes every failed transfer. True when any was removed. */
  async deleteFailedTransfers(): Promise<boolean> {
    const deleted = await this.serial(() => this.wallet.deleteTransfers(null, false))
    if (deleted) this.onChange()
    return deleted
  }

  /** An asset's contract data and its media file when the wallet holds one. */
  async getAssetMetadata(assetId: string): Promise<RgbLib.Metadata & { assetId: string; media?: RgbLib.Media }> {
    const metadata = await this.serial(() => this.wallet.getAssetMetadata(assetId))
    const media = await this.assetMedia(assetId).catch(() => undefined)
    return { ...metadata, assetId, ...(media ? { media } : {}) }
  }

  private async assetMedia(assetId: string): Promise<RgbLib.Media | undefined> {
    const assets = await this.serial(() => this.wallet.listAssets(this.schemas()))
    const found = [...(assets.cfa ?? []), ...(assets.uda ?? []), ...(assets.ifa ?? []), ...(assets.bfa ?? [])].find((a) => a.assetId === assetId)
    if (!found) return undefined
    return found.media ?? ('token' in found ? found.token?.media ?? undefined : undefined)
  }

  /** A Unique Digital Asset (one collectible), optionally with a media file at a local path. */
  async issueAssetUda(params: {
    ticker: string; name: string; details?: string | null; precision?: number
    mediaFilePath?: string | null; attachmentsFilePaths?: string[]
  }): Promise<RgbLib.AssetUda> {
    const asset = await this.serial(() => this.wallet.issueAssetUda(
      params.ticker, params.name, params.details || null, params.precision ?? 0,
      params.mediaFilePath ?? null, params.attachmentsFilePaths ?? [],
    ))
    this.udaIds.add(asset.assetId)
    this.onChange()
    return asset
  }

  /** An Inflatable Fungible Asset: `inflationAmounts` are the rights to issue more later. */
  async issueAssetIfa(params: {
    ticker: string; name: string; precision: number; amounts: number[]
    inflationAmounts: number[]; rejectListUrl?: string | null
  }): Promise<RgbLib.AssetIfa> {
    const asset = await this.serial(() => this.wallet.issueAssetIfa(
      params.ticker, params.name, params.precision, params.amounts,
      params.inflationAmounts, params.rejectListUrl ?? null,
    ))
    this.onChange()
    return asset
  }

  /** How much more of an IFA asset this wallet may still issue: its unspent inflation rights. */
  async inflationRights(assetId: string): Promise<number> {
    const unspents = await this.serial(() => this.wallet.listUnspents(false, true))
    return unspents.reduce((sum, u) => sum + (u.rgbAllocations ?? [])
      .filter((a) => a.assetId === assetId && a.assignment?.type === 'INFLATION_RIGHT')
      .reduce((s, a) => s + (assignmentAmount(a.assignment) ?? 0), 0), 0)
  }

  /** Issues more of an IFA asset using its inflation rights; broadcasts a transaction. */
  async inflate(params: { assetId: string; inflationAmounts: number[]; feeRate?: number; minConfirmations?: number }): Promise<RgbLib.OperationResult> {
    const result = await this.serial(() => this.wallet.inflate(
      params.assetId, params.inflationAmounts, params.feeRate ?? DEFAULT_FEE_RATE, params.minConfirmations ?? 1,
    ))
    this.lastRefresh = 0
    this.onChange()
    return result
  }

  /** Sends all plain bitcoin to `address`; outputs holding assets stay. */
  async drainTo(params: { address: string; feeRate?: number }): Promise<string> {
    const txid = await this.serial(() => this.wallet.drainTo(params.address, params.feeRate ?? DEFAULT_FEE_RATE))
    this.lastRefresh = 0
    this.onChange()
    return txid
  }

  listUnspents(): Promise<RgbLib.Unspent[]> {
    return this.serial(() => this.wallet.listUnspents(false, true))
  }

  async refreshForWebRgb(assetId: string | undefined, guard: () => void): Promise<boolean> {
    return this.serial(async () => {
      guard()
      const result = Object.values(await this.wallet.refresh(assetId ?? null, [], false))
      const moved = result.some(entry => entry.updatedStatus != null)
      if (moved) this.onChange()
      if (result.some(entry => entry.failure)) throw new Error('Could not refresh one or more transfers.')
      return moved
    })
  }

  supportsReceivedMint(): boolean {
    return this.schemas().includes('BFA') && this.lib.supportsReceivedMint?.() === true
  }

  async getReceivedMintForInvoice(invoice: string, guard: () => void) {
    const reject = (reason: string): never => { throw Object.assign(new Error(reason), { code: 'INVALID_PARAMS' }) }
    return this.serial(async () => {
      guard()
      const decoded = await this.lib.decodeInvoice(invoice)
      if (decoded.network !== libNetwork(this.network)) reject('Wrong invoice network.')
      const ownedReceive = async () => {
        const records = (await this.wallet.listTransfers(null)).filter(t =>
          (t.kind === 'RECEIVE_WITNESS' || t.kind === 'RECEIVE_BLIND') &&
          t.recipientId === decoded.recipientId)
        // bfa.8 keys checked terms and the consignment file by recipient. Two
        // invoices sharing that recipient cannot be distinguished by this build.
        if (records.length !== 1 || records[0].invoiceString !== invoice) reject('Unknown or ambiguous receive invoice.')
        const transfer = records[0]
        if (transfer.status === 'FAILED' || (decoded.expirationTimestamp !== null &&
            decoded.expirationTimestamp <= Date.now() / 1000)) reject('This receive has failed or expired.')
        return transfer
      }
      const before = await ownedReceive()
      guard()
      const statuses: RgbLib.RefreshTransferStatus[] = ['WAITING_COUNTERPARTY', 'WAITING_SAFE_HEIGHT', 'WAITING_BROADCAST', 'WAITING_CONFIRMATIONS']
      const result = await this.wallet.refresh(decoded.assetId, statuses.map(status => ({ status, incoming: true })), false)
      if (Object.values(result).some(r => r.updatedStatus != null)) this.onChange()
      if (result[before.batchTransferIdx]?.failure) reject('The wallet could not verify the incoming consignment.')
      const transfer = await ownedReceive()
      if (transfer.batchTransferIdx !== before.batchTransferIdx) reject('The receive changed during refresh.')
      guard()
      const terms = await this.wallet.checkedMint(decoded.recipientId, transfer.consignmentPath)
      if (!terms) return null
      if (decoded.assetId && terms.assetId !== decoded.assetId) reject('The checked mint is for another asset.')
      if (decoded.assignment.type === 'FUNGIBLE' && decoded.assignment.amount > 0 &&
          terms.amount !== String(decoded.assignment.amount)) reject('The checked mint has a different amount.')
      return { ...terms, invoice, recipientId: decoded.recipientId, network: this.network,
        ...(transfer.txid ? { txid: transfer.txid } : {}) }
    })
  }

  supportsUtxoReview(): boolean {
    return this.lib.supportsUtxoReview?.() === true
  }

  /** Prepare, inspect, then sign the same wallet-generated transaction, serialized with other spends. */
  async createReviewedUtxos(num: number, size: number, feeRate: number,
    review: (tx: Pick<RgbLib.RgbUtxoPreview, 'feeSat' | 'outputs'>) => Promise<void>, guard: () => void): Promise<number> {
    const created = await this.serial(async () => {
      guard()
      const preview = await this.wallet.previewCreateUtxos(num, size, feeRate)
      await review({ feeSat: preview.feeSat, outputs: preview.outputs })
      guard()
      return this.wallet.finishCreateUtxos(preview.psbt)
    })
    this.lastRefresh = 0
    this.onChange()
    return created
  }

  /** Colorable UTXOs for receiving assets; broadcasts a transaction. */
  async createUtxos(params: { num?: number; size?: number; feeRate?: number; upTo?: boolean } = {}): Promise<number> {
    const created = await this.serial(() => this.wallet.createUtxos(params.upTo ?? true, params.num ?? 5, params.size ?? null, params.feeRate ?? DEFAULT_FEE_RATE))
    this.lastRefresh = 0
    this.onChange()
    return created
  }

  signPsbt(psbt: string): Promise<string> {
    return this.serial(() => this.wallet.signPsbt(psbt))
  }

  async issueAssetNia(params: { ticker: string; name: string; precision: number; amounts: number[] }): Promise<RgbLib.AssetNia> {
    const asset = await this.serial(() => this.wallet.issueAssetNia(params.ticker, params.name, params.precision, params.amounts))
    this.onChange()
    return asset
  }

  /** A Collectible Fungible Asset: a name and optional details, no ticker. */
  async issueAssetCfa(params: { name: string; details?: string | null; precision: number; amounts: number[]; filePath?: string | null }): Promise<RgbLib.AssetCfa> {
    const asset = await this.serial(() => this.wallet.issueAssetCfa(params.name, params.details || null, params.precision, params.amounts, params.filePath ?? null))
    this.onChange()
    return asset
  }

  /** Whether this wallet can hold, claim and refund assets locked in a swap. */
  supportsHtlc(): boolean {
    return this.schemas().includes('BFA') && this.lib.supportsHtlc?.() === true
  }

  /** Locks an asset in a swap's HTLC. The maker gets the consignment from the caller, never from a proxy. */
  async lockHtlc(params: { assetId: string; amount: number; recipientId: string; blinding: string; htlcSat: number; minConfirmations: number; feeRate?: number }): Promise<string> {
    const recipient: RgbLib.Recipient = {
      recipientId: params.recipientId,
      assignment: { type: 'FUNGIBLE', amount: params.amount },
      witnessData: { amountSat: params.htlcSat, blinding: params.blinding },
      transportEndpoints: [],
      encryption: 'UNSUPPORTED',
    }
    const sent = await this.serial(() => this.wallet.send({ [params.assetId]: [recipient] }, true, params.feeRate ?? DEFAULT_FEE_RATE, params.minConfirmations))
    this.lastRefresh = 0
    this.onChange()
    return sent.txid
  }

  /** The transaction of this wallet's own lock to `recipientId`, if it was sent. */
  async htlcLockTxid(assetId: string, recipientId: string): Promise<string | null> {
    const transfers = await this.serial(() => this.wallet.listTransfers(assetId))
    return transfers.find((t) => t.kind === 'SEND' && t.status !== 'FAILED' && t.recipientId === recipientId)?.txid ?? null
  }

  sentConsignment(assetId: string, txid: string): Promise<string> {
    return this.serial(() => this.wallet.sentConsignment(assetId, txid))
  }

  /** False while the lock needs more confirmations. */
  async acceptHtlcLock(lock: RgbLib.HtlcLock): Promise<boolean> {
    let assignments: RgbLib.Assignment[]
    try {
      assignments = await this.serial(() => this.wallet.htlcAcceptLock(lock))
    } catch (e) {
      if (/insufficient.?confirmations/i.test(errorText(e))) return false
      throw e
    }
    this.onChange()
    if (assignments.length !== 1 || assignmentAmount(assignments[0]) !== lock.amount || assignments[0].type !== 'FUNGIBLE') {
      throw new Error('The swap lock does not hold the agreed amount.')
    }
    return true
  }

  /**
   * An address of this wallet for a swap payout, valid long enough to outlive the swap.
   * No proxy: `htlcProvideReceive` only fills a receive made for a direct hand-over.
   */
  async htlcPayoutAddress(assetId: string): Promise<string> {
    const receive = await this.serial(() => this.wallet.witnessReceive(assetId, { type: 'ANY' }, HTLC_PAYOUT_SECONDS, [], 1))
    this.onChange()
    if (!receive.address) throw new Error('The RGB wallet returned no payout address.')
    return receive.address
  }

  /**
   * Colors the spend of a swap lock so the whole amount goes to `outputIndex`.
   * Spends prepared earlier that were never broadcast are dropped first.
   */
  async prepareHtlcSpend(spend: RgbLib.HtlcSpend): Promise<RgbLib.HtlcOperation> {
    const operation = await this.serial(async () => {
      for (const stale of await this.wallet.htlcOperationsSpending(spend.txid, spend.vout)) {
        if (stale.status !== 'PREPARED') continue
        if (stale.broadcast !== 'NOT_ATTEMPTED') throw new Error(`The RGB wallet already sent ${stale.txid} for this swap.`)
        await this.wallet.htlcAbort(stale.operationId)
      }
      const prepared = await this.wallet.htlcPrepareSpend(spend)
      const found = (await this.wallet.htlcOperationsSpending(spend.txid, spend.vout)).find((o) => o.operationId === prepared.operationId)
      const [allocation, ...rest] = prepared.allocations
      const whole = !rest.length && allocation?.vout === spend.outputIndex && allocation.assetId === spend.assetId
        && allocation.assignment.type === 'FUNGIBLE' && allocation.assignment.amount === spend.amount
      if (!found || !whole) {
        await this.wallet.htlcAbort(prepared.operationId)
        throw new Error('The RGB wallet did not assign the whole swap amount to this wallet.')
      }
      return found
    })
    this.onChange()
    return operation
  }

  markHtlcBroadcast(operationId: string): Promise<void> {
    return this.serial(() => this.wallet.htlcMarkBroadcast(operationId))
  }

  htlcOperation(txid: string): Promise<RgbLib.HtlcOperation | null> {
    return this.serial(() => this.wallet.htlcOperation(txid))
  }

  abortHtlcSpend(operationId: string): Promise<void> {
    return this.serial(() => this.wallet.htlcAbort(operationId))
  }

  /** After the spend is out: moves it into the wallet and hands its consignment to the payout receive. Safe to repeat. */
  async finishHtlcSpend(txid: string, assetId: string): Promise<void> {
    await this.serial(async () => {
      const operation = await this.wallet.htlcOperation(txid)
      if (!operation) throw new Error(`The RGB wallet has no record of ${txid}.`)
      if (operation.status === 'PREPARED') await this.wallet.htlcApply(operation.operationId)
      try {
        await this.wallet.htlcProvideReceive(operation.operationId, assetId)
      } catch (e) {
        const received = (await this.wallet.listTransfers(assetId)).some((t) => t.txid === txid && t.kind.startsWith('RECEIVE')
          && (t.status === 'WAITING_CONFIRMATIONS' || t.status === 'SETTLED'))
        if (!received) throw e
      }
    })
    this.lastRefresh = 0
    this.onChange()
  }

  /** Encrypted backup of everything the seed can't rebuild (RGB state, consignments). */
  backup(path: string, password: string): Promise<void> {
    return this.serial(() => this.wallet.backup(path, password))
  }

  /** True when the wallet changed since its last backup. */
  backupRequired(): Promise<boolean> {
    return this.serial(() => this.wallet.backupInfo())
  }

  dispose(): Promise<void> {
    return this.serial(() => this.wallet.close())
  }
}

const errorText = (e: unknown): string => {
  const err = e as { code?: unknown; message?: unknown } | null
  const message = typeof err?.message === 'string' ? err.message : String(e)
  return typeof err?.code === 'string' && err.code.startsWith('ERR_RGB_') && !message.includes(err.code) ? `${err.code}: ${message}` : message
}

const hostOf = (url: string): string => {
  try { return new URL(url).host || url } catch { return url }
}

/** Opening a wallet and going online (a full scan) never takes this long when it works. */
export const RGB_OPEN_TIMEOUT_MS = 180_000

/** Wallet folders (subdir/fingerprint) this JS runtime has open, and how many times: their runtime lock may be live. */
const openWallets = new Map<string, number>()
const markOpen = (key: string) => { openWallets.set(key, (openWallets.get(key) ?? 0) + 1) }
const markClosed = (key: string) => {
  const left = (openWallets.get(key) ?? 1) - 1
  if (left > 0) openWallets.set(key, left)
  else openWallets.delete(key)
}
const walletKey = (subdir: string | null, fingerprint: string) => `${subdir ?? ''}/${fingerprint}`

export interface RgbLibRnHooks {
  /** After anything that changes what a backup holds. */
  onChange?: () => void
  /** Each step of opening the wallet and background failures (./rgbDiagnostics.ts). */
  onEvent?: (stage: string, detail?: string) => void
  /**
   * Removes rgb-lib's runtime lock a killed process left in the wallet's folder
   * (rgb-lib would wait an hour for it). Called only for a folder this runtime
   * doesn't have open. True when one was removed.
   */
  clearStaleLock?: (subdir: string | null, masterFingerprint: string) => Promise<boolean>
  openTimeoutMs?: number
  /** Trusted proxy and chain options for the BFA wallet to validate transfers. */
  onlineOptions?: (network: string) => RgbLib.OnlineOptions | undefined
}

/**
 * Builds the module the engine's `loadWdkModule('@utexo/wdk-wallet-rgb')` returns.
 * `load` is a lazy `require` of modules/kaleido-rgb, so the native module is touched
 * only when the RGB account connects.
 */
export function createRgbLibRnModule(load: () => RgbModule, hooks: RgbLibRnHooks = {}) {
  const emit = (stage: string, detail?: string) => { try { hooks.onEvent?.(stage, detail) } catch { /* diagnostics never break a call */ } }

  class WalletManagerRgb {
    private account: RgbLibRnAccount | null = null
    private opening: Promise<RgbLibRnAccount> | null = null
    private disposed = false

    constructor(
      private readonly mnemonic: string,
      private readonly options: RgbLibRnOptions,
    ) {}

    async getAccount(): Promise<RgbLibRnAccount> {
      if (this.account) return this.account
      if (!this.opening) {
        const opening = this.open()
        this.opening = opening
        // An open that finishes after its caller gave up (timeout) or after dispose is closed.
        opening.then((account) => {
          if (this.disposed) void account.dispose().catch(() => undefined)
          else this.account = account
        }, () => undefined).finally(() => { if (this.opening === opening) this.opening = null })
      }
      const timeoutMs = hooks.openTimeoutMs ?? RGB_OPEN_TIMEOUT_MS
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = Object.assign(new Error(
            `RGB on this phone didn't open within ${Math.round(timeoutMs / 1000)} s. The indexer (${hostOf(this.options.indexerUrl ?? '')}) may be slow or unreachable, `
            + 'or the wallet is waiting on a lock left by an earlier run. Try again, or export the RGB diagnostics from Settings › RGB.',
          ), { code: 'ERR_RGB_OPEN_TIMEOUT' })
          emit('open_timeout', `${this.options.network} after ${timeoutMs} ms`)
          reject(err)
        }, timeoutMs)
      })
      try {
        return await Promise.race([this.opening, timeout])
      } finally {
        clearTimeout(timer)
      }
    }

    private async open(): Promise<RgbLibRnAccount> {
      const lib = load()
      const network = libNetwork(this.options.network)
      if (!this.options.indexerUrl) throw new Error('RGB needs an indexer URL')
      if (!this.options.transportEndpoint) throw new Error('RGB needs a proxy endpoint')
      const subdir = rgbLibSubdir(this.options.dataDir)
      // An older native build would open the original folder instead: never let it.
      if (subdir && lib.supportsSubdir() !== true) {
        throw new Error('Update the app to use RGB on this network.')
      }
      emit('open_start', `${this.options.network} (${network}), folder ${subdir ?? 'original'}, indexer ${hostOf(this.options.indexerUrl)}, proxy ${hostOf(this.options.transportEndpoint)}`)
      const keys = await lib.restoreKeys(network, this.mnemonic)
      const key = walletKey(subdir, keys.masterFingerprint)
      if (hooks.clearStaleLock && !openWallets.has(key)) {
        try {
          if (await hooks.clearStaleLock(subdir, keys.masterFingerprint)) emit('stale_lock_cleared', `${subdir ?? 'original'} folder: removed rgb_runtime.lock left by an earlier run`)
        } catch (e) {
          emit('stale_lock_check_failed', errorText(e))
        }
      }
      const supportsBfa = lib.supportsBfa?.() === true
      const onlineOptions = supportsBfa ? hooks.onlineOptions?.(this.options.network) : undefined
      const supportedSchemas = rgbLibSchemas(this.options.network, supportsBfa)
      const wallet = new lib.Wallet(keys, subdir ? { network, subdir, supportedSchemas } : { network, supportedSchemas })
      markOpen(key)
      const started = Date.now()
      try {
        if (onlineOptions) {
          await wallet.goOnline(this.options.indexerUrl, false, undefined, onlineOptions)
        } else {
          await wallet.goOnline(this.options.indexerUrl)
        }
      } catch (e) {
        emit('go_online_failed', `${errorText(e)} (after ${Date.now() - started} ms)`)
        // Never leave the native wallet open behind a failed connect: the next try opens it again.
        await wallet.close().catch(() => undefined)
        markClosed(key)
        throw e
      }
      const migrated = (wallet as { migratedLegacyBdkCache?: string | null }).migratedLegacyBdkCache
      emit('online', `${this.options.network} in ${Date.now() - started} ms${migrated ? `; old BDK cache moved aside as ${migrated}` : ''}`)
      const account = new RgbLibRnAccount(lib, wallet, this.options.transportEndpoint, hooks.onChange, this.options.network, emit, rgbL1WalletKey(this.mnemonic),
        message => signWebRgbMessage(message, this.mnemonic))
      const dispose = account.dispose.bind(account)
      let closed = false
      account.dispose = () => dispose().finally(() => { if (!closed) { closed = true; markClosed(key) } })
      return account
    }

    async dispose(): Promise<void> {
      this.disposed = true
      const account = this.account
      this.account = null
      await account?.dispose()
    }
  }
  return { WalletManagerRgb }
}
