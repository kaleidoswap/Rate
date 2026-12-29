#!/usr/bin/env bash
#
# Archive an ad hoc IPA for Firebase App Distribution. Does not upload to
# TestFlight and does not bump the store build number in git.
#
# Required: ASC_KEY_P8 ASC_KEY_ID ASC_ISSUER_ID TEAM_ID PROFILE_NAME
# Optional: MARKETING_VERSION VERSION_CODE DERIVED_DATA
#
set -euo pipefail

export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${ASC_KEY_P8:?Set ASC_KEY_P8}"
: "${ASC_KEY_ID:?Set ASC_KEY_ID}"
: "${ASC_ISSUER_ID:?Set ASC_ISSUER_ID}"
: "${TEAM_ID:?Set TEAM_ID}"
: "${PROFILE_NAME:?Set PROFILE_NAME}"

WORKSPACE="ios/KaleidoSwap.xcworkspace"
SCHEME="KaleidoSwap"
CONFIG="Release"
BUILD_DIR="$ROOT/build"
ARCHIVE="$BUILD_DIR/KaleidoSwap.xcarchive"
EXPORT_DIR="$BUILD_DIR/export"
DERIVED_DATA="${DERIVED_DATA:-$BUILD_DIR/DerivedData}"

KEY_DEST_DIR="$HOME/.appstoreconnect/private_keys"
mkdir -p "$KEY_DEST_DIR"
KEY_DEST="$KEY_DEST_DIR/AuthKey_${ASC_KEY_ID}.p8"
if [ ! "$ASC_KEY_P8" -ef "$KEY_DEST" ]; then
  cp "$ASC_KEY_P8" "$KEY_DEST"
fi

echo "==> prepare native artifacts"
node modules/kaleido-rgb/scripts/download-rgb-lib-ios.js
node scripts/patch-bare-kit-linker.js
node node_modules/react-native-bare-kit/ios/link.mjs

echo "==> pod install"
( cd ios && pod install )

EXPORT_PLIST="$BUILD_DIR/ExportOptions-adhoc.plist"
mkdir -p "$BUILD_DIR"
sed -e "s/__TEAM_ID__/$TEAM_ID/" -e "s/__PROFILE_NAME__/$PROFILE_NAME/" \
  "$ROOT/scripts/ExportOptions-adhoc.plist" > "$EXPORT_PLIST"

if [ -n "${MARKETING_VERSION:-}" ]; then
  ( cd ios && agvtool new-marketing-version "$MARKETING_VERSION" )
fi
if [ -n "${VERSION_CODE:-}" ]; then
  # Local archive only — never written back to git.
  ( cd ios && agvtool new-version -all "$VERSION_CODE" )
fi

echo "==> archive (ad hoc)"
rm -rf "$ARCHIVE"
xcodebuild archive \
  -workspace "$WORKSPACE" \
  -scheme "$SCHEME" \
  -configuration "$CONFIG" \
  -archivePath "$ARCHIVE" \
  -derivedDataPath "$DERIVED_DATA" \
  -destination 'generic/platform=iOS' \
  DEVELOPMENT_TEAM="$TEAM_ID" \
  CODE_SIGN_STYLE=Manual \
  CODE_SIGN_IDENTITY="Apple Distribution" \
  PROVISIONING_PROFILE_SPECIFIER="$PROFILE_NAME"

python3 scripts/check-ios-frameworks.py "$ARCHIVE/Products/Applications/$SCHEME.app"

echo "==> export ad hoc ipa"
rm -rf "$EXPORT_DIR"
xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist "$EXPORT_PLIST" \
  -exportPath "$EXPORT_DIR"

IPA="$(ls "$EXPORT_DIR"/*.ipa | head -1)"
echo "==> built: $IPA"
mkdir -p "$ROOT/dist"
cp "$IPA" "$ROOT/dist/KaleidoSwap-quick.ipa"
