import { downloadAvailableUpdate } from './otaUpdates';

jest.mock('./ToastService', () => ({
  __esModule: true,
  default: { getInstance: () => ({ info: jest.fn() }) },
}));

function updates(partial: Partial<{
  isEnabled: boolean;
  available: boolean;
  isNew: boolean;
  fail: boolean;
}>) {
  return {
    isEnabled: partial.isEnabled ?? true,
    checkForUpdateAsync: jest.fn(async () => {
      if (partial.fail) throw new Error('offline');
      return { isAvailable: partial.available ?? false };
    }),
    fetchUpdateAsync: jest.fn(async () => ({ isNew: partial.isNew ?? true })),
  };
}

describe('downloadAvailableUpdate', () => {
  it('skips development and disabled runtimes', async () => {
    await expect(downloadAvailableUpdate(updates({}), { isDev: true })).resolves.toBe('skipped');
    await expect(downloadAvailableUpdate(updates({ isEnabled: false }), { isDev: false })).resolves.toBe('skipped');
  });

  it('downloads a new update without reloading', async () => {
    const api = updates({ available: true, isNew: true });
    await expect(downloadAvailableUpdate(api, { isDev: false, notify: false })).resolves.toBe('downloaded');
    expect(api.fetchUpdateAsync).toHaveBeenCalled();
  });

  it('returns none when the server has nothing newer', async () => {
    await expect(downloadAvailableUpdate(updates({ available: false }), { isDev: false })).resolves.toBe('none');
  });

  it('swallows network errors so launch is never blocked', async () => {
    await expect(downloadAvailableUpdate(updates({ fail: true }), { isDev: false })).resolves.toBe('error');
  });
});
