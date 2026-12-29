#!/usr/bin/env bash
# Publish a JS/asset OTA update with EAS Update.
#
#   EXPO_TOKEN=... pnpm ota:publish preview "Fix send fee label"
#   EXPO_TOKEN=... pnpm ota:publish production "Store hotfix"
#
# Optional: EXPO_UPDATES_CODE_SIGNING_KEY=/path/to/private-key.pem
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

CHANNEL="${1:-}"
MESSAGE="${2:-}"
PLATFORM="${3:-all}"
if [ -z "$CHANNEL" ] || [ -z "$MESSAGE" ]; then
  echo "Usage: pnpm ota:publish <preview|production> <message> [all|ios|android]" >&2
  exit 1
fi
if [ "$CHANNEL" != "preview" ] && [ "$CHANNEL" != "production" ]; then
  echo "Channel must be preview or production" >&2
  exit 1
fi
if [ "$PLATFORM" != "all" ] && [ "$PLATFORM" != "ios" ] && [ "$PLATFORM" != "android" ]; then
  echo "Platform must be all, ios, or android" >&2
  exit 1
fi
if [ -z "${EXPO_TOKEN:-}" ]; then
  echo "Set EXPO_TOKEN (https://expo.dev/accounts/[account]/settings/access-tokens)" >&2
  exit 1
fi

ARGS=(--channel "$CHANNEL" --message "$MESSAGE" --platform "$PLATFORM" --non-interactive)
if [ -n "${EXPO_UPDATES_CODE_SIGNING_KEY:-}" ]; then
  ARGS+=(--private-key-path "$EXPO_UPDATES_CODE_SIGNING_KEY")
elif [ -f "$ROOT/certs/certificate.pem" ]; then
  echo "certs/certificate.pem is present but EXPO_UPDATES_CODE_SIGNING_KEY is not set." >&2
  echo "Refusing to publish an unsigned update that signed binaries would reject." >&2
  exit 1
fi

pnpm dlx eas-cli@28.5.0 update "${ARGS[@]}"
