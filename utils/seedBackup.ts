import AsyncStorage from '@react-native-async-storage/async-storage';

/** Whether this wallet's recovery phrase was saved: checked word by word, viewed in Settings, or typed in to restore it. */
export const seedBackupKey = (walletId: number) => `rate:seed-backed-up:${walletId}`;
export const isSeedBackedUp = async (walletId: number): Promise<boolean> => (await AsyncStorage.getItem(seedBackupKey(walletId))) === '1';
export const markSeedBackedUp = (walletId: number): Promise<void> => AsyncStorage.setItem(seedBackupKey(walletId), '1');
