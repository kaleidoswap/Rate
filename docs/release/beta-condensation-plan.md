# Closed beta: condensation plan

Goal: ship a closed beta (TestFlight public link + APK) of a wallet that does a
few things reliably on mainnet, instead of everything at once. Features that
are not ready move behind **Labs**, off by default. Nothing is deleted.

Target: closed beta opens the week of **7 December 2026**. Public store
listing after the maker runs on mainnet (27 January 2027) and the beta exit
criteria below hold: **late February to March 2027**.

## 1. What ships in the beta

| Tier | Features | State in the beta build |
|---|---|---|
| **Core** | Create / restore wallet, PIN + biometric, seed backup and reveal · Spark account (BTC, Lightning, on-chain deposit + claim) · Send, Receive, QR scan (BOLT11, LNURL, Lightning address, BTC address) · Activity · Assets · Lightning address · Fiat display and amount entry · **Swap on Flashnet** (BTC ↔ USDB on Spark) · **Bridge** (Flashnet Orchestra: deposit from and send to other chains) · Settings | On, no toggle |
| **Labs** (off, user can turn on) | Arkade account · Prismo (chat, Talk, voice, agent wallet) · Contacts + Nostr chat · Places to pay (map) · NWC connections · RGB node over NWC · Open a Lightning channel (LSP) | Hidden until enabled in Settings → Labs |
| **Held** (not in this build) | KaleidoSwap maker swaps + maker routes · RGB on this phone · Bark · Merchant offer deep links (KaleidoPay) | Compiled out with build-time flags; no toggle |

Why each Held item is held:

- **Maker swaps**: the default maker is `maker.signet.kaleidoswap.com`. A
  mainnet wallet cannot use it. They come back once the mainnet maker is live.
  Until then the Swap screen shows only the Flashnet venue, without the
  KaleidoSwap venue filter or the maker-routes link.
- **RGB on this phone**: the Lite onboarding turns it on **on mainnet**
  (`RGB_L1_DEFAULT_NETWORK = 'mainnet'`), but 0.17.0 runs stock rgb-lib
  0.3.0-beta.7. The BFA build was reverted on both platforms because of a
  binding/binary mismatch. Bridged USDT needs BFA. Holding real RGB assets on
  a library we are about to replace is the riskiest thing in the app. It comes
  back with a matching BFA binding + binary on both platforms.
- **Bark**: this is a third Ark implementation next to Arkade, and it has no
  device coverage.
- **Merchant offers**: the flow is a demo (`EXPO_PUBLIC_KALEIDOPAY_DEMO`).

## 2. The Labs mechanism

One module, `services/features.ts`, answers every "is this on?" question.

```ts
export type Feature =
  | 'arkade' | 'prismo' | 'social' | 'map' | 'nwc' | 'rgbNode' | 'lsp' // Labs
  | 'makerSwaps' | 'rgbOnDevice' | 'bark' | 'merchantOffer'; // Held

// Build ceiling: a beta build sets EXPO_PUBLIC_CHANNEL=beta.
// Held features are false in beta; Labs features are allowed but default off.
export function isAvailable(f: Feature): boolean;   // build allows it
export function useFeature(f: Feature): boolean;    // available && enabled (Redux)
```

- **Build ceiling.** `EXPO_PUBLIC_CHANNEL` (`dev` | `beta` | `store`) sets
  which features exist at all. `dev` keeps everything on, so day-to-day work
  is unchanged. Today's per-feature env flags (`EXPO_PUBLIC_BARK`,
  `EXPO_PUBLIC_RGB_L1`, `EXPO_PUBLIC_WDK_ARKADE`) are read inside
  `features.ts`, so there is one source of truth.
- **Runtime toggle.** Each Labs feature has a switch in a new Settings → Labs
  page, persisted in `settingsSlice` (`labs: Partial<Record<Feature,
  boolean>>`). Each switch has a one-line description and an "experimental"
  label.
- **Where it is enforced**:
  - **Tabs**: Contacts and Prismo tabs in `App.tsx` render only if
    `useFeature('social')` / `useFeature('prismo')`. The beta tab bar is
    Wallet + Activity.
  - **Routes**: register Labs/Held stack screens conditionally, the same way
    as the existing `__DEV__` screens (`App.tsx:277`).
  - **Entry points**: hide the rows and cards that navigate to them:
    - Settings rows: Map `:644`, NWC `:766`, RGB node `:880`, LSP `:899`, Prismo settings `:741`;
    - Dashboard: LSP card (the Swap button stays: Flashnet is Core);
    - Swap: the KaleidoSwap venue and the MakerRoutes link (`makerSwaps` is Held).
  - **Adapters**: don't register or connect adapters for features that are
    off (`services/protocols/wdk.ts`). A hidden screen must not leave a
    background connection running.
  - **Onboarding**: Lite becomes Spark only. Advanced offers only accounts
    whose feature is available.
  - **Prismo deep work**: no QVAC model download or worklet boot unless
    `prismo` is on.

