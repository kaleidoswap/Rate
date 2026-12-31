// components/RgbAccountSettings.tsx
//
// Settings › RGB. The overview answers what is held, whether it is backed up and
// on which network; every row opens one page. RGB runs in one place at a time: on
// this phone (rgb-lib, on-chain) or on your own RGB Lightning Node over Nostr
// Wallet Connect, which is connected and managed on its own screen.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';
import { useAppLanguage } from '../localization/useAppLanguage';
import { rgbAccountAdapter } from '../services/protocols';
import { RGB_L1_ENABLED, RGB_L1_NETWORK_LABEL } from '../services/protocols/rgbL1';
import { rgbNetworkLabel } from '../services/protocols/rgbAccount';
import { listRgbUtxos, summarizeUtxos } from '../utils/rgb-receive';
import { rgbWalletSupport } from '../utils/rgb-wallet';
import { Badge } from './Badge';
import { Button } from './Button';
import { Callout } from './Callout';
import { RgbIcon } from './ProtocolIcons';
import { RgbNodeIcon } from './RgbNodeIcon';
import { RgbOnDeviceSettings, type RgbDeviceSections } from './RgbOnDeviceSettings';
import { RgbSettingsGroup, RgbSettingsRow } from './rgb/RgbSettingsList';
import { RgbSlotsPage } from './rgb/RgbSlotsPage';
import { RgbWalletAssets } from './rgb/RgbWalletAssets';
import { RgbWalletTools } from './rgb/RgbWalletTools';
import { RgbValidationDetails } from './rgb/RgbValidationDetails';

export interface RgbNodeSummary {
  /** An RGB Lightning Node is connected (a plain Lightning wallet doesn't count). */
  connected: boolean;
  alias?: string;
  network?: string;
  relays?: string[];
  connectionId?: string;
  transport?: 'nwc' | 'http';
}

/** Status words shared by the Accounts row, this hub and the node screen. */
export const RGB_STATUS = { connected: 'Connected', notConnected: 'Not connected' } as const;

export type RgbSettingsPage = 'assets' | 'slots' | 'backup' | 'network' | 'place' | 'advanced';

export const RGB_PAGE_TITLES: Record<RgbSettingsPage, string> = {
  assets: 'Assets', slots: 'Receive slots', backup: 'Backup', network: 'Network', place: 'Where RGB runs', advanced: 'Advanced',
};

