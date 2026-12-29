#!/usr/bin/env bash
# Fail fast when required environment variables (usually GitHub secrets) are missing.
# Usage: bash scripts/require-env.sh EXPO_TOKEN FIREBASE_SERVICE_ACCOUNT
set -euo pipefail

missing=()
for name in "$@"; do
  if [ -z "${!name:-}" ]; then
    missing+=("$name")
  fi
done

if [ "${#missing[@]}" -gt 0 ]; then
  echo "::error::Missing required secrets/variables: ${missing[*]}"
  echo "Add them under GitHub → Settings → Secrets and variables → Actions, then re-run."
  printf '  - %s\n' "${missing[@]}"
  exit 1
fi