### The rule that must not break: never hide money

An account that holds a balance is **always visible and can always be emptied
with Send**, whatever its feature state. This applies to someone upgrading
from 0.17 with funds in Arkade, Bark or RGB on this phone. Such an account
shows a "Labs / retiring" badge and offers send-only. Test this explicitly
(checklist B6).

### Note on app size

Labs hides features but does not shrink the binary. The QVAC native libraries
stay in the APK/IPA. Removing them for the beta would need a separate build
variant. That is not worth it for a closed beta; reconsider before the store.

## 3. Work breakdown

One PR per line, in this order. Only fixes go to `main` until the beta is cut.

| # | PR | Size |
|---|---|---|
| 1 | `features.ts` + Settings → Labs page + `EXPO_PUBLIC_CHANNEL` in `release.yml` | M |
| 2 | Gate tabs, routes and entry points listed above | M |
| 3 | Gate adapters + onboarding (Lite = Spark), plus the never-hide-money rule | M |
| 4 | Crash reporting, opt-in, with no wallet data in reports | S |
| 5 | Release job: Android release does not wait for iOS (`release.yml:249` needs both today) | S |
| 6 | Docs: fix the 0.17.0 changelog (BFA was reverted), make the README warning match the mainnet default, add a beta known-issues list | S |
| 7 | Cut **0.18.0** from the result | — |

## 4. Checklist to open the closed beta

**A. Build**
- [ ] A1. 0.18.0 built from a tag with `EXPO_PUBLIC_CHANNEL=beta`, green on both platforms.
- [ ] A2. Fresh install shows only Core features: tab bar is Wallet + Activity; Swap opens on Flashnet only.
- [ ] A4. Repo variable `FLASHNET_ORCHESTRA_KEY` is set, so the beta build shows the Bridge (it hides itself without the key).
- [ ] A3. No Held feature is reachable: deep links (KaleidoPay, preview) don't open it, and search in Settings doesn't find it.

**B. On a physical iPhone and a physical Android phone, with real funds (small amounts)**
- [ ] B1. Issue #38: seed is in Keychain/Keystore, the DB column is NULL, legacy migration works, reveal is gated, delete purges it.
- [ ] B2. Lightning: receive (invoice with amount, open amount, Lightning address) and send (BOLT11, LNURL-pay, Lightning address).
- [ ] B3. On-chain: deposit to Spark is claimed and credited; on-chain send.
- [ ] B4. Restore the seed on a second device and get the same Spark balance.
- [ ] B5. Kill the app mid-send and reopen: no double payment, and the status is correct.
- [ ] B6. Upgrade 0.17.0 → 0.18.0 with a balance in Arkade (and RGB if possible): the account stays visible and can be emptied.
- [ ] B7. Turn each Labs feature on, then off again: the app doesn't crash, and the adapter stops when the feature goes off.
- [ ] B8. Fiat entry: sats ↔ fiat conversion and Max in fiat mode (the two 0.17 money bugs).
- [ ] B9. Flashnet: BTC → USDB, then USDB → BTC. USDB shows in Assets after the swap, the price and fee shown match what was received, and both swaps appear in Activity.
- [ ] B10. Bridge: deposit from another chain into Spark, and a cross-chain send out. Both complete, and an interrupted order can be found again after a restart.

**C. Distribution**
- [ ] C1. TestFlight External Beta group has the build; public link works.
- [ ] C2. APK attached to the GitHub release.
- [ ] C3. Privacy policy and terms links in Settings → About (needed for external TestFlight and the stores).
- [ ] C4. One feedback channel announced to testers, plus a known-issues list.
- [ ] C5. Feature freeze announced: only fixes until the beta exit review.

## 5. Beta exit → store listing

- [ ] Mainnet maker live and stable; maker swaps re-enabled in a beta build (0.19) and used for real for at least 2 weeks.
- [ ] RGB on this phone back only with a matching BFA binding + binary on both platforms, plus a restore test from VSS.
- [ ] Crash-free sessions ≥ 99.5% over the last 14 days; no fund-loss bug open; no S1 in 14 days.
- [ ] Each Labs feature decided: promote to Core, keep in Labs, or remove.
- [ ] Legal review done (swaps, AI that prepares payments, jurisdictions), in step with the extension's store-listing gate.
- [ ] Store review prep: crypto-wallet guidelines, screenshots, description, demo notes for reviewers.

## 6. Open decisions

1. **Default L2: Spark only, or Arkade too?** Recommendation: Spark only in
   Core (native Lightning, no swap service in the payment path), Arkade in
   Labs.
2. **Prismo in the beta at all?** It is the most visible feature and the
   largest risk. Recommendation: Labs, so testers who want it can opt in and
   we get signal without making it the first impression.
3. **Bark: hold or remove?** Two Ark implementations double the maintenance.
   Decide before the store listing.

Decided: Swap on Flashnet and the Bridge are Core in the beta.
