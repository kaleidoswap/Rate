/**
 * Background OTA download for wallet builds.
 *
 * expo-updates already checks on cold start and applies a downloaded update on
 * the *next* cold start (fallbackToCacheTimeout 0). This helper repeats the
 * check after launch so a slow network still gets the bundle, and never calls
 * reloadAsync — a reload mid-payment would drop an in-flight send.
 */
import * as Updates from 'expo-updates';
import ToastService from './ToastService';

export type OtaCheckResult = 'skipped' | 'none' | 'downloaded' | 'error';

export type OtaUpdatesClient = {
  isEnabled: boolean;
  checkForUpdateAsync: () => Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync: () => Promise<{ isNew: boolean }>;
};

export async function downloadAvailableUpdate(
  updates: OtaUpdatesClient = Updates,
  options: { isDev?: boolean; notify?: boolean } = {},
): Promise<OtaCheckResult> {
  const isDev = options.isDev ?? __DEV__;
  if (isDev || !updates.isEnabled) return 'skipped';
  try {
    const check = await updates.checkForUpdateAsync();
    if (!check.isAvailable) return 'none';
    const fetched = await updates.fetchUpdateAsync();
    if (!fetched.isNew) return 'none';
    if (options.notify !== false) {
      ToastService.getInstance().info('Update downloaded. Restart the app to apply it.');
    }
    return 'downloaded';
  } catch (error) {
    console.warn('[ota] update check failed', error);
    return 'error';
  }
}