/** What the wallet holds, read when the overview opens. */
function HoldingRows({ onPage }: { onPage: (page: RgbSettingsPage) => void }) {
  const { t } = useAppLanguage();
  const [assets, setAssets] = useState<number>();
  const [free, setFree] = useState<number>();
  const adapter: any = rgbAccountAdapter();
  const support = rgbWalletSupport(adapter);
  useEffect(() => {
    let current = true;
    void (async () => {
      // A count that can't be read is left out; the page itself explains why.
      const list = await adapter?.listAssets?.().catch(() => undefined);
      if (current && list) setAssets(list.filter((a: any) => a.layer === 'RGB_L1' || a.layer === 'RGB_LN').length);
      const utxos = support.listUtxos ? await listRgbUtxos(adapter).catch(() => undefined) : undefined;
      if (current && utxos) setFree(summarizeUtxos(utxos).free.length);
    })();
    return () => { current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <RgbSettingsRow icon="layers-outline" label={t('Assets')} value={assets == null ? undefined : String(assets)} onPress={() => onPage('assets')} />
      {(support.listUtxos || support.createUtxos) && <RgbSettingsRow icon="file-tray-outline" label={t('Receive slots')} warning={free === 0}
        value={free == null ? undefined : t('{count} free').replace('{count}', String(free))} onPress={() => onPage('slots')} />}
    </>
  );
}

export function RgbAccountSettings({ walletId, node, page, onPage, onOpenNode, onChanged, allowNewPhoneSetup = true }: {
  walletId: number;
  node: RgbNodeSummary;
  /** The open page, or null for the overview. The screen owns it for its title and Back. */
  page: RgbSettingsPage | null;
  onPage: (page: RgbSettingsPage | null) => void;
  allowNewPhoneSetup?: boolean;
  /** Opens the RGB Lightning Node screen (how to connect, connect, manage). */
  onOpenNode: () => void;
  onChanged?: () => void;
}) {
  const { t } = useAppLanguage();
  const theme = useAppTheme();
  const muted = { color: theme.colors.text.secondary, fontSize: theme.typography.fontSize.xs };

  const renderAccount = (phone: RgbDeviceSections) => {
    const { connected, enabledNetwork, network, backupSummary } = phone;
    const showPhone = RGB_L1_ENABLED && (allowNewPhoneSetup || !!connected || !!enabledNetwork);
    const inUse = node.connected ? 'node' : connected ? 'phone' : null;
    const onNode = node.connected || !showPhone;
    const phoneNetwork = enabledNetwork ?? network ?? null;
    const walletScope = onNode
      ? `node/${walletId}/${node.connectionId}/${node.network}/${node.connected}`
      : `phone/${walletId}/${enabledNetwork}`;
    const nodeNetwork = rgbNetworkLabel(node.network) ?? t('Network unavailable');
    const networkLabel = onNode ? nodeNetwork : phoneNetwork ? RGB_L1_NETWORK_LABEL[phoneNetwork] : t('Network unavailable');
    const testNetwork = onNode ? !!rgbNetworkLabel(node.network) && nodeNetwork !== RGB_L1_NETWORK_LABEL.mainnet : !!phoneNetwork && phoneNetwork !== 'mainnet';
    const connectNode = <RgbSettingsRow iconNode={<RgbNodeIcon size={20} />} label={t(node.connected ? 'Manage RGB node' : 'Connect an RGB node')}
      detail={node.transport === 'http' ? 'HTTP RPC' : 'Nostr Wallet Connect'} onPress={onOpenNode} />;
    const phoneSetup = <>
      {phone.unavailable && <Callout tone="info" message={phone.unavailable} />}
      {phone.setup && <RgbSettingsGroup>{phone.setup}</RgbSettingsGroup>}
      {phone.restore && <RgbSettingsGroup title={t('Restore')}>{phone.restore}</RgbSettingsGroup>}
    </>;

    const overview = () => (
      <>
        <View testID="rgb-account-summary">
          <RgbSettingsGroup>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2.5], padding: theme.spacing[3.5] }}>
              {onNode ? <RgbNodeIcon size={24} /> : <RgbIcon size={24} />}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: theme.colors.text.primary, fontSize: theme.typography.fontSize.base, fontWeight: '700' }}>
                  {t(onNode ? (node.connected ? 'On your RGB node' : 'RGB node') : 'RGB on this phone')}
                </Text>
                <Text style={muted}>{onNode ? node.alias ?? t('Adds Lightning, channels and swaps') : t('Assets arrive and leave on-chain')}</Text>
              </View>
              {phone.loading && !node.connected ? <ActivityIndicator size="small" color={theme.colors.primary[500]} /> : (
                <View accessibilityLabel={`${t('RGB status')}: ${t(inUse ? RGB_STATUS.connected : RGB_STATUS.notConnected)}`}>
                  <Badge label={t(inUse ? RGB_STATUS.connected : RGB_STATUS.notConnected)} tone={inUse ? 'success' : 'neutral'}
                    icon={inUse ? 'checkmark-circle' : undefined} size="sm" />
                </View>
              )}
            </View>
          </RgbSettingsGroup>
        </View>
        {inUse === 'phone' && backupSummary?.failed && (
          <Callout tone="warning" title={t('Your latest changes are not backed up')}
            message={[backupSummary.lastBackup && t('Last cloud backup · {date}').replace('{date}', backupSummary.lastBackup),
              t('Your recovery phrase alone cannot restore RGB assets.')].filter(Boolean).join('\n')}>
            <Button title={t('Back up now')} size="sm" onPress={() => phone.backUpNow?.()} />
          </Callout>
        )}
        {!inUse && (onNode ? <RgbSettingsGroup>{connectNode}</RgbSettingsGroup> : phoneSetup)}
        {(inUse || onNode) && (
          <RgbSettingsGroup title={t('Your assets')}>
            {inUse && <HoldingRows key={walletScope} onPage={onPage} />}
            <RgbSettingsRow icon="cloud-done-outline" label={t('Backup')} warning={!onNode && backupSummary?.warning}
              value={onNode ? t('On the node') : backupSummary?.value} onPress={() => onPage('backup')} />
          </RgbSettingsGroup>
        )}
        {!phone.loading && <RgbSettingsGroup title={t('Setup')}>
          {inUse && <RgbSettingsRow icon="globe-outline" label={t('Network')} accessibilityLabel={`${t('Network')}: ${networkLabel}`}
            value={testNetwork ? <Badge label={`${t('Test')} · ${networkLabel}`} tone="warning" /> : networkLabel}
            onPress={inUse === 'phone' ? () => onPage('network') : undefined} />}
          {showPhone && <RgbSettingsRow icon="phone-portrait-outline" label={t('Where RGB runs')} value={t(onNode ? 'Your node' : 'This phone')} onPress={() => onPage('place')} />}
          <RgbSettingsRow icon="options-outline" label={t('Advanced')} onPress={() => onPage('advanced')} />
        </RgbSettingsGroup>}
        {!onNode && phone.shareLogs && <RgbSettingsGroup>
          <RgbSettingsRow icon="help-circle-outline" label={t('Share logs with support')} detail={t('No keys or recovery phrase')}
            actionIcon="share-outline" onPress={phone.shareLogs} />
        </RgbSettingsGroup>}
      </>
    );

    const pages: Record<RgbSettingsPage, () => React.ReactNode> = {
      assets: () => inUse ? <RgbWalletAssets key={walletScope} protocol={inUse === 'phone' ? 'RGB_L1' : 'RGB_LN'} walletId={walletId}
        network={inUse === 'phone' ? enabledNetwork ?? undefined : node.network} /> : phoneSetup,
      slots: () => inUse ? <RgbSlotsPage key={walletScope} /> : phoneSetup,
      backup: () => onNode ? <Callout tone="info" title={t('Node backup')} message={t(node.connected
        ? 'Back up RGB assets and Lightning channels on the machine running your node. Ask its operator for the latest backup.'
        : 'When you use an RGB node, its operator manages backups of its assets and Lightning channels.')} />
        : phone.backup ? <>
          <RgbSettingsGroup>{phone.backup}</RgbSettingsGroup>
          <Text style={[muted, { paddingHorizontal: theme.spacing[1] }]}>{t('Your recovery phrase alone cannot restore RGB assets.')}</Text>
        </> : phoneSetup,
      network: () => phone.networks ? <>
        <RgbSettingsGroup>{phone.networks}</RgbSettingsGroup>
        <Text style={[muted, { paddingHorizontal: theme.spacing[1] }]}>{t('Separate balances and backups for each network')}</Text>
      </> : phoneSetup,
      place: () => <>
        {showPhone && <RgbSettingsGroup>
          <RgbSettingsRow icon="phone-portrait-outline" label={t('This phone')} detail={t('On-chain only. Nothing else to run.')}
            value={inUse === 'phone' ? <Badge label={t('In use')} tone="success" /> : undefined}
            action={inUse ? undefined : t('Set up')} onPress={inUse ? undefined : () => onPage(null)} />
        </RgbSettingsGroup>}
        <RgbSettingsGroup>
          <RgbSettingsRow iconNode={<RgbNodeIcon size={18} />} label={t('Your RGB node')}
            detail={t('Adds Lightning, channels and swaps. You run and back up the node.')}
            value={node.connected ? <Badge label={t('In use')} tone="success" /> : undefined} />
          {connectNode}
        </RgbSettingsGroup>
        <Text style={[muted, { paddingHorizontal: theme.spacing[1] }]}>{t(node.connected
          ? 'To use this phone instead, remove the node connection first. Assets do not move between the two.'
          : 'Assets do not move between the two. What you hold on this phone stays here.')}</Text>
      </>,
      advanced: () => <>
        {!onNode && phone.servers && <RgbSettingsGroup title={t('Servers')}>{phone.servers}</RgbSettingsGroup>}
        <RgbSettingsGroup title={t('Maintenance')}>
          {inUse && <RgbWalletTools />}
          <RgbValidationDetails key={walletScope} onDevice={!onNode} phoneNetwork={phoneNetwork} node={node} />
        </RgbSettingsGroup>
        {!onNode && phone.turnOff && <RgbSettingsGroup>{phone.turnOff}</RgbSettingsGroup>}
      </>,
    };

    return (
      <View style={{ gap: theme.spacing[3], marginBottom: theme.spacing[4] }}>
        {phone.notice}
        {!page ? overview() : phone.loading ? <ActivityIndicator color={theme.colors.primary[500]} /> : pages[page]()}
      </View>
    );
  };

  if (!RGB_L1_ENABLED) return renderAccount({});
  return (
    <RgbOnDeviceSettings key={walletId} walletId={walletId} nodeActive={node.connected} onChanged={onChanged}>
      {renderAccount}
    </RgbOnDeviceSettings>
  );
}
