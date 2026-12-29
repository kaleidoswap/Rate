# KaleidoSwap Wallet

**A non-custodial, multi-protocol Bitcoin wallet with an on-device AI assistant.**

KaleidoSwap is a React Native (Expo) mobile wallet that brings Bitcoin, the Lightning
Network, RGB assets, and Bitcoin L2s (Spark, Arkade, Bark) together under one
self-custodial roof — driven by a private, **on-device** AI assistant and Nostr social
payments. Your keys, your assets, and your AI all stay on your phone.

> ⚠️ **Alpha software.** KaleidoSwap is under active development and **not production-ready**.
> Expect bugs, breaking changes, and incomplete features. The KaleidoMind AI assistant is
> **experimental** and can make mistakes — always review actions before confirming.
> New wallets use **Bitcoin mainnet, so real funds**: keep to small amounts and
> **do not store funds you can't afford to lose.** Experimental features are off by
> default in beta builds and can be turned on in Settings → Labs.

---

## Highlights

- 🔑 **Non-custodial & multi-protocol** — one HD wallet (BIP39) across Bitcoin on-chain,
  Lightning, RGB assets, Spark, Arkade, and Bark.
- 🤖 **On-device AI** — a private assistant (KaleidoMind), embodied by **Prismo**, an
  animated crystal character. It runs the LLM and speech models locally; nothing is sent
  to a cloud LLM by default.
- 🔁 **Atomic swaps** — trustless asset swaps via the KaleidoSwap maker network, plus
  Flashnet AMM pools on Spark.
- 🌐 **Nostr-native** — contacts, Lightning Zaps, Lightning Address, and NWC
  (Nostr Wallet Connect) to pair external apps.
- 🗺️ **Real-world spending** — discover Bitcoin-accepting merchants via BTC Map.
- 🔒 **Hardened by default** — biometric unlock, and seeds and keys held in the
  device secure store (never in the local database).

---

## Supported protocols

KaleidoSwap is built on a shared multi-protocol engine (`@kaleidoswap/wallet-engine`)
that routes operations to the active protocol adapter:

| Protocol | What it covers | Backed by |
|---|---|---|
| **Bitcoin / Lightning + RGB** | On-chain BTC, Lightning payments, and RGB asset transfers via an RGB Lightning Node | `kaleido-sdk` (RLN) |
| **Spark** | Spark L2 Bitcoin + tokens | `@buildonspark/spark-sdk` |
| **Arkade** | Ark VTXOs | `@arkade-os/sdk` |
| **Flashnet** | Spark AMM DEX pools | `@flashnet/sdk` |

Swaps are **KaleidoSwap-first**: the wallet quotes and executes trustless atomic swaps
against the KaleidoSwap maker API, with additional venues for breadth:

- **KaleidoSwap** — maker-based atomic swaps (primary).
- **Flashnet** — Spark AMM DEX pools.

---

## The AI assistant (KaleidoMind and Prismo)

The assistant is a natural-language interface to the wallet — ask it to check balances,
create invoices, send payments, swap assets, or find merchants, in chat or by voice.
It has a face: **Prismo**, an animated crystal character that looks, listens, thinks,
speaks and reacts in the Agent tab, in chat and in Talk.

