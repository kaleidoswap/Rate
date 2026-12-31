#!/usr/bin/env node
/**
 * Fetches rgb-lib's Android libraries from the mobile release of KaleidoSwap's
 * rgb-lib fork and checks them against the pinned SHA-256, and checks that the
 * vendored rgb_lib.kt is that release's generated binding. Run on install.
 *
 * KALEIDO_RGB_SKIP_ANDROID_DOWNLOAD=1 skips the download when not building for Android.
 * KALEIDO_RGB_ANDROID_JNILIBS=<path> installs a jniLibs folder built from the
 * fork's sources instead, for development.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { RGB_LIB_VERSION, RELEASE_URL, download, sha256File } = require('./download-rgb-lib-ios');

const ZIP = 'rgb-lib-android-jni.zip';
// From the release's SHA256SUMS.
const JNI_SHA256 = '6a5af97760860ca78f27550413e66b59dddb247fb0a03d823415ad01b070e715';
// The release's rgb_lib.kt.
const BINDING_SHA256 = '605d26cde04cf23379a333d178736bd75a397adf12778f4ff22df88bee1a49b0';

const MAIN_DIR = path.join(__dirname, '..', 'android', 'src', 'main');
const MARKER = '.rgb-lib-version';

async function install(mainDir = MAIN_DIR) {
  const actual = sha256File(path.join(mainDir, 'java', 'org', 'rgbtools', 'rgb_lib.kt'));
  if (actual !== BINDING_SHA256) throw new Error(`rgb_lib.kt is not rgb-lib ${RGB_LIB_VERSION}'s binding (sha256 ${actual}).`);
  if (process.env.KALEIDO_RGB_SKIP_ANDROID_DOWNLOAD === '1') return 'skipped: KALEIDO_RGB_SKIP_ANDROID_DOWNLOAD=1';
  const target = path.join(mainDir, 'jniLibs');
  const local = process.env.KALEIDO_RGB_ANDROID_JNILIBS;
  if (local) {
    if (!fs.existsSync(path.join(local, 'arm64-v8a'))) throw new Error(`No Android libraries at ${local}.`);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(local, target, { recursive: true });
    return `installed from ${local}`;
  }
  const marker = path.join(target, MARKER);
  const version = `${RGB_LIB_VERSION} ${JNI_SHA256}`;
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === version) return 'already installed';
  if (!JNI_SHA256) return `not installed: rgb-lib ${RGB_LIB_VERSION} has no pinned release yet, and the Android build stops without it`;
  const zip = path.join(mainDir, ZIP);
  try {
    console.log(`[kaleido-rgb] Downloading rgb-lib ${RGB_LIB_VERSION} for Android…`);
    const digest = await download(`${RELEASE_URL}/${ZIP}`, zip);
    if (digest !== JNI_SHA256) throw new Error(`Checksum mismatch for ${ZIP}: ${digest}`);
    fs.rmSync(target, { recursive: true, force: true });
    execFileSync('unzip', ['-q', '-o', zip, '-d', mainDir], { stdio: 'inherit' });
    fs.writeFileSync(marker, `${version}\n`);
    return 'installed';
  } finally {
    fs.rmSync(zip, { force: true });
  }
}

if (require.main === module) {
  install().then(
    (result) => console.log(`[kaleido-rgb] rgb-lib Android libraries: ${result}`),
    (error) => {
      console.error(`[kaleido-rgb] ${error.message}`);
      process.exit(1);
    },
  );
}

module.exports = { BINDING_SHA256, install };
