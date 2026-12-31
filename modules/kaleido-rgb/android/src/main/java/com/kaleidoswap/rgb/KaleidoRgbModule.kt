package com.kaleidoswap.rgb

import android.util.Base64
import com.sun.jna.NativeLibrary
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import java.io.File
import java.util.concurrent.Executors
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import org.rgbtools.AssetColoringInfo
import org.rgbtools.AssetFilter
import org.rgbtools.Assignment
import org.rgbtools.ColoringInfo
import org.rgbtools.DatabaseType
import org.rgbtools.ExpectedTransfer
import org.rgbtools.Invoice
import org.rgbtools.OnlineOptions
import org.rgbtools.PsbtOpExpiry
import org.rgbtools.ReceiveAmountPolicy
import org.rgbtools.RgbLibException
import org.rgbtools.SinglesigKeys
import org.rgbtools.TransferScope
import org.rgbtools.Wallet
import org.rgbtools.WalletData

const val RGB_LIB_VERSION = "0.3.0-beta.9-kaleidoswap.1"

private const val TEMP_DIR_VARIABLE = "TMPDIR"

/**
 * rgb-lib (kaleidoswap/rgb-lib's Kotlin bindings) for the app. Every call takes a
 * plain object of arguments; wallet calls take the handle `openWallet` returned
 * first and run on that wallet's own thread (see Session).
 */
class KaleidoRgbModule : Module() {
  private val sessions = WalletSessions()
  // Opening, restoring and moving wallet folders: one at a time, off the JS thread.
  private val files = Executors.newSingleThreadExecutor { Thread(it, "kaleido-rgb-files") }.asCoroutineDispatcher()

  // rgb-lib's temp files default to /data/local/tmp, which apps can't write: every encrypted send failed there.
  // Set through JNA, as rgb-lib is called: under ARM translation android.system.Os reaches another environment.
  private val tempDirSet by lazy {
    val dir = appContext.reactContext?.cacheDir ?: throw IllegalStateException("No Android context")
    NativeLibrary.getInstance("c").getFunction("setenv").invokeInt(arrayOf(TEMP_DIR_VARIABLE, dir.absolutePath, 1)) == 0
  }

  private fun base(): File {
    check(tempDirSet) { "Could not set the temp folder" }
    return appContext.reactContext?.filesDir ?: throw IllegalStateException("No Android context")
  }

