const { test } = require('node:test');
const assert = require('node:assert/strict');

// The stamp helpers are ESM; load them through a small dynamic import.
async function load() {
  return import('./configure-updates-native.mjs');
}

test('accepts preview and production channels only', async () => {
  const { assertChannel } = await load();
  assert.equal(assertChannel('preview'), 'preview');
  assert.equal(assertChannel('production'), 'production');
  assert.throws(() => assertChannel('beta'), /preview or production/);
});

test('stamps the iOS expo-channel-name header', async () => {
  const { stampIosChannel } = await load();
  const plist = `<plist><dict>
    <key>EXUpdatesRequestHeaders</key>
    <dict>
      <key>expo-channel-name</key>
      <string>preview</string>
    </dict>
  </dict></plist>`;
  assert.match(stampIosChannel(plist, 'production'), /<string>production<\/string>/);
});

test('stamps the Android request headers meta-data', async () => {
  const { stampAndroidChannel } = await load();
  const manifest = '<meta-data android:name="expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY" android:value="{&quot;expo-channel-name&quot;:&quot;preview&quot;}"/>';
  assert.match(stampAndroidChannel(manifest, 'production'), /production/);
});
