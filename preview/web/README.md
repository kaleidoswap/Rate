# Web preview

Runs the real app (`index.ts` → `App.tsx`, the same store, navigation and
screens) in a browser through `react-native-web`. It is for looking at screens
and flows where there is no simulator: CI containers, Linux, a quick check of
a layout at several phone sizes.

```bash
pnpm install && pnpm run setup:siblings
pnpm web:preview            # http://localhost:8081, open at a phone-sized window
```

Screenshots without opening a browser (needs Playwright's Chromium):

```bash
node preview/web/drive.cjs '[{"click":"text=Receive"},{"wait":4000},{"shot":"receive"}]'
VW=375 VH=667 node preview/web/drive.cjs '[{"shot":"dashboard-se"}]'
```

Screenshots go to `output/web-preview/`; the browser profile (and so the
preview wallet) lives in `output/web-preview/.profile`.

## What is real and what is not

Real: every screen and component, the theme and Satoshi fonts, Redux and
redux-persist, navigation, SQLite (expo-sqlite's wasm build), wallet creation
and Spark (its browser SDK connects to mainnet).

Stand-ins, all in `stubs/` and wired in `metro.web.js`:

| Module | In the preview |
| --- | --- |
| `expo-secure-store` | `localStorage`. **Not secure: use throwaway wallets only, never a seed that holds funds.** |
| `expo-file-system` | In memory, gone on reload |
| `@qvac/sdk`, `react-native-bare-kit` | Model catalog only; Prismo cannot load a model |
| RGB on this phone, Bark | Not available (native libraries): the app shows them as offline |

Also different from a phone:

- No status bar or home indicator: safe-area insets are 0. For the height a
  screen really gets on an iPhone 14/15, use `VH=763`.
- Camera, biometrics, haptics, notifications and background tasks do nothing.
- A browser enforces CORS; a phone does not. `drive.cjs` starts Chromium with
  web security off. In a normal browser some lookups (Binance price,
  kaleidoswap.me identity) are blocked.
- Animations fall back to the JS driver, so judge motion on a device.

The preview only exists with `RATE_WEB_PREVIEW=1`: `metro.config.js` loads
`metro.web.js` then, and every rule in it applies to the `web` platform alone.
