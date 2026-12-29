const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const script = path.join(__dirname, 'require-env.sh');

test('passes when every named variable is set', () => {
  const result = spawnSync('bash', [script, 'FOO', 'BAR'], {
    encoding: 'utf8',
    env: { ...process.env, FOO: '1', BAR: '2' },
  });
  assert.equal(result.status, 0);
});

test('lists every missing secret and exits 1', () => {
  const result = spawnSync('bash', [script, 'EXPO_TOKEN', 'FIREBASE_SERVICE_ACCOUNT'], {
    encoding: 'utf8',
    env: { ...process.env, EXPO_TOKEN: '', FIREBASE_SERVICE_ACCOUNT: '' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /EXPO_TOKEN/);
  assert.match(result.stdout + result.stderr, /FIREBASE_SERVICE_ACCOUNT/);
});
