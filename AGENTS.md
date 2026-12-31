# AGENTS.md

Guidance for coding agents working in this repository. `CLAUDE.md` imports this file, so keep this one current.

## Commands

```bash
pnpm install            # postinstall prepares Bark, rgb-lib (iOS), the QVAC worker bundle and Mind skills
pnpm run setup:siblings # clones ../universal-bolt12 (KaleidoPay imports @universal-bolt12/* from source)

expo start              # Expo dev server
expo run:ios            # Run on the iOS simulator
expo run:android        # Run on the Android emulator

pnpm test               # All Jest tests
pnpm exec jest path/to/file.test.ts
pnpm exec tsc --noEmit && pnpm check:test-types
pnpm lint
```

Use Node 24 (CI and release run Node 24). Coverage floor: `jest.config.js` (62% statements, 64% lines, 59% branches, 58% functions), enforced in CI by `jest --coverage`. Raise it when you add tests, never lower it.

`qvac/worker.bundle.js` and `qvac/addons.manifest.json` are generated on install and prebuild and are not tracked.

## Architecture

**KaleidoSwap Wallet** (codename `rate`) is a non-custodial Bitcoin and RGB wallet built with React Native (Expo SDK 54). It covers Spark, Lightning, Arkade, Bark and RGB, swaps (KaleidoSwap maker and Flashnet), Nostr social features and an on-device AI assistant (KaleidoMind / Prismo).

### Entry flow

`index.ts` (polyfills: Buffer, crypto, EventSource; background payment check) → `App.tsx` (Redux Provider, PersistGate, theme providers, navigation). Navigation lives in `App.tsx`: pre-auth screens (setup, restore) and the main app with bottom tabs (Wallet, Contacts, Activity, Settings; Scan sits in the bar as an action) plus stack and modal screens. Prismo opens from Settings as the `PrismoChat` stack screen and becomes a tab only with `settings.prismoInTabBar` (Preferences).

### State (Redux Toolkit + redux-persist)

Slices in `store/slices/`: `wallet`, `node`, `assets`, `transactions`, `settings`, `ui`, `contacts`, `swap`, `nostr`, `chat`.

Persisted: `settings`, `ui`, `contacts`, `nostr`, `chat` (unread counts and paid markers only, never message content), and `swap.swapHistory`. Everything else is rebuilt at runtime.

Use the typed hooks from `store/hooks.ts`: `useAppDispatch()`, `useAppSelector()`, and domain hooks such as `useWallet()` and `useSettings()`.

### Services

`services/` holds the business logic; screens and components don't call APIs directly.
- `protocols/index.ts`: the `protocolManager` singleton (`@kaleidoswap/wallet-engine`) and account helpers. `protocols/engine.ts` registers and connects every adapter, holds the build-time protocol switches (`EXPO_PUBLIC_*`) and registers the WDK module loaders.
- `kaleidoPay/`: Send's ways to pay (Spark, Lightning, Arkade Intents swaps, Bark, RGB, merchant offers, recovery).
- `DatabaseService.ts`: SQLite (expo-sqlite). The file is **not** encrypted, so it must never hold secrets: seeds live in SecureStore via `SecurityService`, and `setSetting(..., encrypted=true)` throws unless a key is set.
- `NostrService.ts` / `NWCService.ts`: Nostr and NIP-47 Wallet Connect. `nwc/` holds the NWC-backed RGB node adapter and the phone-wallet host.
- `SecurityService.ts`: biometric auth and SecureStore.
- `QVACService.ts`: on-device model lifecycle (LLM and Whisper via `@qvac/sdk`); the catalog is `qvacModels.ts`.
- `mindAgent.ts`: the one KaleidoMind agent runner (fast path → recipe → agentic), shared by chat and voice. `walletTools.ts`, `merchantTools.ts`, `aiMemory.ts` and `aiKnowledge.ts` are its tool sources.

