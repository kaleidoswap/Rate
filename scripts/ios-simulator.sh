#!/usr/bin/env bash
# Build KaleidoSwap for the iOS Simulator, install it, and optionally run Maestro.
#
#   bash scripts/ios-simulator.sh build
#   bash scripts/ios-simulator.sh install
#   bash scripts/ios-simulator.sh launch
#   bash scripts/ios-simulator.sh maestro
#   bash scripts/ios-simulator.sh all
#
# Environment:
#   SIMULATOR_UDID     Simulator to use. Defaults to the booted simulator, or the
#                      first available iPhone if none is booted.
#   IOS_CONFIGURATION  Debug or Release. Default: Release (JS is bundled).
#   MAESTRO_FLOW       Flow file or directory. Default: .maestro/dashboard-smoke.yaml
#   SKIP_INSTALL       Set to 1 to reuse an existing node_modules and Pods tree.
#
# Simulator builds are ad-hoc signed (CODE_SIGN_IDENTITY=-). Keychain and
# SecureStore fail on the simulator when signing is disabled.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

CONFIGURATION="${IOS_CONFIGURATION:-Release}"
DERIVED="$ROOT/build/DerivedData"
APP="$DERIVED/Build/Products/${CONFIGURATION}-iphonesimulator/KaleidoSwap.app"
BUNDLE_ID="com.kaleidoswap.wallet"
COMMAND="${1:-all}"

export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing $1" >&2
    exit 1
  }
}

pick_simulator() {
  if [ -n "${SIMULATOR_UDID:-}" ]; then
    echo "$SIMULATOR_UDID"
    return
  fi
  local booted
  booted="$(xcrun simctl list devices booted | awk -F '[()]' '/Booted/ { print $2; exit }')"
  if [ -n "$booted" ]; then
    echo "$booted"
    return
  fi
  xcrun simctl list devices available | awk -F '[()]' '/iPhone/ && /Shutdown/ { print $2; exit }'
}

boot_simulator() {
  local udid="$1"
  xcrun simctl boot "$udid" >/dev/null 2>&1 || true
  xcrun simctl bootstatus "$udid" -b
}

prepare() {
  need pnpm
  need pod
  need xcodebuild
  if [ "${SKIP_INSTALL:-}" != "1" ]; then
    pnpm install
    pnpm run setup:siblings
    (cd ios && pod install)
  fi
}

build_app() {
  local udid="$1"
  prepare
  boot_simulator "$udid"
  echo "==> Building $CONFIGURATION for simulator $udid"
  xcodebuild \
    -workspace ios/KaleidoSwap.xcworkspace \
    -scheme KaleidoSwap \
    -configuration "$CONFIGURATION" \
    -sdk iphonesimulator \
    -destination "platform=iOS Simulator,id=$udid" \
    -derivedDataPath "$DERIVED" \
    -jobs 4 \
    CODE_SIGNING_ALLOWED=YES \
    CODE_SIGN_IDENTITY=- \
    ONLY_ACTIVE_ARCH=YES \
    build
  test -d "$APP"
  echo "==> Built $APP"
}

install_app() {
  local udid="$1"
  test -d "$APP" || {
    echo "No simulator app at $APP. Run: bash scripts/ios-simulator.sh build" >&2
    exit 1
  }
  boot_simulator "$udid"
  xcrun simctl install "$udid" "$APP"
  echo "==> Installed $BUNDLE_ID on $udid"
}

launch_app() {
  local udid="$1"
  boot_simulator "$udid"
  xcrun simctl launch "$udid" "$BUNDLE_ID"
}

run_maestro() {
  local udid="$1"
  need maestro
  local flow="${MAESTRO_FLOW:-$ROOT/.maestro/dashboard-smoke.yaml}"
  maestro --device "$udid" test "$flow"
}

UDID="$(pick_simulator)"
if [ -z "$UDID" ]; then
  echo "No iPhone simulator is available." >&2
  exit 1
fi
echo "==> Simulator $UDID"

case "$COMMAND" in
  build) build_app "$UDID" ;;
  install) install_app "$UDID" ;;
  launch) launch_app "$UDID" ;;
  maestro) run_maestro "$UDID" ;;
  all)
    build_app "$UDID"
    install_app "$UDID"
    launch_app "$UDID"
    ;;
  *)
    echo "Usage: bash scripts/ios-simulator.sh [build|install|launch|maestro|all]" >&2
    exit 1
    ;;
esac
