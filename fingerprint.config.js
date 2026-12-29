/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  // Keep the default skip, and ignore store version bumps. Release CI rewrites
  // app.json version / buildNumber on the runner; those must not fork the
  // runtime that EAS Update computes from git.
  sourceSkips: [
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'ExpoConfigVersions',
    'ExpoConfigRuntimeVersionIfString',
  ],
  ignorePaths: [
    // Channel headers are stamped per binary (preview vs production).
    'ios/KaleidoSwap/Supporting/Expo.plist',
    // Firebase configs are written from CI secrets and are absent from git.
    'android/app/google-services.json',
    'ios/**/GoogleService-Info.plist',
  ],
};
