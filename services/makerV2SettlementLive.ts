/** The wallet's own answers for `runMakerV2Settlement`: its recovery phrase and an on-chain address. */
import DatabaseService from './DatabaseService';
import { rgbAccountAdapter, rgbAccountIsOnDevice } from './protocols';
import { receiveAccountChain } from './kaleidoPay/connect';
import { runMakerV2Settlement, type SettleDeps } from './makerV2Settlement';

export const liveSettleDeps: SettleDeps = {
  mnemonic: async () => (await DatabaseService.getInstance().getActiveWallet().catch(() => null))?.encrypted_mnemonic ?? null,
  // Claimed and refunded bitcoin goes to the on-chain wallet on this phone, on the swap's own network.
  destination: async (network) => {
    if (!rgbAccountIsOnDevice() || receiveAccountChain('RGB') !== network) return null;
    const wallet: any = rgbAccountAdapter();
    if (!wallet?.isConnected?.() || typeof wallet.getReceiveAddress !== 'function') return null;
    const address = await wallet.getReceiveAddress();
    const value = typeof address === 'string' ? address : address?.address;
    return typeof value === 'string' && value ? value : null;
  },
};

export const settleMakerSwapsNow = (): Promise<void> => runMakerV2Settlement(liveSettleDeps);
