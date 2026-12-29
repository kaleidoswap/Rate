// modules/kaleido-rgb in the browser preview: the real JS side (types, errors,
// helpers), reporting the wasm build as the rgb-lib that is available. Calls
// that need the native library itself still fail with its own error.
const real = require('../../../modules/kaleido-rgb/src');
module.exports = {
  ...real,
  __esModule: true,
  isAvailable: () => true,
  supportsSubdir: () => true,
  supportsBfa: () => false,
  nativeRgbLibVersion: () => 'wasm (browser preview)',
  dataDir: async (subdir) => `indexeddb://${subdir ?? 'rgb'}`,
};
