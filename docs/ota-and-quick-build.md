# OTA updates and iOS Quick builds

This is how the team installs Rate on a physical iPhone without waiting for
TestFlight, and how JS-only fixes reach those installs in about a minute.

## Channels

| Binary | Feature channel (`EXPO_PUBLIC_CHANNEL`) | EAS Update channel |
| --- | --- | --- |
| Quick build, TestFlight / beta Release | `beta` | `preview` |
| Store Release | `store` | `production` |

A `preview` update never reaches a store binary, and a `production` update
never reaches a Quick build.

## Runtime version: fingerprint

`runtimeVersion.policy` is `fingerprint`, not `appVersion`. Rate ships custom
native code (Bark, rgb-lib, QVAC, bare-kit) that can change without a marketing
version bump. `appVersion` would keep the same runtime (`0.21.0`) after a
native bump and let an incompatible JS bundle load. Fingerprint hashes native
projects, native dependencies, and Expo config, so a native change produces a
new runtime and old binaries ignore the update.

`fingerprint.config.js` skips Expo config versions because Release CI rewrites
`version` / `buildNumber` on the runner. CI also sets
`EXPO_UPDATES_FINGERPRINT_OVERRIDE` from a clean tree before stamping the
per-binary update channel.

A native change needs a new Quick build or Release. JS/asset changes use OTA.

## Launch behaviour

`expo-updates` checks on cold start with `fallbackToCacheTimeout: 0`, downloads
in the background, and applies the bundle on the **next** cold start. The app
repeats that download after launch and never calls `reloadAsync`, so a payment
in flight is not interrupted. Testers see “Update downloaded. Restart the app
to apply it.”

## Code signing

Updates are always fetched over HTTPS from `u.expo.dev`. End-to-end code
signing (the binary rejects an update that was not signed with the team's
private key) needs an Expo Production or Enterprise plan:

```bash
npx expo-updates codesigning:generate \
  --key-output-directory ../rate-updates-keys \
  --certificate-output-directory certs \
  --certificate-validity-duration-years 10 \
  --certificate-common-name "KaleidoSwap"
npx expo-updates codesigning:configure \
  --certificate-input-directory certs \
  --key-input-directory ../rate-updates-keys
npx expo-updates configuration:syncnative --platform ios
npx expo-updates configuration:syncnative --platform android
```

Commit `certs/certificate.pem` and the native config. Store the private key as
the GitHub secret `EXPO_UPDATES_CODE_SIGNING_KEY`. Never commit the private key.
Until that certificate is in the repo, publishes are unsigned and rely on Expo
account auth plus HTTPS.

Dispatch **OTA update** on the branch you want to publish (GitHub's **Use
workflow from** selector). `production` is allowed only when that branch is
`main`.

## Local OTA publish

```bash
EXPO_TOKEN=... pnpm ota:publish preview "Fix send fee label"
EXPO_TOKEN=... pnpm ota:publish production "Store hotfix"
```

## iPhone registration

1. Add the tester to the Firebase App Distribution group `internal`.
2. The tester opens the Firebase invite on the iPhone and shares the UDID.
3. Run **Register iOS device** with that name and UDID.
4. Run **Quick build** on the branch you want to test (GitHub's **Use workflow
   from** selector). The workflow recreates the ad hoc profile with every
   enabled device.

## Expected durations

| Job | Expected |
| --- | --- |
| OTA update | 1–2 min after install cache |
| Register iOS device | under 1 min |
| Quick build, warm cache | well under the current 25–31 min TestFlight job |
| Quick build, cold cache | similar to today's iOS Release archive |
