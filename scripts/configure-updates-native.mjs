#!/usr/bin/env node
/**
 * Stamp the expo-updates channel into the bare native projects and print the
 * fingerprint runtime version for this platform.
 *
 *   UPDATES_CHANNEL=preview node scripts/configure-updates-native.mjs --platform ios
 *
 * CI should:
 *   1. run this on a clean checkout (preview is the committed default)
 *   2. export EXPO_UPDATES_FINGERPRINT_OVERRIDE to the printed hash
 *   3. re-run with the build's channel so production stamps do not change the hash
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHANNELS = new Set(['preview', 'production']);

export function parseArgs(argv) {
  const out = { platform: null, channel: process.env.UPDATES_CHANNEL || 'preview', resolveOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--platform') out.platform = argv[++i];
    else if (arg === '--channel') out.channel = argv[++i];
    else if (arg === '--resolve-only') out.resolveOnly = true;
  }
  return out;
}

export function assertChannel(channel) {
  if (!CHANNELS.has(channel)) {
    throw new Error(`UPDATES_CHANNEL must be preview or production, got '${channel}'`);
  }
  return channel;
}

export function stampIosChannel(plist, channel) {
  if (!plist.includes('<key>EXUpdatesRequestHeaders</key>')) {
    throw new Error('Expo.plist is missing EXUpdatesRequestHeaders; run expo-updates configuration:syncnative');
  }
  return plist.replace(
    /(<key>expo-channel-name<\/key>\s*<string>)[^<]+(<\/string>)/,
    `$1${channel}$2`,
  );
}

export function stampAndroidChannel(manifest, channel) {
  const needle = 'expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY';
  if (!manifest.includes(needle)) {
    throw new Error('AndroidManifest.xml is missing the expo-updates request headers');
  }
  return manifest.replace(
    /android:name="expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY" android:value="[^"]*"/,
    `android:name="expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY" android:value="{&quot;expo-channel-name&quot;:&quot;${channel}&quot;}"`,
  );
}

export function resolveRuntimeVersion(platform) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'expo-updates', 'runtimeversion:resolve', '--platform', platform, '--workflow', 'generic'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'runtimeversion:resolve failed');
  }
  const line = result.stdout.trim().split('\n').filter(Boolean).at(-1);
  const parsed = JSON.parse(line);
  if (!parsed.runtimeVersion) throw new Error(`No runtimeVersion in: ${line}`);
  return parsed.runtimeVersion;
}

function writeChannel(platform, channel) {
  if (platform === 'ios' || platform === 'all') {
    const path = join(ROOT, 'ios/KaleidoSwap/Supporting/Expo.plist');
    writeFileSync(path, stampIosChannel(readFileSync(path, 'utf8'), channel));
  }
  if (platform === 'android' || platform === 'all') {
    const path = join(ROOT, 'android/app/src/main/AndroidManifest.xml');
    writeFileSync(path, stampAndroidChannel(readFileSync(path, 'utf8'), channel));
  }
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.platform || !['ios', 'android', 'all'].includes(args.platform)) {
      throw new Error('Usage: node scripts/configure-updates-native.mjs --platform ios|android|all [--channel preview|production]');
    }
    const channel = assertChannel(args.channel);
    const platforms = args.platform === 'all' ? ['ios', 'android'] : [args.platform];
    const hashes = {};
    for (const platform of platforms) hashes[platform] = resolveRuntimeVersion(platform);
    if (!args.resolveOnly) writeChannel(args.platform, channel);
    for (const platform of platforms) {
      console.log(`${platform}=${hashes[platform]}`);
    }
    if (process.env.GITHUB_OUTPUT) {
      const lines = platforms.map((platform) => `${platform}_runtime=${hashes[platform]}`).join('\n');
      writeFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`, { flag: 'a' });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
