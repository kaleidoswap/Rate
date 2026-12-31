package com.kaleidoswap.rgb

import org.rgbtools.AssetBfa
import org.rgbtools.AssetCfa
import org.rgbtools.AssetIfa
import org.rgbtools.AssetNia
import org.rgbtools.AssetSchema
import org.rgbtools.AssetUda
import org.rgbtools.Assets
import org.rgbtools.Assignment
import org.rgbtools.Balance
import org.rgbtools.BitcoinNetwork
import org.rgbtools.BlockTime
import org.rgbtools.BtcBalance
import org.rgbtools.Encryption
import org.rgbtools.EvmChain
import org.rgbtools.IndexerConfig
import org.rgbtools.InvoiceData
import org.rgbtools.Keys
import org.rgbtools.Media
import org.rgbtools.Metadata
import org.rgbtools.OperationResult
import org.rgbtools.Outpoint
import org.rgbtools.PsbtOpAllocation
import org.rgbtools.PsbtOpPrepareResult
import org.rgbtools.PsbtOperation
import org.rgbtools.ReceiveData
import org.rgbtools.Recipient
import org.rgbtools.RefreshFilter
import org.rgbtools.RefreshTransferStatus
import org.rgbtools.RefreshedTransfer
import org.rgbtools.RgbLibException
import org.rgbtools.RgbRejectListInfo
import org.rgbtools.SyncKeychain
import org.rgbtools.SyncOptions
import org.rgbtools.SyncStrategy
import org.rgbtools.Token
import org.rgbtools.TokenLight
import org.rgbtools.Transaction
import org.rgbtools.Transfer
import org.rgbtools.Unspent
import org.rgbtools.WitnessData
import org.rgbtools.WitnessVersion

class InvalidArgument(message: String) : IllegalArgumentException(message)

/** Typed reads from the plain JS object every call receives. */
class Args(private val map: Map<String, Any?>) {
  fun has(key: String) = map[key] != null
  fun string(key: String): String = map[key] as? String ?: throw InvalidArgument("$key must be a string")
  fun stringOrNull(key: String): String? = map[key] as? String
  fun bool(key: String, default: Boolean): Boolean = map[key] as? Boolean ?: default
  fun number(key: String): Double = (map[key] as? Number)?.toDouble() ?: throw InvalidArgument("$key must be a number")
  fun numberOrNull(key: String): Double? = (map[key] as? Number)?.toDouble()
  fun uLong(key: String): ULong = nonNegative(key, number(key)).toULong()
  fun uLongOrNull(key: String): ULong? = numberOrNull(key)?.let { nonNegative(key, it).toULong() }
  /** A u64 as a decimal string: a JS number would round it above 2^53. */
  fun uLongString(key: String): ULong = string(key).toULongOrNull() ?: throw InvalidArgument("$key must be a u64 decimal string")
  fun uInt(key: String): UInt = nonNegative(key, number(key)).toUInt()
  fun uByte(key: String): UByte = nonNegative(key, number(key)).let {
    if (it > 255) throw InvalidArgument("$key must be at most 255")
    it.toInt().toUByte()
  }
  fun intOrNull(key: String): Int? = numberOrNull(key)?.toInt()
  fun strings(key: String): List<String> = (map[key] as? List<*>)?.map { it as? String ?: throw InvalidArgument("$key must hold strings") } ?: emptyList()
  fun uLongs(key: String): List<ULong> = (map[key] as? List<*>)?.map {
    val n = (it as? Number)?.toDouble() ?: throw InvalidArgument("$key must hold numbers")
    nonNegative(key, n).toULong()
  } ?: emptyList()
  @Suppress("UNCHECKED_CAST")
  fun obj(key: String): Args = Args(map[key] as? Map<String, Any?> ?: throw InvalidArgument("$key must be an object"))
  @Suppress("UNCHECKED_CAST")
  fun objOrNull(key: String): Args? = (map[key] as? Map<String, Any?>)?.let { Args(it) }
  @Suppress("UNCHECKED_CAST")
  fun objects(key: String): List<Args> = (map[key] as? List<*>)?.map { Args(it as? Map<String, Any?> ?: throw InvalidArgument("$key must hold objects")) } ?: emptyList()
  @Suppress("UNCHECKED_CAST")
  fun raw(key: String): Map<String, Any?> = map[key] as? Map<String, Any?> ?: throw InvalidArgument("$key must be an object")

