#!/usr/bin/env bash
# Fetches rgb-lib's browser (wasm) build into preview/web/vendor so the web
# preview can run "RGB on this phone" for real, the way the browser extension
# does. About 20 MB, not committed. Without it the preview shows RGB as offline.
#
#   bash preview/web/fetch-rgb-wasm.sh
set -euo pipefail
VERSION="${RGB_LIB_WASM_VERSION:-1.0.0-beta.9}"
DIR="$(cd "$(dirname "$0")" && pwd)/vendor/rgb-lib-wasm"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
(cd "$TMP" && npm pack "@utexo/rgb-lib-wasm@$VERSION" --silent >/dev/null && tar xzf ./*.tgz)
rm -rf "$DIR" && mkdir -p "$DIR"
cp -R "$TMP/package/." "$DIR/"
# Metro has no import.meta; the preview always passes the wasm URL to init anyway.
sed -i.bak 's/import\.meta\.url/globalThis.location.href/' "$DIR/rgb_lib_wasm_bindings.js" && rm -f "$DIR/rgb_lib_wasm_bindings.js.bak"
echo "rgb-lib-wasm $VERSION -> $DIR"
