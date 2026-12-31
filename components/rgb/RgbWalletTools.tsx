import React, { useState } from 'react';
import { Alert } from '../../utils/appAlert';
import { useAppLanguage } from '../../localization/useAppLanguage';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { refreshRgbAssets } from '../../store/slices/assetsSlice';
import { rgbAccountAdapter } from '../../services/protocols';
import { rgbWalletErrorMessage, rgbWalletSupport } from '../../utils/rgb-wallet';
import { deleteFailedRgbTransfers } from '../../services/rgbWallet';
import { RgbUtxoSheet } from './RgbUtxoSheet';
import { RgbSettingsRow } from './RgbSettingsList';
import { DrainSheet } from './DrainSheet';
import { loadBtcBalance } from '../../store/slices/walletSlice';

const NO_ASSETS: never[] = [];

/** The RGB account's UTXO and drain sheets, opened from anywhere that lists the RGB wallet's tools. */
export function useRgbWalletSheets() {
  const dispatch = useAppDispatch();
  const assets = (useAppSelector(s => s.assets?.rgbAssets) ?? NO_ASSETS) as Array<{ asset_id: string; ticker: string; precision?: number }>;
  const [open, setOpen] = useState<'utxos' | 'drain' | null>(null);
  const [reason, setReason] = useState<string | undefined>();
  const refresh = () => { void dispatch(refreshRgbAssets()); };
  const close = () => { setOpen(null); setReason(undefined); };

  const sheets = (
    <>
      <RgbUtxoSheet visible={open === 'utxos'} onClose={close} assets={assets} reason={reason} onCreated={refresh} />
      {open === 'drain' && <DrainSheet visible onClose={close} onDrained={() => { void dispatch(loadBtcBalance()); }} />}
    </>
  );
  return { sheets, openUtxos: () => setOpen('utxos'), openDrain: () => setOpen('drain') };
}

/** Settings › RGB › Advanced: the maintenance rows the RGB account in use supports. */
export function RgbWalletTools() {
  const { t: translate } = useAppLanguage();
  const support = rgbWalletSupport(rgbAccountAdapter());
  const { sheets, openDrain } = useRgbWalletSheets();
  const clearFailed = () => Alert.alert(
    'Remove failed transfers?',
    'Transfers that failed or expired moved nothing. Removing them only tidies your history.',
    [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: async () => {
          try {
            const removed = await deleteFailedRgbTransfers(rgbAccountAdapter());
            Alert.alert(removed ? 'Removed' : 'Nothing to remove', removed ? 'Failed transfers are gone from your history.' : 'There were no failed transfers.');
          } catch (e) {
            Alert.alert('Couldn’t remove them', rgbWalletErrorMessage(e, 'delete'));
          }
        },
      },
    ],
  );
  return (
    <>
      {support.deleteTransfer && <RgbSettingsRow label={translate('Remove failed transfers')} detail={translate('Only tidies your history')} onPress={clearFailed} />}
      {support.drain && <RgbSettingsRow label={translate('Send all bitcoin')} detail={translate('Assets stay, but later transfers need new bitcoin for fees')} onPress={openDrain} />}
      {sheets}
    </>
  );
}