  private fun nonNegative(key: String, n: Double): Double {
    if (n < 0 || n.isNaN() || n != Math.floor(n)) throw InvalidArgument("$key must be a whole number >= 0")
    return n
  }
}

object Mappers {
  fun indexerConfig(url: String): IndexerConfig {
    val lower = url.lowercase()
    return if (lower.startsWith("ssl://") || lower.startsWith("tcp://")) {
      IndexerConfig.Electrum(url)
    } else {
      IndexerConfig.Esplora(url)
    }
  }

  fun network(value: String): BitcoinNetwork =
    BitcoinNetwork.entries.firstOrNull { it.name == value } ?: throw InvalidArgument("Unknown bitcoin network: $value")

  fun schema(value: String): AssetSchema =
    AssetSchema.entries.firstOrNull { it.name == value } ?: throw InvalidArgument("Unknown asset schema: $value")

  fun witnessVersion(value: String?): WitnessVersion = when (value) {
    null, "TAPROOT" -> WitnessVersion.TAPROOT
    "SEG_WIT_V0" -> WitnessVersion.SEG_WIT_V0
    else -> throw InvalidArgument("Unknown witness version: $value")
  }

  fun assignment(a: Args): Assignment = when (val type = a.string("type")) {
    "FUNGIBLE" -> Assignment.Fungible(a.uLong("amount"))
    "NON_FUNGIBLE" -> Assignment.NonFungible
    "INFLATION_RIGHT" -> Assignment.InflationRight(a.uLong("amount"))
    "LINK_RIGHT" -> Assignment.LinkRight
    "MINT_RIGHT" -> Assignment.MintRight
    "ANY" -> Assignment.Any
    else -> throw InvalidArgument("Unknown assignment type: $type")
  }

  fun outpoint(a: Args): Outpoint = Outpoint(a.string("txid"), a.uInt("vout"))

  fun toJs(a: PsbtOpAllocation): Map<String, Any?> = mapOf("assetId" to a.assetId, "vout" to a.vout?.toDouble(), "assignment" to toJs(a.assignment))

  fun toJs(r: PsbtOpPrepareResult): Map<String, Any?> = mapOf(
    "operationId" to r.operationId, "coloredPsbt" to r.coloredPsbt, "allocations" to r.allocations.map { toJs(it) },
  )

  fun toJs(o: PsbtOperation): Map<String, Any?> = mapOf(
    "operationId" to o.operationId, "coloredPsbt" to o.coloredPsbt, "allocations" to o.allocations.map { toJs(it) },
    "status" to o.status.name, "broadcast" to o.broadcast.name,
    "txid" to o.txid,
  )

  fun recipient(r: Args): Recipient = Recipient(
    recipientId = r.string("recipientId"),
    witnessData = r.objOrNull("witnessData")?.let { WitnessData(it.uLong("amountSat"), if (it.has("blinding")) it.uLongString("blinding") else null) },
    assignment = assignment(r.obj("assignment")),
    transportEndpoints = r.strings("transportEndpoints"),
    publicKey = r.stringOrNull("publicKey"),
    encryption = encryption(r.stringOrNull("encryption")) ?: Encryption.OPTIONAL,
    expirationTimestamp = r.uLongOrNull("expirationTimestamp"),
  )

  fun encryption(value: String?): Encryption? = value?.let { name ->
    Encryption.entries.firstOrNull { it.name == name } ?: throw InvalidArgument("Unknown encryption mode: $name")
  }

