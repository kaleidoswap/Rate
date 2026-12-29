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
if [ -z "$CHANNEL" ] || [ -z "$MESSAGE" ]; then
  echo "Usage: pnpm ota:publish <preview|production> <message>" >&2
  exit 1
fi
if [ "$CHANNEL" != "preview" ] && [ "$CHANNEL" != "production" ]; then
  echo "Channel must be preview or production" >&2
  exit 1
fi
if [ -z "${EXPO_TOKEN:-}" ]; then
  echo "Set EXPO_TOKEN (https://expo.dev/accounts/[account]/settings/access-tokens)" >&2
  exit 1
fi

ARGS=(--channel "$CHANNEL" --message "$MESSAGE" --non-interactive)
if [ -n "${EXPO_UPDATES_CODE_SIGNING_KEY:-}" ]; then
  ARGS+=(--private-key-path "$EXPO_UPDATES_CODE_SIGNING_KEY")
elif [ -f "$ROOT/certs/certificate.pem" ]; then
  echo "certs/certificate.pem is present but EXPO_UPDATES_CODE_SIGNING_KEY is not set." >&2
  echo "Refusing to publish an unsigned update that signed binaries would reject." >&2
  exit 1
fi

pnpm dlx eas-cli@16.32.0 update "${ARGS[@]}"
