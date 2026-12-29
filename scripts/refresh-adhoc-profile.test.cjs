const { test } = require('node:test');
const assert = require('node:assert/strict');

async function load() {
  return import('./refresh-adhoc-profile.mjs');
}

test('keeps only distribution certificates and enabled iOS devices', async () => {
  const { pickDistributionCertificates, enabledIosDevices } = await load();
  assert.deepEqual(
    pickDistributionCertificates([
      { attributes: { certificateType: 'IOS_DEVELOPMENT' } },
      { attributes: { certificateType: 'IOS_DISTRIBUTION' } },
    ]).map((c) => c.attributes.certificateType),
    ['IOS_DISTRIBUTION'],
  );
  assert.equal(
    enabledIosDevices([
      { attributes: { status: 'ENABLED', platform: 'IOS' } },
      { attributes: { status: 'DISABLED', platform: 'IOS' } },
    ]).length,
    1,
  );
});
