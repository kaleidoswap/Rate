const { test } = require('node:test');
const assert = require('node:assert/strict');

async function load() {
  return import('./register-ios-device.mjs');
}

test('returns the existing device instead of creating a duplicate', async () => {
  const { registerIosDevice } = await load();
  const result = await registerIosDevice({
    name: 'Ada',
    udid: '00008030-001A2B3C4D5E6F70',
    list: async () => [{ id: 'dev-1', attributes: { udid: '00008030-001A2B3C4D5E6F70', name: 'Ada' } }],
    request: async () => { throw new Error('should not POST'); },
  });
  assert.equal(result.created, false);
  assert.equal(result.id, 'dev-1');
});

test('posts a new IOS device when the UDID is unknown', async () => {
  const { registerIosDevice } = await load();
  let posted;
  const result = await registerIosDevice({
    name: 'Lin iPhone',
    udid: 'a'.repeat(40),
    list: async () => [],
    request: async (method, path, { body }) => {
      posted = { method, path, body };
      return { data: { id: 'dev-2' } };
    },
  });
  assert.equal(result.created, true);
  assert.equal(posted.method, 'POST');
  assert.equal(posted.body.data.attributes.platform, 'IOS');
});