### Protocol layer (`@kaleidoswap/wallet-engine`)

Adapters registered in `services/protocols/engine.ts`:
- **Spark**: `MobileSparkAdapter` (`@tetherto/wdk-wallet-spark`).
- **RGB node**: `NwcRgbAdapter` (a remote RGB Lightning node over Nostr Wallet Connect) by default, or `RlnWdkAdapter` over HTTP with `EXPO_PUBLIC_RGB_VIA_NWC=0`.
- **Arkade**: `ArkadeWdkAdapter` on `@arkade-os/sdk`, with SQLite VTXO storage (`arkadeStorage.ts`). Lightning goes through Arkade Intents swaps (`services/kaleidoPay/arkadeIntents.ts`) on `@arkade-os/swap`'s swap client (`arkadeSwapClient.ts`, its records in the same SQLite database): the review prices from the providers' published cards, paying asks the chosen provider for one binding quote and lets the client fund, follow and refund the swap. The `kaleidoswap/arkade` venue only finishes swaps made before the client. A provider must speak the client's `unified-htlc-v1` contract; one that cannot read the request (`unsupported_payload` with no error code) is shown as unavailable until the app restarts.
- **Bark**: `BarkReactNativeAdapter` (`@secondts/bark-react-native`, needs a dev build).
- **RGB on this phone** (`RGB_L1`): `RgbLibWdkAdapter` over KaleidoSwap's rgb-lib fork, which adds the calls swaps need (its mobile release's xcframework and Android libraries, fetched and checksum-verified on install, plus the vendored generated bindings `RgbLib.swift` and `rgb_lib.kt`; `KALEIDO_RGB_IOS_XCFRAMEWORK` and `KALEIDO_RGB_ANDROID_JNILIBS` install local builds) through the app's Expo module `modules/kaleido-rgb` (autolinked from `modules/`; one serial thread per open wallet; errors as `ERR_RGB_*` codes), bridged in `services/protocols/rgbLibRn.ts`. Config is in `services/protocols/rgbL1.ts`.
  - Mainnet or Mutinynet, switchable. Each network is its own RGB wallet with its own ready flag and cloud backup. Mainnet keeps rgb-lib's original data folder when it is the seed's home network, else `rgb-mainnet`. Mutinynet is rgb-lib's custom signet (`SIGNET_CUSTOM`) and opens in `rgb-mutinynet-signetcustom` (`rgbL1DataId`). SIGNET wallets from earlier builds are left untouched (`rgbL1DataFolder`, `switchRgbL1Network` in `engine.ts`).
  - A wallet folder without rgb-lib's `wallet_manifest.json` was last opened before BDK 3: the module moves its `bdk_db` aside (`bdk_db.pre-beta7`, never deleted) and `goOnline`'s full scan rebuilds it (`legacyBdkCacheAction`).
  - Wallets open with IFA among their schemas except on mainnet, where rgb-lib refuses it (`rgbLibSchemas`). All rgb-lib calls of a wallet go through `RgbLibRnAccount`'s serial queue.
  - The app's single `'RGB'` account is the paired RGB node when connected (a plain NWC Lightning wallet is not one: `rgbNodeConnected()`), else this wallet. After the node changes call `reconcileRgbOnDevice()`. Resolve the account with `rgbAccountAdapter()` / `toEngineProtocol('RGB')`, never by hard-coding `'RGB_LN'` (keep that for node-only features: Lightning, channels, maker swaps).
