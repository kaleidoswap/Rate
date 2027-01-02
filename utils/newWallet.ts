import AsyncStorage from '@react-native-async-storage/async-storage';
import { snapshotWalletKey, type SnapshotWallet } from '../services/balanceSnapshot';

/**
 * A wallet created in this app that has not held anything yet, so its zero
 * balance is true before the accounts connect. Restored wallets, and those
 * created before this was recorded, are never marked.
 */
const newWalletKey = (wallet: SnapshotWallet | null | undefined) => {
  const key = snapshotWalletKey(wallet);
  return key && `rate:new-wallet:${key}`;
};

export async function markWalletNew(wallet: SnapshotWallet): Promise<void> {
  const key = newWalletKey(wallet);
  if (key) await AsyncStorage.setItem(key, '1').catch(() => {});
}

export async function isWalletNew(wallet: SnapshotWallet | null | undefined): Promise<boolean> {
  const key = newWalletKey(wallet);
  return !!key && (await AsyncStorage.getItem(key).catch(() => null)) === '1';
}

/** Once it has held something. */
export async function forgetNewWallet(wallet: SnapshotWallet | null | undefined): Promise<void> {
  const key = newWalletKey(wallet);
  if (key) await AsyncStorage.removeItem(key).catch(() => {});
}
