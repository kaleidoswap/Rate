// "RGB on this phone" in the browser preview: rgb-lib's wasm build behind the
// engine's RgbLibWasmAdapter, the pair the browser extension runs. Wallet state
// lives in IndexedDB. Needs preview/web/fetch-rgb-wasm.sh to have run.
const { RgbLibWasmAdapter, registerWdkModule } = require('@kaleidoswap/wallet-engine/adapters/wdk');
const wasmAsset = require('../vendor/rgb-lib-wasm/rgb_lib_wasm_bindings_bg.wasm');

let initialized;
function loadRgbLibWasm() {
  initialized ??= (async () => {
    const mod = require('../vendor/rgb-lib-wasm/rgb_lib_wasm_bindings.js');
    const uri = typeof wasmAsset === 'string' ? wasmAsset : wasmAsset.uri ?? require('expo-asset').Asset.fromModule(wasmAsset).uri;
    await mod.default({ module_or_path: uri });
    return mod;
  })();
  return initialized;
}

// The app builds its config for native rgb-lib: one proxy endpoint and a folder
// name. The wasm adapter takes a list and names its own IndexedDB store.
// The wasm build hands amounts and timestamps over as BigInt; the app does plain arithmetic.
const plain = (value) => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? Number(v) : v)));

class PreviewRgbAdapter extends RgbLibWasmAdapter {
  invoices = new Map();

  async connect(config) {
    const { transportEndpoint, dataDir: _folder, ...rest } = config;
    await super.connect({ ...rest, transportEndpoints: transportEndpoint ? [transportEndpoint] : [] });
    // The app also talks to the wallet itself (`adapter.account`), in the words of
    // its native bridge (services/protocols/rgbLibRn.ts). These are the ones the
    // preview answers; they call the adapter, never the wallet's own queue from
    // inside it. Anything else falls through to the wasm wallet.
    const adapter = this;
    const wallet = this.account;
    const mod = await loadRgbLibWasm();
    const extras = {
      // Cloud backup drives native rgb-lib's backup calls: nothing to back up here.
      backupRequired: async () => false,
      refreshTransfers: async () => { await adapter.refreshBalances(); return true; },
      decodeRgbInvoice: async (invoice) => {
        const parsed = new mod.Invoice(invoice);
        const d = plain(parsed.invoiceData());
        parsed.free?.();
        adapter.invoices.set(d.recipientId, invoice);
        const amount = d.assignment && typeof d.assignment === 'object' ? Number(d.assignment.Fungible ?? 0) : 0;
        return {
          ...d,
          asset_id: d.assetId,
          recipient_id: d.recipientId,
          transport_endpoints: d.transportEndpoints,
          expiration_timestamp: d.expirationTimestamp,
          ...(d.publicKey ? { public_key: d.publicKey } : {}),
          assignment: amount > 0 ? { type: 'Fungible', value: amount } : { type: typeof d.assignment === 'string' ? d.assignment : 'Any' },
        };
      },
    };
    this.account = new Proxy(wallet, {
      get(target, prop) {
        if (prop in extras) return extras[prop];
        // One argument is the app asking for an asset's transfers; two is rgb-lib's own call.
        if (prop === 'listTransfers') return (...args) => (args.length >= 2 ? target.listTransfers(...args) : adapter.listTransfers(args[0] ? { asset_id: args[0] } : undefined));
        return target[prop];
      },
    });
  }

  // The app sends to a recipient id it decoded earlier; the wasm adapter wants the invoice itself.
  sendAsset(params = {}) {
    const invoice = [params.invoice, params.recipient, params.recipientId].find((v) => typeof v === 'string' && v.startsWith('rgb:'))
      ?? this.invoices.get(params.recipient) ?? this.invoices.get(params.recipientId);
    return super.sendAsset(invoice ? { ...params, invoice } : params);
  }

  // Transfers in the shape the app's native bridge returns them (services/protocols/rgbLibRn.ts).
  async listTransfers(options) {
    const res = await super.listTransfers(options);
    const rows = plain(Array.isArray(res) ? res : res?.transfers ?? []);
    return rows.map((t) => ({
      ...t,
      created_at: t.createdAt,
      updated_at: t.updatedAt,
      batch_transfer_idx: t.batchTransferIdx,
      recipient_id: t.recipientId,
      amount: (t.assignments ?? []).reduce((sum, a) => sum + Number(a?.Fungible ?? a?.value ?? 0), 0),
    }));
  }

  // The app words its request the way native rgb-lib takes it (snake_case, witness
  // unless told otherwise); the wasm adapter takes camelCase and blinds by default.
  createRgbInvoice(params = {}) {
    return super.createRgbInvoice({
      assetId: params.asset_id ?? params.assetId ?? null,
      amount: params.amount,
      durationSeconds: params.duration_seconds ?? params.durationSeconds,
      minConfirmations: params.min_confirmations ?? params.minConfirmations,
      witness: params.witness ?? true,
    });
  }
}

module.exports = {
  __esModule: true,
  // Also on globalThis, so a preview session can poke the wallet from the console.
  createRgbL1Adapter: () => (globalThis.__ratePreviewRgb = new PreviewRgbAdapter()),
  registerRgbL1PlatformModules: () => registerWdkModule('@utexo/rgb-lib-wasm', loadRgbLibWasm),
};