  fun evmChains(a: Args): Map<ULong, EvmChain> {
    if (!a.has("evmChains")) return emptyMap()
    val chains = a.obj("evmChains")
    return a.raw("evmChains").keys.associate { key ->
      val chainId = key.toULongOrNull() ?: throw InvalidArgument("Invalid EVM chain ID: $key")
      val chain = chains.obj(key)
      chainId to EvmChain(chain.string("rpcUrl"), chain.uLong("minMintLockBlocks"), chain.uLong("maxMintLockBlocks"))
    }
  }

  fun refreshFilter(f: Args): RefreshFilter {
    val status = f.string("status")
    val parsed = RefreshTransferStatus.entries.firstOrNull { it.name == status } ?: throw InvalidArgument("Unknown refresh status: $status")
    return RefreshFilter(parsed, f.bool("incoming", false))
  }

  fun syncOptions(a: Args): SyncOptions {
    val keychain = when (val k = a.string("keychain")) {
      "COLORED" -> SyncKeychain.Colored
      "VANILLA" -> SyncKeychain.Vanilla(a.uInt("lookback"))
      else -> throw InvalidArgument("Unknown keychain: $k")
    }
    val strategy = SyncStrategy.entries.firstOrNull { it.name == a.string("strategy") } ?: throw InvalidArgument("Unknown sync strategy")
    return SyncOptions(keychain, strategy)
  }

  fun toJs(a: Assignment): Map<String, Any?> = when (a) {
    is Assignment.Fungible -> mapOf("type" to "FUNGIBLE", "amount" to a.amount.toDouble())
    is Assignment.NonFungible -> mapOf("type" to "NON_FUNGIBLE")
    is Assignment.InflationRight -> mapOf("type" to "INFLATION_RIGHT", "amount" to a.amount.toDouble())
    is Assignment.LinkRight -> mapOf("type" to "LINK_RIGHT")
    is Assignment.MintRight -> mapOf("type" to "MINT_RIGHT")
    is Assignment.Any -> mapOf("type" to "ANY")
  }

  fun toJs(k: Keys): Map<String, Any?> = mapOf(
    "mnemonic" to k.mnemonic,
    "xpub" to k.xpub,
    "accountXpubVanilla" to k.accountXpubVanilla,
    "accountXpubColored" to k.accountXpubColored,
    "masterFingerprint" to k.masterFingerprint,
    "witnessVersion" to k.witnessVersion.name,
  )

  fun toJs(b: Balance): Map<String, Any?> = mapOf(
    "settled" to b.settled.toDouble(),
    "future" to b.future.toDouble(),
    "spendable" to b.spendable.toDouble(),
  )

  fun toJs(b: BtcBalance): Map<String, Any?> = mapOf("vanilla" to toJs(b.vanilla), "colored" to toJs(b.colored))

  fun toJs(m: Media?): Map<String, Any?>? = m?.let { mapOf("filePath" to it.filePath, "digest" to it.digest, "mime" to it.mime) }

  private fun attachments(a: Map<UByte, Media>): Map<String, Any?> = a.entries.associate { it.key.toString() to toJs(it.value) }

  fun toJs(t: TokenLight?): Map<String, Any?>? = t?.let {
    mapOf(
      "index" to it.index.toDouble(), "ticker" to it.ticker, "name" to it.name, "details" to it.details,
      "embeddedMedia" to it.embeddedMedia, "media" to toJs(it.media), "attachments" to attachments(it.attachments), "reserves" to it.reserves,
    )
  }

  fun toJs(t: Token?): Map<String, Any?>? = t?.let {
    mapOf(
      "index" to it.index.toDouble(), "ticker" to it.ticker, "name" to it.name, "details" to it.details,
      "embeddedMedia" to it.embeddedMedia?.let { e -> mapOf("mime" to e.mime, "data" to e.data.map { b -> b.toInt() }) },
      "media" to toJs(it.media), "attachments" to attachments(it.attachments), "reserves" to (it.reserves != null),
    )
  }

  fun toJs(a: AssetNia): Map<String, Any?> = mapOf(
    "assetId" to a.assetId, "ticker" to a.ticker, "name" to a.name, "details" to a.details,
    "precision" to a.precision.toInt(), "issuedSupply" to a.issuedSupply.toDouble(), "timestamp" to a.timestamp.toDouble(),
    "addedAt" to a.addedAt.toDouble(), "balance" to toJs(a.balance), "media" to toJs(a.media),
  )

