import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useAppTheme } from '../../theme/ThemeProvider';
import { useAppLanguage } from '../../localization/useAppLanguage';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { refreshRgbAssets } from '../../store/slices/assetsSlice';
import { rgbAccountAdapter } from '../../services/protocols';
import { Button } from '../Button';
import { Callout } from '../Callout';
import { RgbCreateSlotsSheet } from './RgbCreateSlotsSheet';
import { RgbSettingsGroup, RgbSettingsRow } from './RgbSettingsList';
import { RgbUtxoSheet, type RgbAssetLabel } from './RgbUtxoSheet';
import { useRgbSlots } from './useRgbSlots';

const NO_ASSETS: RgbAssetLabel[] = [];

/** Settings › RGB › Receive slots: how many are free, what holds the others, and adding more. */
export function RgbSlotsPage() {
  const theme = useAppTheme();
  const { t } = useAppLanguage();
  const dispatch = useAppDispatch();
  const assets = (useAppSelector(s => s.assets?.rgbAssets) ?? NO_ASSETS) as RgbAssetLabel[];
  const adapter: any = rgbAccountAdapter();
  const [open, setOpen] = useState<'create' | 'utxos' | null>(null);
  const refreshAssets = () => { void dispatch(refreshRgbAssets()); };
  const { support, state, summary, load, unpaidInvoices, cancellingUnpaid, cancelUnpaidInvoices } = useRgbSlots(adapter, refreshAssets);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const free = summary?.free.length ?? 0;
  const held = summary?.colored.filter(u => !u.assets.length && u.pending > 0).length ?? 0;
  const holding = (summary?.colored.length ?? 0) - held;
  // Only a private (blinded) invoice reserves a slot; a standard one is left alone.
  const holdingInvoices = unpaidInvoices.filter(tr => /blind/i.test(tr.kind));

  return (
    <View style={{ gap: theme.spacing[3] }}>
      {!support.listUtxos && <Callout tone="info" message={t('Your RGB node doesn’t share its slots over this connection. Manage them on the node.')} />}
      {state.loading && !summary && <ActivityIndicator color={theme.colors.primary[500]} accessibilityLabel={t('Reading receive slots…')} />}
      {!!state.error && <Callout tone="warning" message={t('Couldn’t read the receive slots.')}>
        <Button title={t('Try again')} variant="secondary" size="sm" onPress={() => void load()} />
      </Callout>}
      {summary && <>
        <RgbSettingsGroup>
          <View style={{ padding: theme.spacing[4], gap: theme.spacing[1] }}>
            <Text style={{ color: free ? theme.colors.text.primary : theme.colors.warning[500], fontSize: theme.typography.fontSize['2xl'], fontWeight: '700' }}>
              {t('{count} free').replace('{count}', String(free))}
            </Text>
            <Text style={{ color: theme.colors.text.secondary, fontSize: theme.typography.fontSize.sm }}>
              {t('A private invoice uses one free slot. Standard invoices do not need any.')}
            </Text>
          </View>
        </RgbSettingsGroup>
        <RgbSettingsGroup>
          {held > 0 && (holdingInvoices.length > 0 && support.cancelTransfer
            ? <RgbSettingsRow icon="time-outline" label={t('Held by unpaid invoices')} value={String(held)} action={t('Free up')}
                busy={cancellingUnpaid} disabled={cancellingUnpaid} onPress={() => cancelUnpaidInvoices(holdingInvoices)} />
            : <RgbSettingsRow icon="time-outline" label={t('Held by open invoices')} value={String(held)} />)}
          <RgbSettingsRow icon="lock-closed-outline" label={t('Holding assets')} detail={t('Protected from bitcoin payments')} value={String(holding)} />
          <RgbSettingsRow icon="logo-bitcoin" label={t('Bitcoin for fees')} value={`${summary.bitcoinSats.toLocaleString('en-US')} sats`} />
          <RgbSettingsRow icon="list-outline" label={t('Show every UTXO')} onPress={() => setOpen('utxos')} />
        </RgbSettingsGroup>
      </>}
      {support.createUtxos && <Button title={t('Add slots')} fullWidth onPress={() => setOpen('create')} />}
      <RgbCreateSlotsSheet visible={open === 'create'} onClose={() => setOpen(null)} adapter={adapter} bitcoinSats={summary?.bitcoinSats}
        onCreated={() => { refreshAssets(); void load(); }} />
      <RgbUtxoSheet visible={open === 'utxos'} onClose={() => { setOpen(null); void load(); }} assets={assets} onCreated={refreshAssets} />
    </View>
  );
}