- **Swaps**: `screens/SwapScreen.tsx` uses `kaleidoClientManager` (maker) and `flashnetClientManager` (Spark AMM), initialized in `engine.ts`. The maker's submarine and reverse swaps (`services/makerV2.ts`) are bitcoin-only: `makerV2Settle.ts` builds the lockup script and the script-path claim and refund in TypeScript (the `kaleidoswap` wasm SDK does not run on Hermes), `makerSwapRun.ts` agrees a swap and pays it at most once, `makerV2Settlement.ts` decides from the chain when to send them and `components/MakerSwapSettlement.tsx` runs that every minute. On-chain BTC ⇄ USDT on RGB (`services/makerSwaps/`, priced by `makerPairs.ts`) runs on the native `kaleidoswap-react-native` SDK and never leaves the on-chain RGB wallet: a submarine swap pays the invoice of a reverse one (`pair.ts`), `settle.ts` claims or refunds from the chain, and `MakerSwapSettlement` keeps it going. USDT ⇄ bitcoin in Arkade (`services/arkadeSwaps.ts`) is one such swap whose Lightning side Arkade pays or receives; its terms are agreed when the review opens. A swap is always paid from, and received into, the app's own accounts, and only between different assets: `makerRoutesInApp` offers no bitcoin ⇄ bitcoin route (records of earlier ones are still settled).
- **Move funds** (`screens/MoveFundsScreen.tsx`, `services/moveFunds.ts`): bitcoin between the wallet's own accounts, never through a maker swap. On-chain → Arkade is Arkade's boarding, Arkade → on-chain an exit, on-chain ⇄ Spark a deposit or withdrawal, Spark ⇄ Arkade a Lightning payment. Only accounts on the same network, and a move is arrived only on the receiving account's own proof. `MakerSwapSettlement` follows open ones.

Utilities: `hooks/useProtocol.ts` (`useProtocolManager()`, `useActiveProtocol()`, `useProtocolStatus()`), `utils/account-routing.ts` (asset families, routes, destination detection), `utils/swap-model.ts` (pairs, venue detection, HTLC capacity).

`metro.config.js` stubs the engine's optional peers the app doesn't ship (`@utexo/*`, `@kaleidoswap/wdk-wallet-liquid`, the wasm root of `kaleidoswap`), resolves `@arkade-os/sdk` from the app root, and maps `@universal-bolt12/*` to the sibling checkout.

### Theming

`theme/index.ts` exports the design tokens; don't hardcode colors or spacing. Read them through `useAppTheme()` (`theme/ThemeProvider.tsx`), which most components already do; about 60 files still import the static `theme`.

**Dark-only for now.** `App.tsx` never passes `lightTheme` to `AppThemeProvider`, so the Settings theme picker is intentionally omitted. Light mode needs every screen on `useAppTheme()` and a provider that switches themes.

Token helpers:
- `protocolColor(p)` / `protocolTint(p, alpha)`: per-protocol accents (`theme.colors.protocol`). Never re-hardcode protocol hexes.
- `theme.colors.networks`: per-network colors for Send/Receive destinations. `theme.colors.brand.violet` is the secondary brand accent.
- `leading(fontSize, multiplier)`: converts a `typography.lineHeight` multiplier to the absolute px RN needs (the raw tokens are CSS-style multipliers).

Shared UI primitives are exported from `components/index.ts` (`Button`, `Card`, `Input`, `Badge`, `SegmentedTabs`, `CopyButton`, `SectionHeader`, `Divider`, `Sheet`, `Callout`, `AmountText`, `EmptyState`, …). Prefer them over hand-rolled pills, tabs, dividers and copy buttons.

Alerts: call `Alert.alert` from `utils/appAlert.ts`, not React Native's. `AppAlertHost` draws it in the app's style, above sheets and never over the app lock.

### Other patterns

- Async work uses `createAsyncThunk`; screens dispatch thunks through the action hooks.
- The AI assistant runs QVAC on device (Qwen 0.8B / 2B by device RAM) through `@kaleidoswap/mind`; models need a physical device and download on first use (~0.5–1.3 GB LLM, ~80 MB Whisper). Voice input is `components/VoiceInput.tsx` (QVAC Whisper).
- Secrets live in `expo-secure-store`. Configuration comes from `EXPO_PUBLIC_*` environment variables.