  fun toJs(a: AssetCfa): Map<String, Any?> = mapOf(
    "assetId" to a.assetId, "name" to a.name, "details" to a.details,
    "precision" to a.precision.toInt(), "issuedSupply" to a.issuedSupply.toDouble(), "timestamp" to a.timestamp.toDouble(),
    "addedAt" to a.addedAt.toDouble(), "balance" to toJs(a.balance), "media" to toJs(a.media),
  )

  fun toJs(a: AssetUda): Map<String, Any?> = mapOf(
    "assetId" to a.assetId, "ticker" to a.ticker, "name" to a.name, "details" to a.details,
    "precision" to a.precision.toInt(), "timestamp" to a.timestamp.toDouble(), "addedAt" to a.addedAt.toDouble(),
    "balance" to toJs(a.balance), "media" to toJs(a.media), "token" to toJs(a.token),
  )

  private fun rejectListUrl(info: RgbRejectListInfo?): String? = when (info) {
    is RgbRejectListInfo.Url -> info.url
    is RgbRejectListInfo.Evm -> info.contract.address
    null -> null
  }

  fun toJs(a: AssetIfa): Map<String, Any?> = mapOf(
    "assetId" to a.assetId, "ticker" to a.ticker, "name" to a.name, "details" to a.details,
    "precision" to a.precision.toInt(), "initialSupply" to a.initialSupply.toDouble(), "maxSupply" to a.maxSupply.toDouble(),
    "knownCirculatingSupply" to a.knownCirculatingSupply.toDouble(), "timestamp" to a.timestamp.toDouble(),
    "addedAt" to a.addedAt.toDouble(), "balance" to toJs(a.balance), "media" to toJs(a.media), "rejectListUrl" to rejectListUrl(a.rejectList),
  )

  fun toJs(a: AssetBfa): Map<String, Any?> = mapOf(
    "assetId" to a.assetId, "ticker" to a.ticker, "name" to a.name, "details" to a.details,
    "precision" to a.precision.toInt(), "knownCirculatingSupply" to a.knownCirculatingSupply.toDouble(),
    "timestamp" to a.timestamp.toDouble(), "addedAt" to a.addedAt.toDouble(),
    "balance" to toJs(a.balance), "media" to toJs(a.media), "rejectListUrl" to rejectListUrl(a.rejectList),
  )

  fun toJs(a: Assets): Map<String, Any?> = mapOf(
    "nia" to a.nia?.map { toJs(it) },
    "uda" to a.uda?.map { toJs(it) },
    "cfa" to a.cfa?.map { toJs(it) },
    "ifa" to a.ifa?.map { toJs(it) },
    "bfa" to a.bfa?.map { toJs(it) },
  )

  fun toJs(m: Metadata): Map<String, Any?> = mapOf(
    "assetSchema" to m.assetSchema.name, "initialSupply" to m.initialSupply.toDouble(), "maxSupply" to m.maxSupply.toDouble(),
    "knownCirculatingSupply" to m.knownCirculatingSupply.toDouble(), "timestamp" to m.timestamp.toDouble(), "name" to m.name,
    "precision" to m.precision.toInt(), "ticker" to m.ticker, "details" to m.details, "token" to toJs(m.token), "rejectListUrl" to rejectListUrl(m.rejectList),
  )

  fun toJs(r: ReceiveData): Map<String, Any?> = mapOf(
    "invoice" to r.invoice, "recipientId" to r.recipientId,
    "expirationTimestamp" to r.expirationTimestamp.toDouble(), "batchTransferIdx" to r.batchTransferIdx,
    "publicKey" to r.publicKey, "address" to r.address,
  )

  fun toJs(r: OperationResult): Map<String, Any?> = mapOf(
    "txid" to r.txid, "batchTransferIdx" to r.batchTransferIdx, "entropy" to r.entropy.toString(),
  )

