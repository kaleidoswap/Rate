import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Alert } from '../../utils/appAlert';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { useAppLanguage } from '../../localization/useAppLanguage';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { refreshRgbAssets } from '../../store/slices/assetsSlice';
import { rgbAccountAdapter } from '../../services/protocols';
import { rgbWalletErrorMessage, rgbWalletSupport } from '../../utils/rgb-wallet';
import { deleteFailedRgbTransfers } from '../../services/rgbWallet';
import { feedback } from '../../utils/feedback';
import { RgbUtxoSheet } from './RgbUtxoSheet';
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

/** Settings › RGB: UTXO & slot management and maintenance tools, for the RGB account in use. */
export function RgbWalletTools() {
  const t = useAppTheme();
  const { t: translate } = useAppLanguage();
  const support = rgbWalletSupport(rgbAccountAdapter());
  const { sheets, openUtxos, openDrain } = useRgbWalletSheets();
  if (!support.kind) return null;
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
  const rows = [
    ...(support.listUtxos || support.createUtxos ? [{ key: 'utxos', icon: 'cube-outline' as const, label: 'Manage UTXOs & Slots', detail: 'Assets, free receive slots and bitcoin for fees', onPress: openUtxos }] : []),
    ...(support.deleteTransfer ? [{ key: 'clear', icon: 'trash-outline' as const, label: 'Remove failed transfers', detail: 'Tidy the history: failed and expired transfers moved nothing', onPress: clearFailed }] : []),
    ...(support.drain ? [{ key: 'drain', icon: 'exit-outline' as const, label: 'Send all bitcoin', detail: 'Empty the plain bitcoin to one address; assets stay', onPress: openDrain }] : []),
  ];
  if (!rows.length) return null;

  return (
    <>
      <View style={{ borderBottomColor: t.colors.border.light, borderBottomWidth: StyleSheet.hairlineWidth }}>
        {rows.map((row, index) => (
          <TouchableOpacity key={row.key} accessibilityRole="button" accessibilityLabel={translate(row.label)}
            accessibilityHint={translate(row.detail)} activeOpacity={0.7} onPress={() => { feedback.select(); row.onPress(); }}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: t.spacing[2.5],
              paddingHorizontal: t.spacing[3], paddingVertical: t.spacing[2], borderTopColor: t.colors.border.light,
              borderTopWidth: index ? StyleSheet.hairlineWidth : 0 }}>
            <Ionicons name={row.icon} size={18} color={row.key === 'utxos' ? t.colors.primary[500] : t.colors.text.secondary} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: t.typography.fontSize.sm, fontWeight: '600', color: t.colors.text.primary }}>
                {translate(row.label)}
              </Text>
              <Text style={{ fontSize: t.typography.fontSize.xs, color: t.colors.text.secondary, marginTop: 1 }} numberOfLines={1}>
                {translate(row.detail)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={t.colors.text.tertiary} />
          </TouchableOpacity>
        ))}
      </View>
      {sheets}
    </>
  );
}
