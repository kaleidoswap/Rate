#!/usr/bin/env node
/**
 * Fetches rgb-lib's iOS binary (rgb_libFFI.xcframework) from the mobile release
 * of KaleidoSwap's rgb-lib fork, which adds the calls swaps need, and checks it
 * against the pinned SHA-256. Also checks that the vendored ios/RgbLib.swift is
 * that release's generated binding. Run on install; macOS only.
 *
 * KALEIDO_RGB_SKIP_IOS_DOWNLOAD=1 skips the download when not building for iOS.
 * KALEIDO_RGB_IOS_XCFRAMEWORK=<path> installs a framework built from the fork's
 * sources instead, for development.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RGB_LIB_VERSION = '0.3.0-beta.9-kaleidoswap.1';
const RELEASE_URL = `https://github.com/kaleidoswap/rgb-lib/releases/download/mobile-v${RGB_LIB_VERSION}`;
const XCFRAMEWORK_URL = `${RELEASE_URL}/rgb_libFFI.xcframework.zip`;
// From the release's SHA256SUMS.
const XCFRAMEWORK_SHA256 = '3e770e685f455806a7aab15ea8942665163b719b4889e3a3242c23f196435716';
// The release's RgbLib.swift.
const BINDING_SHA256 = '5dff0043af11269e85bc298587fb76d0a56d5f237a83ceb4a269ee13ae080505';

const IOS_DIR = path.join(__dirname, '..', 'ios');
const FRAMEWORK = 'rgb_libFFI.xcframework';
const MARKER = '.rgb-lib-version';

const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Throws unless ios/RgbLib.swift is the pinned generated binding. */
function verifyBinding(iosDir = IOS_DIR) {
  const actual = sha256File(path.join(iosDir, 'RgbLib.swift'));
  if (actual !== BINDING_SHA256) {
    throw new Error(`ios/RgbLib.swift is not rgb-lib ${RGB_LIB_VERSION}'s binding (sha256 ${actual}).`);
  }
}

/** Whether the pinned framework is already in place. */
function isInstalled(iosDir = IOS_DIR) {
  const marker = path.join(iosDir, FRAMEWORK, MARKER);
  return fs.existsSync(path.join(iosDir, FRAMEWORK, 'Info.plist')) && fs.existsSync(marker)
    && fs.readFileSync(marker, 'utf8').trim() === `${RGB_LIB_VERSION} ${XCFRAMEWORK_SHA256}`.trim();
}

function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'kaleido-rgb-install' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Download failed: HTTP ${res.statusCode}`));
        return;
      }
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => hash.update(chunk));
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(hash.digest('hex'))));
      out.on('error', reject);
      res.on('error', reject);
    }).on('error', reject);
  });
}

async function install(iosDir = IOS_DIR) {
  verifyBinding(iosDir);
  if (process.platform !== 'darwin') return 'skipped: not macOS';
  if (process.env.KALEIDO_RGB_SKIP_IOS_DOWNLOAD === '1') return 'skipped: KALEIDO_RGB_SKIP_IOS_DOWNLOAD=1';
  if (isInstalled(iosDir)) return 'already installed';
  const zip = path.join(iosDir, `${FRAMEWORK}.zip`);
  const target = path.join(iosDir, FRAMEWORK);
  const local = process.env.KALEIDO_RGB_IOS_XCFRAMEWORK;
  if (local) {
    if (!fs.existsSync(path.join(local, 'Info.plist'))) throw new Error(`No framework at ${local}.`);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(local, target, { recursive: true });
    return `installed from ${local}`;
  }
  if (!XCFRAMEWORK_SHA256) throw new Error(`rgb-lib ${RGB_LIB_VERSION} for iOS has no pinned release yet.`);
  try {
    console.log(`[kaleido-rgb] Downloading rgb-lib ${RGB_LIB_VERSION} for iOS…`);
    const digest = await download(XCFRAMEWORK_URL, zip);
    if (digest !== XCFRAMEWORK_SHA256) throw new Error(`Checksum mismatch for ${FRAMEWORK}.zip: ${digest}`);
    fs.rmSync(target, { recursive: true, force: true });
    execFileSync('unzip', ['-q', '-o', zip, '-d', iosDir], { stdio: 'inherit' });
    if (!fs.existsSync(path.join(target, 'Info.plist'))) throw new Error(`${FRAMEWORK} missing after extraction`);
    fs.writeFileSync(path.join(target, MARKER), `${RGB_LIB_VERSION} ${XCFRAMEWORK_SHA256}\n`);
    return 'installed';
  } finally {
    fs.rmSync(zip, { force: true });
  }
}

if (require.main === module) {
  install().then(
    (result) => console.log(`[kaleido-rgb] rgb-lib iOS framework: ${result}`),
    (error) => {
      console.error(`[kaleido-rgb] ${error.message}`);
      process.exit(1);
    },
  );
}

module.exports = { RGB_LIB_VERSION, RELEASE_URL, download, sha256File, XCFRAMEWORK_SHA256, BINDING_SHA256, verifyBinding, isInstalled, install };
