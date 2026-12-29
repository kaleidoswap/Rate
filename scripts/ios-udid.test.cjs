const { test } = require('node:test');
const assert = require('node:assert/strict');

async function load() {
  return import('./ios-udid.mjs');
}

test('accepts classic and modern UDID forms', async () => {
  const { isValidUdid, assertUdid } = await load();
  assert.equal(isValidUdid('a'.repeat(40)), true);
  assert.equal(isValidUdid('00008030-001A2B3C4D5E6F70'), true);
  assert.equal(assertUdid(' 00008030-001a2b3c4d5e6f70 '), '00008030-001A2B3C4D5E6F70');
});

test('rejects truncated or spaced values', async () => {
  const { isValidUdid } = await load();
  assert.equal(isValidUdid('not-a-udid'), false);
  assert.equal(isValidUdid('00008030-001A2B3C4D5E6F7'), false);
});
