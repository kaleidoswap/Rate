import {
  formatCreatedAt,
  formatUpdateDetails,
  formatUpdateSource,
  formatUpdateSummary,
  readAppUpdateInfo,
  resolveAppVersion,
  shortenToken,
} from './updateInfo';

const constants = {
  expoConfig: { version: '0.21.0', ios: { buildNumber: '656' }, android: { versionCode: 3 } },
};

describe('updateInfo', () => {
  it('shortens runtime hashes and update ids to 8 characters', () => {
    expect(shortenToken('4b98b35e9377ab018f2152d20493f932f2eca9fb')).toBe('4b98b35e');
    expect(shortenToken('abcd1234-eeee-ffff-aaaa-bbbbbbbbbbbb')).toBe('abcd1234');
    expect(shortenToken(null)).toBeNull();
  });

  it('prefers the native version and build number when present', () => {
    expect(resolveAppVersion({
      nativeAppVersion: '0.21.0',
      nativeBuildVersion: '700',
      expoConfig: { version: '0.22.0', ios: { buildNumber: '1' } },
    }, 'ios')).toEqual({ version: '0.21.0', buildNumber: '700' });
  });

  it('falls back to Expo config for the current platform', () => {
    expect(resolveAppVersion(constants, 'ios')).toEqual({ version: '0.21.0', buildNumber: '656' });
    expect(resolveAppVersion(constants, 'android')).toEqual({ version: '0.21.0', buildNumber: '3' });
  });

  it('labels development and disabled runtimes without inventing a channel', () => {
    const dev = readAppUpdateInfo({
      isDev: true,
      constants,
      os: 'ios',
      updates: { isEnabled: false, channel: null, runtimeVersion: null, isEmbeddedLaunch: true, updateId: null, createdAt: null },
    });
    expect(dev.sourceLabel).toBe('Updates disabled (dev)');
    expect(dev.summary).toBe('Build 656 · Updates disabled (dev)');
    expect(dev.details).toContain('Updates disabled (dev)');

    const disabled = readAppUpdateInfo({
      isDev: false,
      constants,
      os: 'ios',
      updates: { isEnabled: false },
    });
    expect(disabled.sourceLabel).toBe('Updates disabled');
  });

  it('shows Embedded for the bundle shipped inside the binary', () => {
    const info = readAppUpdateInfo({
      isDev: false,
      constants,
      os: 'ios',
      updates: {
        isEnabled: true,
        channel: 'preview',
        runtimeVersion: '4b98b35e9377ab018f2152d20493f932f2eca9fb',
        isEmbeddedLaunch: true,
        updateId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        createdAt: new Date('2026-12-01T10:00:00'),
      },
    });
    expect(info.sourceLabel).toBe('Embedded');
    expect(info.summary).toBe('Build 656 · preview · 4b98b35e · Embedded');
    expect(info.details).toContain('Source: Embedded');
    expect(info.details).toContain('Runtime: 4b98b35e9377ab018f2152d20493f932f2eca9fb');
  });

  it('shows OTA with a short update id and created-at stamp', () => {
    const createdAt = new Date(2026, 11, 29, 9, 36);
    const info = readAppUpdateInfo({
      isDev: false,
      constants,
      os: 'ios',
      updates: {
        isEnabled: true,
        channel: 'preview',
        runtimeVersion: '4b98b35e9377ab018f2152d20493f932f2eca9fb',
        isEmbeddedLaunch: false,
        updateId: '9f8e7d6c-1111-2222-3333-444444444444',
        createdAt,
      },
    });
    expect(info.sourceLabel).toBe(`OTA · 9f8e7d6c · ${formatCreatedAt(createdAt)}`);
    expect(info.summary).toContain('OTA · 9f8e7d6c');
    expect(info.details).toContain('Update ID: 9f8e7d6c-1111-2222-3333-444444444444');
    expect(info.details).toContain(`Created: ${formatCreatedAt(createdAt)}`);
  });

  it('keeps compact and full formatters aligned', () => {
    const runtime = {
      isEnabled: true,
      channel: 'production',
      runtimeVersion: 'f204253bbcdc1cd7cae283df80365347ecf628e0',
      isEmbeddedLaunch: false,
      updateId: '12345678-abcd',
      createdAt: null,
    };
    expect(formatUpdateSource(runtime, false)).toBe('OTA · 12345678');
    expect(formatUpdateSummary({
      buildNumber: '3',
      channel: 'production',
      runtimeShort: 'f204253b',
      sourceLabel: 'OTA · 12345678',
      updatesEnabled: true,
      isDev: false,
    })).toBe('Build 3 · production · f204253b · OTA · 12345678');
    expect(formatUpdateDetails({
      version: '0.21.0',
      buildNumber: '3',
      channel: 'production',
      runtimeVersion: runtime.runtimeVersion,
      runtimeShort: 'f204253b',
      updatesEnabled: true,
      isDev: false,
      isEmbeddedLaunch: false,
      updateId: runtime.updateId,
      updateIdShort: '12345678',
      createdAt: null,
      createdAtLabel: null,
      sourceLabel: 'OTA · 12345678',
    })).toContain('Channel: production');
  });
});