  override fun definition() = ModuleDefinition {
    Name("KaleidoRgb")

    Function("rgbLibVersion") { RGB_LIB_VERSION }

    AsyncFunction("generateKeys") Coroutine { args: Map<String, Any?> ->
      guarded {
        val a = Args(args)
        Mappers.toJs(org.rgbtools.generateKeys(Mappers.network(a.string("network")), Mappers.witnessVersion(a.stringOrNull("witnessVersion"))))
      }
    }

    AsyncFunction("restoreKeys") Coroutine { args: Map<String, Any?> ->
      guarded {
        val a = Args(args)
        Mappers.toJs(org.rgbtools.restoreKeys(Mappers.network(a.string("network")), a.string("mnemonic"), Mappers.witnessVersion(a.stringOrNull("witnessVersion"))))
      }
    }

    AsyncFunction("decodeInvoice") Coroutine { args: Map<String, Any?> ->
      guarded { Invoice(Args(args).string("invoice")).use { Mappers.toJs(it.invoiceData()) } }
    }

    AsyncFunction("dataDir") Coroutine { args: Map<String, Any?> ->
      withContext(files) { guarded { DataDirs.dataDir(base(), Args(args).stringOrNull("subdir")).absolutePath } }
    }

    AsyncFunction("walletDirState") Coroutine { args: Map<String, Any?> ->
      withContext(files) {
        guarded {
          val a = Args(args)
          DataDirs.state(DataDirs.walletDir(base(), a.stringOrNull("subdir"), a.string("masterFingerprint")))
        }
      }
    }

    AsyncFunction("moveAsideLegacyBdkCache") Coroutine { args: Map<String, Any?> ->
      withContext(files) {
        guarded {
          val a = Args(args)
          DataDirs.moveAsideLegacyBdkCache(DataDirs.walletDir(base(), a.stringOrNull("subdir"), a.string("masterFingerprint"))) ?: ""
        }
      }
    }

    AsyncFunction("restoreBackup") Coroutine { args: Map<String, Any?> ->
      withContext(files) {
        guarded {
          val a = Args(args)
          org.rgbtools.restoreBackup(a.string("backupPath"), a.string("password"), DataDirs.dataDir(base(), a.stringOrNull("subdir")).absolutePath)
        }
      }
    }

    AsyncFunction("openWallet") Coroutine { args: Map<String, Any?> ->
      withContext(files) {
        guarded {
          val a = Args(args)
          val k = a.obj("keys")
          val keys = SinglesigKeys(
            accountXpubVanilla = k.string("accountXpubVanilla"),
            accountXpubColored = k.string("accountXpubColored"),
            vanillaKeychain = if (k.has("vanillaKeychain")) k.uByte("vanillaKeychain") else null,
            masterFingerprint = k.string("masterFingerprint"),
            mnemonic = k.stringOrNull("mnemonic"),
            witnessVersion = Mappers.witnessVersion(k.stringOrNull("witnessVersion")),
          )
          val subdir = a.stringOrNull("subdir")
          val walletKey = "${subdir ?: ""}/${keys.masterFingerprint}"
          // Not open in this process: a runtime lock there was left by a process that died.
          if (!sessions.isOpen(walletKey)) DataDirs.clearStaleRuntimeLock(DataDirs.walletDir(base(), subdir, keys.masterFingerprint))
          val data = WalletData(
            dataDir = DataDirs.dataDir(base(), subdir).absolutePath,
            bitcoinNetwork = Mappers.network(a.string("network")),
            databaseType = DatabaseType.SQLITE,
            maxAllocationsPerUtxo = a.uInt("maxAllocationsPerUtxo"),
            supportedSchemas = a.strings("supportedSchemas").map { Mappers.schema(it) },
            allowRecklessSchemas = a.bool("allowRecklessSchemas", false),
            addressReuseVanilla = a.bool("addressReuseVanilla", false),
            addressReuseColoredAuto = a.bool("addressReuseColoredAuto", false),
          )
          sessions.add(Wallet(data, keys), walletKey)
        }
      }
    }

    AsyncFunction("closeWallet") Coroutine { handle: Int ->
      val session = sessions.getOrNull(handle)
      if (session != null) {
        try {
          session.exec { guarded { session.online = null; session.wallet.close() } }
        } finally {
          // Only now, after the calls queued before it: until then the folder counts as open.
          sessions.remove(handle)
          session.shutdown()
        }
      }
    }

    walletOp("goOnline") { s, a ->
      s.online = s.wallet.goOnline(OnlineOptions(
        indexerConfig = Mappers.indexerConfig(a.string("indexerUrl")),
        skipConsistencyCheck = a.bool("skipConsistencyCheck", false),
        vanillaSyncLookback = a.uInt("vanillaSyncLookback"),
        failedWitnessReceiveGraceSecs = if (a.has("failedWitnessReceiveGraceSecs")) a.uInt("failedWitnessReceiveGraceSecs") else 0u,
        proxyAuthKeys = emptyMap(),
        evmChains = Mappers.evmChains(a),
      ))
      null
    }
    walletOp("getBtcBalance") { s, a -> Mappers.toJs(s.wallet.getBtcBalance(s.online, a.bool("skipSync", false))) }
    walletOp("getAddress") { s, _ -> s.wallet.getAddress() }
    walletOp("refresh") { s, a ->
      Mappers.toJs(s.wallet.refresh(s.requireOnline(), a.stringOrNull("assetId"), a.objects("filter").map { Mappers.refreshFilter(it) }, a.bool("skipSync", false)))
    }
    walletOp("sync") { s, a -> s.wallet.sync(s.requireOnline(), Mappers.syncOptions(a)); null }
    walletOp("listAssets") { s, a -> Mappers.toJs(s.wallet.listAssets(a.strings("schemas").map { Mappers.schema(it) })) }
    walletOp("getAssetBalance") { s, a -> Mappers.toJs(s.wallet.getAssetBalance(a.string("assetId"))) }
    walletOp("getAssetMetadata") { s, a -> Mappers.toJs(s.wallet.getAssetMetadata(a.string("assetId"))) }
    walletOp("getMediaDir") { s, _ -> s.wallet.getMediaDir() }
    walletOp("getWalletDir") { s, _ -> s.wallet.getWalletDir() }
    walletOp("blindReceive") { s, a ->
      Mappers.toJs(s.wallet.blindReceive(
        online = s.online,
        assetId = a.stringOrNull("assetId"),
        assignment = Mappers.assignment(a.obj("assignment")),
        receiveAmountPolicy = ReceiveAmountPolicy.WHATEVER,
        expirationTimestamp = a.uLong("expirationTimestamp"),
        transportEndpoints = a.strings("transportEndpoints"),
        minConfirmations = a.uByte("minConfirmations"),
        encryption = Mappers.encryption(a.stringOrNull("encryption")),
        quota = null,
      ))
    }
    walletOp("witnessReceive") { s, a ->
      Mappers.toJs(s.wallet.witnessReceive(
        online = s.online,
        assetId = a.stringOrNull("assetId"),
        assignment = Mappers.assignment(a.obj("assignment")),
        receiveAmountPolicy = ReceiveAmountPolicy.WHATEVER,
        expirationTimestamp = a.uLong("expirationTimestamp"),
        transportEndpoints = a.strings("transportEndpoints"),
        minConfirmations = a.uByte("minConfirmations"),
        encryption = Mappers.encryption(a.stringOrNull("encryption")),
        quota = null,
        address = a.stringOrNull("address"),
      ))
    }
    walletOp("send") { s, a ->
      val map = a.raw("recipientMap")
      val recipients = map.keys.associateWith { assetId -> Args(map).objects(assetId).map { Mappers.recipient(it) } }
      Mappers.toJs(s.wallet.send(
        online = s.requireOnline(),
        recipientMap = recipients,
        donation = a.bool("donation", false),
        feeRate = a.uLong("feeRate"),
        minConfirmations = a.uByte("minConfirmations"),
        expirationTimestamp = a.uLong("expirationTimestamp"),
        senderTransportEndpoint = a.stringOrNull("senderTransportEndpoint"),
      ))
    }
    walletOp("sendBtc") { s, a -> s.wallet.sendBtc(s.requireOnline(), a.string("address"), a.uLong("amount"), a.uLong("feeRate"), a.bool("skipSync", false)) }
    walletOp("drainTo") { s, a -> s.wallet.drainTo(s.requireOnline(), a.string("address"), a.uLong("feeRate")) }
    walletOp("listTransactions") { s, a -> s.wallet.listTransactions(s.online, a.bool("skipSync", false)).map { Mappers.toJs(it) } }
    walletOp("listTransfers") { s, a ->
      val filter = a.stringOrNull("assetId")?.let { AssetFilter.Id(it) } ?: AssetFilter.AnyOrNone
      s.wallet.listTransfers(filter, TransferScope.All).map { Mappers.toJs(it) }
    }
    walletOp("listUnspents") { s, a -> s.wallet.listUnspents(s.online, a.bool("settledOnly", false), a.bool("skipSync", false)).map { Mappers.toJs(it) } }
    walletOp("createUtxos") { s, a ->
      val num = if (a.has("num")) a.uByte("num") else null
      val size = if (a.has("size")) a.uInt("size") else null
      s.wallet.createUtxos(s.requireOnline(), a.bool("upTo", true), num, size, a.uLong("feeRate"), a.bool("skipSync", false)).toInt()
    }
    walletOp("failTransfers") { s, a ->
      s.wallet.failTransfers(s.requireOnline(), a.intOrNull("batchTransferIdx"), a.bool("noAssetOnly", false), a.bool("skipSync", false))
    }
    walletOp("deleteTransfers") { s, a -> s.wallet.deleteTransfers(a.intOrNull("batchTransferIdx"), a.bool("noAssetOnly", false)) }
    walletOp("signPsbt") { s, a -> s.wallet.signPsbt(a.string("psbt")) }
    walletOp("issueAssetNia") { s, a ->
      Mappers.toJs(s.wallet.issueAssetNia(a.string("ticker"), a.string("name"), a.uByte("precision"), a.uLongs("amounts")))
    }
    walletOp("issueAssetCfa") { s, a ->
      Mappers.toJs(s.wallet.issueAssetCfa(a.string("name"), a.stringOrNull("details"), a.uByte("precision"), a.uLongs("amounts"), a.stringOrNull("filePath")))
    }
    walletOp("issueAssetUda") { s, a ->
      Mappers.toJs(s.wallet.issueAssetUda(a.string("ticker"), a.string("name"), a.stringOrNull("details"), a.uByte("precision"), a.stringOrNull("mediaFilePath"), a.strings("attachmentsFilePaths")))
    }
    walletOp("issueAssetIfa") { s, a ->
      Mappers.toJs(s.wallet.issueAssetIfa(
        ticker = a.stringOrNull("ticker"),
        name = a.string("name"),
        precision = a.uByte("precision"),
        amounts = a.uLongs("amounts"),
        inflationAmounts = a.uLongs("inflationAmounts"),
        rejectListUrl = a.stringOrNull("rejectListUrl"),
        linkRight = a.bool("linkRight", false),
        linkedFromContract = a.stringOrNull("linkedFromContract"),
        skipContractChecks = a.bool("skipContractChecks", false),
      ))
    }
    walletOp("inflate") { s, a ->
      Mappers.toJs(s.wallet.inflate(s.requireOnline(), a.string("assetId"), a.uLongs("inflationAmounts"), a.uLong("feeRate"), a.uByte("minConfirmations")))
    }
    walletOp("burn") { s, a ->
      Mappers.toJs(s.wallet.burn(s.requireOnline(), a.string("assetId"), a.uLong("amount"), a.stringOrNull("burnReason"), a.uLong("feeRate"), a.uByte("minConfirmations")))
    }
    walletOp("backup") { s, a -> s.wallet.backup(a.string("backupPath"), a.string("password")); null }
    walletOp("backupInfo") { s, _ -> s.wallet.backupInfo() }
    // A swap HTLC belongs to no wallet key: the swap SDK builds and signs its spend,
    // these calls color it and move it into the wallet's state.
    walletOp("htlcAcceptLock") { s, a ->
      val online = s.requireOnline()
      val assetId = a.string("assetId")
      val txid = a.string("txid")
      val accepted = s.wallet.acceptHtlcConsignment(
        online = online,
        consignment = a.string("consignment"),
        txid = txid,
        vout = a.uInt("vout"),
        witnessRecipientId = a.string("recipientId"),
        blinding = a.uLongString("blinding"),
        minConfirmations = a.uByte("minConfirmations"),
        expected = ExpectedTransfer(assetId, Mappers.schema(a.string("assetSchema")), Assignment.Fungible(a.uLong("amount"))),
      )
      // Accepting does not register the asset, and a spend of an unknown asset cannot be colored.
      try {
        s.wallet.getAssetBalance(assetId)
      } catch (_: RgbLibException.AssetNotFound) {
        s.wallet.saveNewAsset(online, accepted.consignment, txid)
      }
      accepted.assignments.map { Mappers.toJs(it) }
    }
    walletOp("htlcPrepareSpend") { s, a ->
      Mappers.toJs(s.wallet.psbtOpPrepareWithExpiry(
        psbt = a.string("psbt"),
        coloringInfo = ColoringInfo(
          assets = listOf(AssetColoringInfo(a.string("assetId"), mapOf(a.uInt("outputIndex") to a.uLong("amount")), null)),
          staticBlinding = null,
          nonce = null,
        ),
        inputOutpoints = listOf(Mappers.outpoint(a)),
        minConfirmations = 1u,
        expiry = PsbtOpExpiry.Never,
      ))
    }
    walletOp("htlcOperationsSpending") { s, a -> s.wallet.psbtOpsSpending(Mappers.outpoint(a)).map { Mappers.toJs(it) } }
    walletOp("htlcOperation") { s, a ->
      try {
        Mappers.toJs(s.wallet.psbtOpByTxid(a.string("txid")))
      } catch (_: RgbLibException.PsbtOperationNotFound) {
        null
      }
    }
    walletOp("htlcMarkBroadcast") { s, a -> s.wallet.psbtOpMarkBroadcast(a.string("operationId")); null }
    walletOp("htlcApply") { s, a -> s.wallet.psbtOpApply(s.requireOnline(), a.string("operationId")); null }
    walletOp("htlcAbort") { s, a -> s.wallet.psbtOpAbort(s.requireOnline(), a.string("operationId")); null }
    walletOp("htlcProvideReceive") { s, a ->
      s.wallet.psbtOpProvideReceiveConsignment(s.requireOnline(), a.string("operationId"), a.string("assetId"))
      null
    }
    walletOp("sentConsignment") { s, a ->
      val bytes = s.wallet.getSendConsignment(a.string("assetId"), a.string("txid"))
      Base64.encodeToString(ByteArray(bytes.size) { bytes[it].toByte() }, Base64.NO_WRAP)
    }
    walletOp("getFeeEstimation") { s, a -> s.wallet.getFeeEstimation(s.requireOnline(), a.number("blocks").toInt().toUShort()) }

    OnDestroy {
      for (handle in sessions.all()) {
        sessions.remove(handle)?.let { s ->
          runCatching { s.wallet.close() }
          s.shutdown()
        }
      }
    }
  }

  private fun ModuleDefinitionBuilder.walletOp(name: String, body: (Session, Args) -> Any?) {
    AsyncFunction(name) Coroutine { handle: Int, args: Map<String, Any?> ->
      val session = guarded { sessions.get(handle) }
      session.exec { guarded { body(session, Args(args)) } }
    }
  }
}

/** Errors reach JS with a stable code: `ERR_RGB_<RGB_LIB_ERROR>` for rgb-lib's own. */
internal inline fun <T> guarded(block: () -> T): T = try {
  block()
} catch (e: CodedException) {
  throw e
} catch (e: RgbLibException) {
  throw CodedException(Errors.code(e), Errors.message(e), e)
} catch (e: InvalidArgument) {
  throw CodedException("ERR_RGB_INVALID_ARGUMENT", e.message, e)
} catch (e: WalletNotFound) {
  throw CodedException("ERR_RGB_WALLET_NOT_FOUND", e.message, e)
} catch (e: NotOnline) {
  throw CodedException("ERR_RGB_NOT_ONLINE", e.message, e)
} catch (e: Exception) {
  throw CodedException("ERR_RGB_NATIVE", e.message ?: e.javaClass.simpleName, e)
}
