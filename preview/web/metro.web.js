// Browser preview of the real app (react-native-web): see ./README.md.
// Loaded by metro.config.js only with RATE_WEB_PREVIEW=1, so native builds
// never see it. Every rule below applies to the `web` platform alone.
const path = require('path');

const stub = (name) => path.join(__dirname, 'stubs', name);
// theme/satoshiText.ts swaps the default export of React Native's Text and
// TextInput modules. react-native-web exports them through read-only getters,
// so every import of the two goes through a wrapper with a writable default.
const rnw = (name) => require.resolve(`react-native-web/dist/exports/${name}/index.js`, { paths: [path.join(__dirname, '../..')] });
const WRAPPED = {
  [rnw('Text')]: stub('Text.js'),
  [rnw('TextInput')]: stub('TextInput.js'),
  // react-native-web's Alert is a no-op: confirmations go to browser dialogs.
  [rnw('Alert')]: stub('Alert.js'),
};
const REDIRECTS = {
  'react-native/Libraries/Text/Text': 'react-native-web/dist/exports/Text',
  'react-native/Libraries/Components/TextInput/TextInput': 'react-native-web/dist/exports/TextInput',
};
// "RGB on this phone" runs on rgb-lib's wasm build when fetch-rgb-wasm.sh has
// fetched it; without it the preview shows RGB as not part of the build.
const fs = require('fs');
const root = path.join(__dirname, '../..');
const RGB_WASM = fs.existsSync(path.join(__dirname, 'vendor/rgb-lib-wasm/rgb_lib_wasm_bindings.js'));
const APP_FILES = RGB_WASM ? {
  [path.join(root, 'services/protocols/rgbL1Adapter.ts')]: stub('rgbL1Adapter.js'),
  [path.join(root, 'modules/kaleido-rgb/index.ts')]: stub('kaleido-rgb.js'),
} : {};

// Native-only modules and their browser stand-ins (./stubs).
const STUBS = {
  '@qvac/sdk': 'qvac-sdk.js',
  'expo-file-system': 'expo-file-system.js',
  'expo-file-system/legacy': 'expo-file-system.js',
  'expo-secure-store': 'expo-secure-store.js',
  'react-native-bare-kit': 'unavailable.js',
};

module.exports = function applyWebPreview(config) {
  config.resolver.platforms = [...new Set([...config.resolver.platforms, 'web'])];
  const previous = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (platform === 'web') {
      if (REDIRECTS[moduleName]) moduleName = REDIRECTS[moduleName];
      if (STUBS[moduleName]) return { type: 'sourceFile', filePath: stub(STUBS[moduleName]) };
      // The Spark SDK's `require` build is for Node (gRPC over http2); its
      // browser build sits under `import`. Spark loads graphql-ws with import():
      // that split bundle is requested by path, where Metro picks lib/index.mjs,
      // so the importing side has to resolve to the same file.
      if (/^(@buildonspark\/spark-sdk(\/.*)?|graphql-ws)$/.test(moduleName)) {
        return context.resolveRequest(
          { ...context, isESMImport: true, unstable_conditionNames: ['browser', 'import', 'default'] },
          moduleName, platform);
      }
      context = { ...context, unstable_conditionNames: ['browser', 'require'] };
    }
    const resolved = previous(context, moduleName, platform);
    if (platform === 'web' && resolved.type === 'sourceFile') {
      const wrapper = WRAPPED[resolved.filePath] ?? APP_FILES[resolved.filePath];
      if (wrapper && context.originModulePath !== wrapper) return { type: 'sourceFile', filePath: wrapper };
    }
    return resolved;
  };
  return config;
};
