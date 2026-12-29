# iOS Simulator and Maestro

These flows drive the KaleidoSwap app on an iOS Simulator. They do not change app behavior.

## Build and launch

From the repo root, on a Mac with Xcode, CocoaPods, Node 24, and pnpm 10:

```bash
bash scripts/ios-simulator.sh all
```

That installs dependencies, checks out the pinned `kaleido-pay` sibling, runs `pod install`, builds a Release simulator app with ad-hoc signing, installs `com.kaleidoswap.wallet`, and launches it.

Useful variants:

```bash
SIMULATOR_UDID=<udid> bash scripts/ios-simulator.sh build
bash scripts/ios-simulator.sh install
bash scripts/ios-simulator.sh launch
MAESTRO_FLOW=.maestro/launch-smoke.yaml bash scripts/ios-simulator.sh maestro
```

Release is the default because the JS bundle is inside the app. Set `IOS_CONFIGURATION=Debug` only when Metro is already running.

Simulator signing must stay enabled (`CODE_SIGN_IDENTITY=-`). Disabling signing breaks Keychain and SecureStore.

## Maestro

Install Maestro, boot a simulator, and install the app first.

```bash
# Fresh simulator. Creates a throwaway wallet and stops before the recovery phrase is confirmed.
maestro test .maestro/onboarding-to-backup.yaml

# Existing wallet. Does not erase app data.
maestro test .maestro/dashboard-smoke.yaml
maestro test .maestro/launch-smoke.yaml
```

`onboarding-to-backup.yaml` clears app state. Do not run it on a simulator whose wallet you need to keep.

New wallets default to mainnet. These flows never fund a wallet. Switch protocols to a test network in Settings before any receive or send check, and never send mainnet funds.

The recovery-phrase screen is sensitive. The onboarding flow asserts the warning and does not take a screenshot of the phrase.

## GitHub Actions

`.github/workflows/ios-simulator-maestro.yml` is `workflow_dispatch` only. It builds the simulator app on macOS, runs the launch and onboarding flows, and uploads Maestro screenshots. It does not run on pull requests, so the regular CI workflow stays the required check.