- **Private by default.** The LLM (Qwen3.5 0.8B / 2B, by device RAM), Whisper speech-to-text
  and Supertonic 3 text-to-speech run **on device** through the
  [QVAC SDK](https://www.npmjs.com/package/@qvac/sdk). Conversations and transcription
  don't leave your phone.
- **One agent for chat and Talk.** A single runner (`services/mindAgent.ts`) powers both
  text chat and the hands-free Talk mode, built on the shared `@kaleidoswap/mind` engine.
  Payments from chat or voice still go through a confirmation sheet.
- **Explains Bitcoin, Lightning and RGB.** Concept questions ("what is a Lightning
  channel?") are answered from an on-device knowledge base (`services/aiKnowledge.ts`,
  EmbeddingGemma embeddings via QVAC), in English and Italian.
- **Voice.** Talk uses Whisper for transcription and **QVAC Supertonic 3** (Q8, ~127 MB,
  downloaded on first use) for multilingual neural speech, with Prismo's mouth following
  playback. Pick a feminine (F1) or masculine (M1) voice; the phone's system voice is the
  fallback and an option.
- **Prismo settings.** Switch the chat model, speech recognition model and voice, preview
  the voice, and use the danger zone to delete unused models or clear memory.
- **One language.** The app language (English or Italian, or follow the system) is shared
  with Prismo's replies, voice and transcription.
- **Physical device required.** On-device inference is **not available on a simulator /
  emulator** (the rest of the wallet works fine on one). Models download on first use
  (~0.5–1.3 GB LLM + ~80 MB Whisper + ~127 MB Supertonic).

---

## Architecture

`index.ts` (polyfills) → `App.tsx` (Redux + PersistGate + Theme + ErrorBoundary) →
`navigation/` (pre-auth setup flow ↔ main tabs + modals).

- **State** — Redux Toolkit + Redux Persist (`store/`).
- **Service layer** (`services/`) keeps screens free of direct SDK calls. At its center is
  **ProtocolManager** (`services/protocols/`), which routes every operation to the active
  protocol adapter (Spark, Arkade, RGB/RLN, Flashnet). Alongside it: the
  KaleidoMind agent (`mindAgent.ts` + `*Tools.ts`), on-device AI lifecycle
  (`QVACService.ts`), Nostr + NWC, and biometric auth + encrypted SQLite.
- **Theming** — design tokens in `theme/`, shared UI primitives in `components/` (some,
  such as `EmptyState` and `Callout`, are thin adapters over `@kaleidorg/kaleido-ui`).
- **Localization** — English and Italian strings in `localization/`.

> A legacy single-node path (`RGBApiService.ts`, `WalletManager.ts`) is **deprecated**,
> superseded by ProtocolManager.

---

## Tech stack

- **App** — React Native 0.81 + Expo SDK 54 (New Architecture), TypeScript
- **State** — Redux Toolkit, Redux Persist
- **Storage** — `expo-sqlite` for wallet metadata; `expo-secure-store` for seeds and keys
- **AI / voice** — `@qvac/sdk` (on-device LLM, Whisper, Supertonic 3 TTS), `@kaleidoswap/mind`
- **UI** — `@kaleidorg/kaleido-ui` shared components
- **Wallet engine** — `@kaleidoswap/wallet-engine` + protocol SDKs (Spark, Arkade, RGB, Flashnet)
- **Nostr** — `@nostr-dev-kit/ndk`, `nostr-tools`
- **Maps** — BTC Map in `react-native-webview` + BTC Map API

---

## Quick Start

### Dependency security

Run `pnpm audit` and `pnpm test:dependency-security` after dependency updates.
The latter checks malformed URL handling and Expo Metro image parsing against
the installed packages, including the CommonJS compatibility patch for
`decode-uri-component@0.5.0`. The patch changes only its module export, preserving
the upstream decoder fix. Expo Metro 0.83.3 is also patched to pass image file
contents to image-size 2 instead of its removed filename API. Install with pnpm
so the overrides and patches apply.

As of 2026-10-07, the dependency audit reports three remaining advisories with no
patched npm release: [node-forge](https://github.com/advisories/GHSA-86w9-cpqp-85rv)
(Expo CLI), [braces](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)
(Metro/Jest glob handling), and
[sprintf-js](https://github.com/advisories/GHSA-hp3w-g68c-fv3c)
(Jest's configuration loader). They remain visible in the audit; no advisory is
ignored. These dependency paths describe tooling usage, not a guarantee that all
possible uses are safe. Recheck upstream fixes before release.

### Prerequisites

- **Node.js** ≥ 20 and **pnpm** ≥ 10 (`npm i -g pnpm`). This repo uses pnpm; mixing in `npm install` is not supported.
- **Watchman** (recommended): `brew install watchman`.
- **For iOS:** macOS with **Xcode 16+** (iOS 18 SDK) and **CocoaPods** (`brew install cocoapods`). A **UTF-8 locale** is required (CocoaPods on Ruby 3.4 crashes otherwise).
- **For Android:** **Android Studio** + SDK (API 34+), a configured emulator or a connected device, and **JDK 17**.

> The app uses the **New Architecture** (default on Expo SDK 54).

### Install dependencies

```bash
git clone https://github.com/kaleidoswap/Rate.git
cd Rate
pnpm install        # postinstall prepares the Bark native module and QVAC addons
```

`pnpm install` resolves the multi-protocol stack (Spark, RLN/RGB, Arkade, Bark) from npm.
KaleidoPay imports `@universal-bolt12/*` from a sibling `../universal-bolt12` checkout
(`pnpm run setup:siblings`).

> ⚠️ **Do not symlink `node_modules`** (e.g. `ln -s` into another checkout). A self-referencing link causes `ELOOP: too many symbolic links`. If you hit it: `rm node_modules && pnpm install`.

Tester installs without TestFlight, and JS-only OTA updates, are documented in
[docs/ota-and-quick-build.md](docs/ota-and-quick-build.md).

### Native setup (Bark)

Bark's prebuilt native artifacts are fetched and prepared by this repo's own
`postinstall` (pnpm skips dependency postinstall scripts). If a native build
complains about missing Bark artifacts, run the step manually:

```bash
pnpm run setup:native
```

### Run on iOS

```bash
# CocoaPods (Ruby 3.4) needs a UTF-8 locale — export it for the session:
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

# Build + install + launch on a simulator (runs prebuild + pod install + xcodebuild):
npx expo run:ios

# …or pick a specific simulator / device:
npx expo run:ios --device "iPhone 16 Pro"
```

Notes:
- The **first build is slow** — it compiles the native modules, including Bark and the Spark/RGB SDKs.
- Bark 0.25.0 uses UniFFI 0.31.0-5. `scripts/prepare-bark-native.js` runs during `postinstall` and `setup:native`: it copies Bark's exact header-only runtime into its native package, isolates C++ namespaces and FFI type names, and removes only Bark's shared CocoaPods runtime dependency, so another UniFFI-based module can't clash with it. Do not replace this with a global version override: UniFFI string/buffer APIs differ between versions. Native artifacts are fetched by Bark's checksum-verifying installer when missing.
- When upgrading Bark or its UniFFI runtime, review the isolation script's version checks, run `pnpm run test:native-setup`, and rebuild the native app. A JavaScript reload cannot add the Bark native module to an old client.
- If `pod install` crashes with a Ruby `Unicode Normalization … ASCII-8BIT` error, you forgot the `LANG=en_US.UTF-8` export above.
- The **QVAC AI assistant requires a physical device** (no simulator support); the wallet itself runs fine on a simulator.

### Run on Android

```bash
# Have an emulator running (or a device connected — check with `adb devices`), then:
npx expo run:android
```

Notes:
- First build compiles the native modules + Gradle — allow several minutes.

### Run the dev server (after a native build is installed)

Once the app is installed on a simulator/device/emulator, you only need Metro for JS changes:

```bash
npx expo start --dev-client    # then press `i` for iOS or `a` for Android
```

### AI assistant & voice (on-device)

The AI assistant and voice mode (speech-to-text + text-to-speech) run **on-device
via the QVAC SDK, which requires a physical device** — they are unavailable on an
iOS simulator / Android emulator. The rest of the wallet works fine on a simulator.
QVAC logs are silent by default; set `"loggerConsoleOutput": true` (and
`"loggerLevel": "debug"` for native backend output) in `qvac.config.json` while
debugging.

### Managing the QVAC install (dev)

The on-device AI ships as a `bare` worker bundle plus natively-linked addons. The JS
worker bundle and the native addons must stay **in lockstep** — a stale bundle can request
an addon version that isn't in the native app and crash with `ADDON_NOT_FOUND`.
`pnpm install` keeps them aligned via `postinstall`, but when you change QVAC-related deps
or hit addon errors, re-sync manually:

```bash
pnpm run sync-qvac-bundle   # regenerate the QVAC worker bundle + relink native addons
```

Notes:
- `qvac.config.json` lists the enabled QVAC plugins (LLM completion, Whisper
  transcription, TTS) — edit it to add/remove on-device capabilities, then re-run
  `sync-qvac-bundle`.
- `@qvac/sdk` 0.21 ships the speech and LLM engines as split addons whose
  Android/iOS prebuilds live in per-platform packages (`@qvac/*-android-arm64`,
  `@qvac/*-ios`). They are pinned in `package.json` at the versions the SDK's
  addons need; when bumping `@qvac/sdk`, `sync-qvac-bundle` names any that must
  change.
- After changing native addons you must **rebuild** the app (`npx expo run:ios/android`);
  a Metro reload alone won't pick them up.
- Models are **not** bundled — they download on first launch on a physical device
  (~0.5–1.3 GB LLM + ~80 MB Whisper + ~127 MB Supertonic 3 voice).
- Agent skills are bundled separately: `pnpm run bundle-skills` regenerates
  `skills.bundle.json` from the shared `@kaleidoswap/mind` skills plus the
  app-specific ones in `skills/`.

---

## Usage

### First-time setup

1. **Create or restore** a wallet (12-word BIP39 recovery phrase).
2. **Secure it** — set a password and enable biometric unlock.
3. **Back up** your recovery phrase offline.
4. **Connect** — the app configures the protocol adapters for your selected network.

### Everyday operations

- **Send / Receive** — across Bitcoin, Lightning, RGB, Spark, Arkade, and Bark; scan
  Bitcoin addresses, Lightning invoices, RGB invoices, and LNURL via the QR scanner.
- **Swap** — quote and execute atomic swaps via the KaleidoSwap maker network (and
  Flashnet AMM where available).
- **Ask Prismo** — "send 50,000 sats to John", "create an invoice for $25", "swap
  10 USDT to BTC", "find coffee shops that accept Bitcoin", or "what is RGB?" — in chat or
  in Talk.
- **Activity** — filter by type, period and network from the filter sheet; a payment
  still pending or marked "Needs checking" can be removed from this phone's records.
  Contacts have their own search bar.
- **Arkade** — pending payments are recovered automatically; maintenance and exit
  options live in the Arkade account settings.
- **Social** — Zap Nostr contacts, pay a Lightning Address, or connect an external app
  with NWC. The Profile screen shows your Nostr QR card and Lightning address, with a
  shortcut to Nostr settings.

---

## Testing

```bash
pnpm test               # run all tests
pnpm test:watch         # watch mode
pnpm test:coverage      # coverage report
pnpm exec jest path/to/file.test.ts   # single file
```

iOS Simulator builds and Maestro smoke flows are documented in [.maestro/README.md](.maestro/README.md). Build and launch with `bash scripts/ios-simulator.sh all`.

Coverage floor (enforced by `jest.config.js` and checked in CI): current coverage, about 36% statements/lines, 35% functions, 34% branches. Raise it as tests are added.

---

## Building

This is a **prebuilt** Expo project (it has `ios/` and `android/` directories), so use
`expo run:*`, not `expo start --ios/--android`.

### Development

```bash
npx expo run:ios          # iOS simulator/device (first build compiles native code)
npx expo run:android      # Android emulator/device
npx expo start --dev-client   # JS-only changes after a native build is installed
```

### Production (EAS)

Build profiles live in `eas.json` (`development`, `preview`, `production`):

```bash
eas build --profile development --platform ios      # dev client, internal distribution
eas build --profile preview     --platform android  # internal test build
eas build --profile production   --platform ios      # store build (auto-increments version)
```

---

### Native passkeys for browser payments

Use a native build with a credential provider and screen lock on the phone. The phone registers a passkey for `kaleidoswap.com` while pairing a browser. The passkey authorizes individual payment requests. Wallet funds use the signing keys of the paired mobile wallet.

The domain must serve the following association files over HTTPS with a 200 response, no redirects and a JSON content type.

- `/.well-known/apple-app-site-association` must include `644JA45Z2S.com.kaleidoswap.wallet` in `webcredentials.apps`. Enable Associated Domains in the signing profile.
- Browser payment approval on Android is deferred. To enable it in a future release, configure the installed APK's public signing certificate fingerprint in both the website's `/.well-known/assetlinks.json` and the app build. The GitHub APK workflow reads the `RATE_ANDROID_PASSKEY_CERT_SHA256` repository variable. A Google Play build needs the Play app signing certificate fingerprint.

## Project structure

```
rate/
├── screens/        # React Native screens
├── services/       # Business logic, protocol adapters, AI agent, integrations
├── store/          # Redux slices, hooks, selectors
├── components/     # Reusable UI primitives
├── navigation/     # Navigation configuration
├── theme/          # Design tokens (dark)
├── hooks/          # React hooks (e.g. useProtocol)
├── utils/          # Helpers (account routing, swap model, …)
├── localization/   # App and Prismo strings (English, Italian)
├── skills/         # KaleidoMind agent skills
├── types/          # TypeScript definitions
└── assets/         # Static assets
```

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ELOOP: too many symbolic links … node_modules` | A self-referencing `node_modules` symlink. `rm node_modules && pnpm install`. |
| iOS `pod install` → `Unicode Normalization … ASCII-8BIT` | `export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` before running. |
| `npx expo` prompts to install a different Expo version | `node_modules` is broken — reinstall so the local `expo` is used. |
| AI assistant unavailable | On-device inference needs a **physical device**, or pair a desktop KaleidoMind provider. If a model fails to load, the Agent banner shows the reason; Retry downloads a corrupt model again. |

---

## Roadmap

The next chapters of KaleidoSwap, grouped by horizon. Items move up as they land.

### Now — in progress

- **Agentic-first wallet** — promote the KaleidoMind agent from a tab to the *primary*
  interface: agent-driven send / receive / swap, multi-step task execution, proactive
  suggestions, and persistent on-device memory.
- **White Noise chats by default** — adopt [White Noise](https://github.com/parres-hq/whitenoise)
  (MLS-over-Nostr) as the default end-to-end-encrypted messaging layer for 1:1 and group
  chat, with payments embedded directly in conversation.
- **Lite vs Advanced modes** — a real mode switch: **Lite** hides protocol plumbing (one
  balance; send / receive / swap / chat), **Advanced** exposes per-protocol accounts,
  channels / LSP, RGB internals, and node settings.

### Next

- **Nostr profile onboarding & key management** — first-run Nostr identity setup (profile,
  relays, NIP-05), clean separation of the wallet seed from the Nostr identity key,
  import / export of the Nostr key, and per-app NWC key scoping.
- **Light mode** — finish the theming migration (move screens from the static dark `theme`
  onto `useAppTheme()` so the Light / System toggle becomes real).
- **Background payments & notifications** — reliable incoming-payment and swap-status push
  via `expo-background-task` + `expo-notifications`.

### Later

- **Encrypted cloud backup & recovery** — beyond the 12 words: encrypted backup of
  contacts, Nostr identity, and app settings.
- **Hardware-signer / external-key support** — sign with an external key device.
- **More languages** — the app and Prismo speak English and Italian today; more to come.
- **Per-protocol UX maturity** — Spark token discovery and Arkade
  onboarding surfaced consistently across the wallet.

---

## Contributing

1. Fork the repository and create a feature branch.
2. Make your changes and add tests where applicable.
3. Ensure `pnpm test` passes.
4. Submit a pull request.

## License

MIT License — see [LICENSE](LICENSE).

### Test Bark on mobile

Bark is enabled by default on **signet**. Rebuild the native app after updating;
Expo Go and a JavaScript-only reload cannot add the native SDK.

```bash
pnpm install
EXPO_PUBLIC_BARK=1 EXPO_PUBLIC_BARK_NETWORK=signet pnpm exec expo prebuild --platform android
EXPO_PUBLIC_BARK=1 EXPO_PUBLIC_BARK_NETWORK=signet pnpm android --device
```

On macOS, use `--platform ios` and `pnpm ios --device`. Keep a separate test wallet.

- Open **Dashboard → Bark**, **Receive → Receive on Bark**, or **Settings → Wallet Protocols → Bark**.
- Check the network and connection/recovery status. Bark balances are shown separately
  and excluded from the dashboard total. Signet sats have no fiat valuation.
- Under **Receive on Bark**, choose **Ark** and generate a request. Fund it from
  [Second's signet faucet](https://signet.2nd.dev), then tap **Sync account**.
- **Lightning** requires a positive whole-satoshi amount. **On-chain funding** creates
  a BDK funding address; after confirmation, **Review boarding** explicitly moves
  an entered amount into Bark, with a confirmation prompt and network fees.
- **Send from Bark** opens the normal send flow with Bark selected. Shared `ark1` /
  `tark1` addresses require account selection when opened from the generic send flow;
  Bark and Arkade are separate servers. Check the network on the review screen.
- Pending payments remain pending. For an unknown outcome, sync and check activity
  before retrying. Unknown fees are shown as unavailable.
- Restart the app and sync again to check persistence. Bark activity also appears in
  the shared history with its network label.

`EXPO_PUBLIC_BARK=0` disables Bark. Mainnet requires explicit
`EXPO_PUBLIC_BARK_NETWORK=mainnet`, `EXPO_PUBLIC_BARK_SERVER_URL`, and
`EXPO_PUBLIC_BARK_ESPLORA_URL`; these values are bundled at build time.
Unilateral exit/recovery operations remain library APIs, without dedicated mobile controls.
Native device linking and funded flows must be verified in a development build.

### Test bridged RGB assets on Signet or Mutinynet

To override the public Signet default, set `EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS`. Set
`EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS` for Mutinynet before bundling. Release
builds read the corresponding GitHub Actions variable without `EXPO_PUBLIC_`.
Provide a JSON object keyed by decimal EVM chain IDs. Each entry has `rpcUrl`,
`minMintLockBlocks` and `maxMintLockBlocks`. Use the chain and lock limits for
the bridge being tested and a trusted HTTPS RPC that serves state at finalized
blocks. These values ship in the public app bundle. Keep API secrets out of them.

Rate defaults to UTEXO’s public Signet profile when the Signet override is empty. Its SDK uses Arbitrum One (`42161`) with
`https://arb1.arbitrum.io/rpc` and mint lock limits of 1200 and 28800 blocks.
The Signet Utexo USDT contract is `rgb:uVMNCuVU-U00Y_wv-6~7ZbW7-tEuUMcE-pB0wDzC-nt7Qsdc`.
Settings also lists the separate mainnet contract from Utexo’s stage-mainnet deployment. Native BFA minting on this build is limited to test networks.
[Utexo Signet deployment](https://github.com/UTEXO-Protocol/rgb-lib-wasm/issues/134#issuecomment-7102964005) · [Stage-mainnet manifest](https://github.com/UTEXO-Protocol/enclave-signer/releases/tag/stage-mainnet-v0.1.2) · [SDK mint lock defaults](https://github.com/UTEXO-Protocol/rgb-sdk-web/blob/c0f3b02a69918ef8066e38d2839e3f56cd73a7ad/src/config.ts#L147-L161)

Select the matching network under Settings → RGB on this phone and receive a
test asset using an invoice from Rate. Refresh RGB activity and verify that
the transfer settles and the asset appears in Assets after restarting the app.
Use an explicit empty map (`{}`) to run without an EVM bridge on that network.

### Connect an RGB dApp over Nostr Wallet Connect

On a fresh beta install, open **Settings → Advanced → RGB → This phone**, select the dApp’s network, then tap **Connect**. For the Mosaik Signet preview, select **Mutinynet**. In Mosaik choose the phone wallet, then open **Scan** in Rate and scan the Nostr wallet authorization QR. Review the app’s public key, permissions, network and expiry. Revoke its access under **Settings → Connected apps**.

Mosaik can read balances and request **Prepare wallet**. Rate shows the Bitcoin outputs and mining fee and asks for approval before signing. Taking a P2P order still requires the extension’s swap interface.

Rate serves WebRGB operations over encrypted NIP-47 requests on the KaleidoSwap Nostr relay. A compatible app requests the required methods through a NWC-08 authorization QR. Operations that create invoices, send RGB assets, create outputs or sign messages require approval on the unlocked phone. The standard Lightning NWC client remains available for connecting an external wallet.

#### Receive a Utexo Mint transfer

Utexo Mint’s current wallet picker supports WalletConnect v2 and selected browser extensions. To use Rate, select **Signet** on the phone, then open **Settings → Connected apps → Create Utexo Mint invoice**. Rate prepares an amountless invoice valid for one day. A first receipt accepts any contract because the wallet has yet to import the asset. Once the wallet knows Utexo USDT, the preset requests that exact contract. Rate identifies the received asset from the transfer’s contract ID. Copy the invoice while at least 12 hours remain. In Mint select **Paste invoice** with the receiving wallet disconnected. Check the bridge details in Mint and authorize the deposit in your EVM wallet. This path does not establish an NWC session or provide phone verification of the prepared mint.

### AI library baseline

The app pins `@kaleidoswap/mind` to `0.11.0` and uses the in-process wallet bindings,
not the desktop Node provider. Normal installs use the published package. For
local engine development, build the sibling core and run
`SYNC_MIND_LOCAL=1 pnpm sync-mind`; launch Metro with the same flag to watch it.
`SYNC_MIND_FORCE=1` also permits a mismatched local version and is for development only.
Reinstall with `pnpm install --force --ignore-scripts` to restore the published
package after an overlay. Dataset collection remains off; adding consent and
review UI is a separate integration. Validate voice/model behavior on a physical
device before shipping an app release.

---

Read the announcement: [Introducing Rate: AI-Powered Self-Sovereign RGB Lightning Wallet](https://kaleidoswap.com/blog/introducing-rate).

More about our product suite on [kaleidoswap.com](https://kaleidoswap.com/products). 

Release notes are in [CHANGELOG.md](CHANGELOG.md).
