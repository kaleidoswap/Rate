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
class PreviewRgbAdapter extends RgbLibWasmAdapter {
  async connect(config) {
    const { transportEndpoint, dataDir: _folder, ...rest } = config;
    await super.connect({ ...rest, transportEndpoints: transportEndpoint ? [transportEndpoint] : [] });
    // The app's cloud backup drives native rgb-lib's backup calls, which the wasm
    // wallet does not have: the preview wallet reports nothing to back up.
    if (this.account && typeof this.account.backupRequired !== 'function') this.account.backupRequired = async () => false;
  }
}

module.exports = {
  __esModule: true,
  createRgbL1Adapter: () => new PreviewRgbAdapter(),
  registerRgbL1PlatformModules: () => registerWdkModule('@utexo/rgb-lib-wasm', loadRgbLibWasm),
};