  fun toJs(i: InvoiceData): Map<String, Any?> = mapOf(
    "recipientId" to i.recipientId, "assetSchema" to i.assetSchema?.name, "assetId" to i.assetId,
    "assignment" to toJs(i.assignment), "assignmentName" to i.assignmentName, "network" to i.network.name,
    "expirationTimestamp" to i.expirationTimestamp?.toDouble(), "transportEndpoints" to i.transportEndpoints,
    "publicKey" to i.publicKey, "encryption" to i.encryption.name, "unknownQueryParams" to i.unknownQueryParams,
  )

  private fun toJs(b: BlockTime?): Map<String, Any?>? = b?.let { mapOf("height" to it.height.toDouble(), "timestamp" to it.timestamp.toDouble()) }
  private fun toJs(o: Outpoint?): Map<String, Any?>? = o?.let { mapOf("txid" to it.txid, "vout" to it.vout.toDouble()) }

  fun toJs(t: Transaction): Map<String, Any?> = mapOf(
    "transactionType" to t.transactionType.name, "txid" to t.txid, "received" to t.received.toDouble(),
    "sent" to t.sent.toDouble(), "fee" to t.fee.toDouble(), "confirmationTime" to toJs(t.confirmationTime),
  )

  fun toJs(t: Transfer): Map<String, Any?> = mapOf(
    "idx" to t.idx, "batchTransferIdx" to t.batchTransferIdx, "createdAt" to t.createdAt.toDouble(), "updatedAt" to t.updatedAt.toDouble(),
    "status" to t.status.name, "requestedAssignment" to t.requestedAssignment?.let { toJs(it) },
    "assignments" to t.assignments.map { toJs(it) }, "kind" to t.kind.name, "txid" to t.txid, "recipientId" to t.recipientId,
    "receiveUtxo" to toJs(t.receiveUtxo), "changeUtxo" to toJs(t.changeUtxos.firstOrNull()), "changeUtxos" to t.changeUtxos.map { toJs(it) }, "expirationTimestamp" to t.expirationTimestamp?.toDouble(),
    "transportEndpoints" to t.transportEndpoints.map { mapOf("endpoint" to it.endpoint, "transportType" to it.transportType.name, "used" to it.used) },
    "invoiceString" to t.invoiceString, "consignmentPath" to t.consignmentPath, "psbtPath" to t.psbtPath,
  )

  fun toJs(u: Unspent): Map<String, Any?> = mapOf(
    "utxo" to mapOf(
      "outpoint" to toJs(u.utxo.outpoint), "btcAmount" to u.utxo.btcAmount.toDouble(), "colorable" to u.utxo.colorable,
      "exists" to u.utxo.exists, "derivationIndex" to u.utxo.derivationIndex?.toDouble(),
    ),
    "rgbAllocations" to u.rgbAllocations.map { mapOf("assetId" to it.assetId, "assignment" to toJs(it.assignment), "settled" to it.settled) },
    "pendingBlinded" to u.pendingBlinded.toDouble(),
  )

  fun toJs(r: Map<Int, RefreshedTransfer>): Map<String, Any?> = r.entries.associate { (idx, t) ->
    idx.toString() to mapOf(
      "updatedStatus" to t.updatedStatus?.name,
      "failure" to t.failure?.let { mapOf("code" to Errors.code(it), "message" to Errors.message(it)) },
    )
  }
}

object Errors {
  /** rgb-lib's error name: `RgbLibException.WalletDirAlreadyExists` → `WalletDirAlreadyExists`. */
  fun variant(e: RgbLibException): String = e::class.simpleName ?: "Unknown"

  /** `WalletDirAlreadyExists` → `ERR_RGB_WALLET_DIR_ALREADY_EXISTS`. */
  fun code(e: RgbLibException): String = "ERR_RGB_" + variant(e).replace(Regex("([a-z0-9])([A-Z])"), "$1_$2").uppercase()

  /** The variant name first, so callers can match on it whatever the details say. */
  fun message(e: RgbLibException): String {
    val details = e.message?.takeIf { it.isNotBlank() }
    return if (details != null) "${variant(e)}: $details" else variant(e)
  }
}
