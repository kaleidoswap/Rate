// components/RgbOnDeviceSettings.tsx
//
// Settings › RGB › RGB on this phone (rgb-lib, on-chain, mainnet or Mutinynet).
// Before it starts: pick the network (servers under Advanced), then Connect, or
// restore this wallet's RGB data from the cloud backup or an exported file.
// Connect looks for a cloud backup first and asks before restoring it.
// Each network is a separate RGB wallet; once connected it can switch networks (an older app build keeps the first network). Once connected: status, back up now, export a file, the
// servers, and turning it off. While an RGB node is connected it is the RGB
// account and this wallet steps aside.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { theme } from '../theme';
import { useAppLanguage } from '../localization/useAppLanguage';
import DatabaseService from '../services/DatabaseService';
import { rgbWalletErrorMessage } from '../utils/rgb-wallet';
import { protocolManager, reconcileRgbOnDevice, switchRgbOnDeviceNetwork } from '../services/protocols';
import {
  RGB_L1_ENABLED, loadRgbL1Network, saveRgbL1Network, rgbBackupPassword, isRgbLibNativeAvailable, loadRgbL1Host, saveRgbL1Endpoints,
  lockedRgbL1Network, pinnedRgbL1Network, markRgbL1Ready, rgbL1Host, RGB_L1_DEFAULT_NETWORK, RGB_L1_NETWORKS, RGB_L1_NETWORK_LABEL,
  readyRgbL1Networks, rgbL1Restorer, isRgbL1NetworkSwitchSupported, RGB_L1_UPDATE_TO_SWITCH,
  type RgbL1Network,
} from '../services/protocols/rgbL1';
import { SegmentedTabs } from './SegmentedTabs';
import { Button } from './Button';
import { Callout } from './Callout';
import { toFilesystemPath } from '../services/protocols/bark';
import ToastService from '../services/ToastService';
import {
  findRgbCloudBackup, listLocalRgbBackups, onRgbBackupStatus, restoreRgbFromCloud, restoreRgbFromFile, rgbBackupStatus, runRgbBackup,
  type LocalRgbBackupCopy, type RgbBackupStatus,
} from '../services/protocols/rgbBackup';
import { lastRgbConnectionError, onRgbConnectionError, rgbDiagnosticReport, type RgbConnectionError } from '../services/protocols/rgbDiagnostics';

/** The rgb-lib account behind the RGB_L1 adapter, when connected. */
function rgbL1Account(): any {
  const adapter = protocolManager.getAdapterIfAvailable('RGB_L1') as any;
  return adapter?.isConnected?.() ? adapter.account : null;
}

async function activeMnemonic(walletId: number): Promise<string> {
  const wallet = await DatabaseService.getInstance().getActiveWallet();
  if (!wallet?.encrypted_mnemonic || wallet.id !== walletId) throw new Error('Unlock your active wallet first.');
  return wallet.encrypted_mnemonic;
}

const messageOf = (e: any, fallback: string) => (e?.message ? String(e.message) : fallback);

/** A start that didn't happen, in words (the engine's "skipped: …" reasons included). */
export function rgbStartError(error?: string): string {
  if (!error) return 'RGB on this phone didn’t start. Try again.';
  if (/RGB Lightning Node is the RGB account/.test(error)) {
    return 'Your RGB Lightning Node is the RGB account while it’s connected. Remove it to use RGB on this phone.';
  }
  return error.replace(/^skipped:\s*/, '');
}

type Phase = 'checking' | 'connecting' | 'restoring' | 'stopping' | 'saving';
type Restore = { kind: 'cloud' } | { kind: 'file'; uri: string };

export interface RgbDeviceSections {
  connected?: boolean;
  enabledNetwork?: RgbL1Network | null;
  network?: RgbL1Network;
  backupStatus?: string;
  backup?: React.ReactNode;
  connection?: React.ReactNode;
  notice?: React.ReactNode;
}

export function RgbOnDeviceSettings({ walletId, nodeActive = false, backupOnly = false, onOpenNode, onChanged, children }: {
  walletId: number;
  /** An RGB Lightning Node is connected: it is the RGB account, this wallet steps aside. */
  nodeActive?: boolean;
  backupOnly?: boolean;
  /** Lay out the same backup and connection controls separately in the RGB account. */
  children?: (sections: RgbDeviceSections) => React.ReactElement;
  onOpenNode?: () => void;
  onChanged?: () => void;
}) {
  const { t } = useAppLanguage();
  const [loaded, setLoaded] = useState(false);
  /** The network RGB on this phone is turned on for, or null when it's off. */
  const [enabled, setEnabled] = useState<RgbL1Network | null>(null);
  /** Set on an app build that can't switch networks, once this seed's RGB data is on the phone. */
  const [locked, setLocked] = useState<RgbL1Network | null>(null);
  /** Networks whose RGB data is already on this phone. */
  const [ready, setReady] = useState<RgbL1Network[]>([]);
  const [network, setNetwork] = useState<RgbL1Network>(RGB_L1_DEFAULT_NETWORK);
  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [backupNeeded, setBackupNeeded] = useState<boolean | null>(null);
  const [cloud, setCloud] = useState<RgbBackupStatus>(rgbBackupStatus());
  const [showServers, setShowServers] = useState(false);
  const [showNetworks, setShowNetworks] = useState(false);
  const [indexer, setIndexer] = useState('');
  const [proxy, setProxy] = useState('');
  const [serversEdited, setServersEdited] = useState(false);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [manifest, setManifest] = useState<{ network: RgbL1Network; at: number | null; unavailable?: boolean }>();
  const [localCopies, setLocalCopies] = useState<LocalRgbBackupCopy[]>([]);
  const [showLocalCopies, setShowLocalCopies] = useState(false);
  useEffect(() => onRgbBackupStatus(setCloud), []);
  useEffect(() => {
    if (!connected || !enabled || nodeActive) { setLocalCopies([]); return; }
    let current = true;
    void activeMnemonic(walletId)
      .then((mnemonic) => listLocalRgbBackups(mnemonic, enabled))
      .then((copies) => { if (current) setLocalCopies(copies); })
      .catch(() => { if (current) setLocalCopies([]); });
    return () => { current = false; };
  }, [walletId, enabled, connected, nodeActive, cloud.state, cloud.lastBackupAt]);
  // A reopened account has no in-memory upload timestamp. Read only the manifest
  // for the connected wallet; picking another setup tab must not change this read.
  useEffect(() => {
    if (!connected || !enabled || nodeActive || cloud.state !== 'idle') return;
    let current = true;
    void activeMnemonic(walletId).then(mnemonic => findRgbCloudBackup(mnemonic, enabled)).then(
      result => { if (current) setManifest({ network: enabled, at: result?.createdAt ?? null }); },
      () => { if (current) setManifest({ network: enabled, at: null, unavailable: true }); },
    );
    return () => { current = false; };
  }, [walletId, enabled, connected, nodeActive, cloud.state]);
  // Automatic uploads can finish while the open account still shows pending changes.
  useEffect(() => {
    if (!connected || nodeActive || cloud.state !== 'done') return;
    let current = true;
    const account = rgbL1Account();
    if (account) {
      void account.backupRequired().then((needed: boolean) => {
        if (current) setBackupNeeded(needed);
      }).catch(() => { if (current) setBackupNeeded(null); });
    }
    return () => { current = false; };
  }, [cloud, connected, nodeActive]);
  /** Why the last connection (at startup or from here) failed, with its ERR_RGB_* code. */
  const [lastFailure, setLastFailure] = useState<RgbConnectionError | null>(lastRgbConnectionError());
  useEffect(() => onRgbConnectionError(setLastFailure), []);

  const refresh = useCallback(async () => {
    const account = nodeActive ? null : rgbL1Account();
    try {
      const mnemonic = await activeMnemonic(walletId);
      const [on, fixed, pinned, started] = await Promise.all([
        loadRgbL1Network(mnemonic), lockedRgbL1Network(mnemonic), pinnedRgbL1Network(mnemonic), readyRgbL1Networks(mnemonic),
      ]);
      setEnabled(on);
      setLocked(fixed);
      setReady(started);
      setConnected(!!account);
      setBackupNeeded(account ? await account.backupRequired().catch(() => null) : null);
      // A fixed network wins; otherwise show the last choice, else keep what's picked.
      const shown = fixed ?? on ?? pinned;
      if (shown) setNetwork(shown);
    } catch (e: any) {
      setConnected(false);
      setEnabled(null);
      setBackupNeeded(null);
      setError(messageOf(e, 'Could not read the RGB settings.'));
    }
    setLoaded(true);
  }, [walletId, nodeActive]);

  useEffect(() => { void refresh(); }, [refresh]);

  // The servers shown are this wallet's own for the network, else its defaults.
  useEffect(() => {
    let live = true;
    setServersEdited(false);
    setEndpointError(null);
    if (backupOnly || nodeActive) return;
    const defaults = rgbL1Host(network);
    setIndexer(defaults.indexerUrl);
    setProxy(defaults.transportEndpoint);
    activeMnemonic(walletId)
      .then((mnemonic) => loadRgbL1Host(mnemonic, network))
      .then((host) => { if (live) { setIndexer(host.indexerUrl); setProxy(host.transportEndpoint); } })
      .catch(() => undefined); // the defaults stay shown; refresh() reports a locked wallet
    return () => { live = false; };
  }, [walletId, network, backupOnly, nodeActive]);

  const label = RGB_L1_NETWORK_LABEL[network];
  const busy = phase !== null;
  const [slowConnection, setSlowConnection] = useState(false);
  useEffect(() => {
    setSlowConnection(false);
    if (phase !== 'connecting') return;
    const timer = setTimeout(() => setSlowConnection(true), 15_000);
    return () => clearTimeout(timer);
  }, [phase]);

  /** Starts RGB on this phone on the chosen network, optionally from a backup first. */
  const run = async (restore: Restore | null) => {
    setPhase(restore ? 'restoring' : 'connecting');
    setError(null);
    const wasOn = enabled;
    let mnemonic: string | null = null;
    try {
      mnemonic = await activeMnemonic(walletId);
      if (serversEdited) await saveRgbL1Endpoints(mnemonic, network, { indexerUrl: indexer, transportEndpoint: proxy });
      // Save the choice first: it refuses a network other than the one this wallet's data is on.
      await saveRgbL1Network(mnemonic, network);
      if (restore?.kind === 'cloud') {
        const result = await restoreRgbFromCloud({ mnemonic, network, restore: rgbL1Restorer(mnemonic, network) });
        if (result === 'no-backup') throw new Error(`There’s no RGB backup of this wallet on ${label}.`);
        await markRgbL1Ready(mnemonic, network);
      } else if (restore?.kind === 'file') {
        await restoreRgbFromFile({ mnemonic, path: toFilesystemPath(restore.uri), restore: rgbL1Restorer(mnemonic, network) });
        await markRgbL1Ready(mnemonic, network);
      }
      // The restore question was asked here: no automatic cloud restore on this start.
      const result = await reconcileRgbOnDevice({ skipCloudRestore: true });
      if (!result?.success) throw new Error(rgbStartError(result?.error));
      ToastService.getInstance().success(restore ? 'RGB data restored.' : `RGB on this phone is connected on ${label}.`);
    } catch (e: any) {
      // It didn't start: leave it off as it was. A network that never started stays changeable.
      if (!wasOn && mnemonic) await saveRgbL1Network(mnemonic, null).catch(() => undefined);
      setError(messageOf(e, 'Could not start RGB on this phone.'));
    } finally {
      await refresh();
      setPhase(null);
      onChanged?.();
    }
  };

  /** Asks before starting empty over a cloud backup; `cloud` restores or says there is none. */
  const lookForBackup = async (mode: 'connect' | 'cloud') => {
    setPhase('checking');
    setError(null);
    let manifest: Awaited<ReturnType<typeof findRgbCloudBackup>> = null;
    try {
      manifest = await findRgbCloudBackup(await activeMnemonic(walletId), network);
    } catch (e: any) {
      setPhase(null);
      setError(`Couldn’t check for a cloud backup (${messageOf(e, 'no answer')}). Check your connection and try again.`);
      return;
    }
    setPhase(null);
    if (!manifest) {
      if (mode === 'cloud') setError(`There’s no RGB backup of this wallet on ${label}. Try the other network, or restore from a file.`);
      else await run(null);
      return;
    }
    // One confirmation: what the backup is, what Restore does, and what Start
    // empty means. Two alerts for the same action would be a staircase.
    const when = new Date(manifest.createdAt).toLocaleString();
    Alert.alert(
      'Cloud backup found',
      `This wallet has an RGB backup on ${label} from ${when}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        ...(mode === 'connect'
          ? [{ text: 'Start empty', style: 'destructive' as const, onPress: () => run(null) }]
          : []),
        { text: 'Restore', onPress: () => run({ kind: 'cloud' }) },
      ],
    );
  };

  /** The first connect goes straight to the backup check: the screen above
   * already says what RGB on this phone is (real funds, cloud backup). */
  const connect = () => {
    if (busy) return;
    if (locked || ready.includes(network)) { void run(null); return; }
    void lookForBackup('connect');
  };

  /** Switch to the selected network's own RGB wallet; this one's data stays on the phone. */
  const canSwitch = isRgbL1NetworkSwitchSupported();
  const switchNetwork = (otherNetwork: RgbL1Network) => {
    if (busy || !canSwitch) return;
    const to = RGB_L1_NETWORK_LABEL[otherNetwork];
    Alert.alert(
      `Switch to ${to}?`,
      `Each network has its own RGB wallet on this phone, with separate balances and backups. Your ${label} RGB assets stay here and come back when you switch back. `
      + (otherNetwork === 'mainnet' ? 'Mainnet uses real funds.' : `${to} is a test network.`),
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Switch', onPress: async () => {
        setPhase('connecting');
        setError(null);
        try {
          const result = await switchRgbOnDeviceNetwork(otherNetwork);
          if (!result?.success) throw new Error(rgbStartError(result?.error));
          ToastService.getInstance().success(`RGB on this phone is connected on ${to}.`);
        } catch (e: any) {
          setError(messageOf(e, 'Could not switch networks.'));
        } finally {
          await refresh();
          setPhase(null);
          onChanged?.();
        }
      } }],
    );
  };

  const restoreCloud = () => { if (!busy) void lookForBackup('cloud'); };

  /** Bring RGB data back from an exported file. */
  const restoreFile = async () => {
    if (busy) return;
    setError(null);
    // Loaded on use: an OTA update can run on a build without the file picker.
    let picker: any = null;
    try { picker = require('expo-document-picker'); } catch { /* older build */ }
    if (!picker?.getDocumentAsync) { setError('Restoring from a file needs a newer app build.'); return; }
    let picked: any;
    try {
      picked = await picker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: '*/*' });
    } catch (e: any) {
      setError(`Couldn’t open the file (${messageOf(e, 'file picker failed')}).`);
      return;
    }
    const uri = picked && !picked.canceled ? picked.assets?.[0]?.uri : null;
    if (!uri) return;
    Alert.alert('Restore RGB data?', `RGB on this phone starts from this file, on ${label}. It must be a backup of this wallet.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Restore', onPress: () => run({ kind: 'file', uri }) },
    ]);
  };

  const turnOff = () => {
    if (busy) return;
    Alert.alert('Turn off RGB on this phone?', 'Your RGB data stays on the phone and comes back when you connect again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Turn off', style: 'destructive', onPress: async () => {
        setPhase('stopping');
        setError(null);
        try {
          await saveRgbL1Network(await activeMnemonic(walletId), null);
          await reconcileRgbOnDevice(); // releases the wallet and its backups
        } catch (e: any) {
          setError(messageOf(e, 'Could not turn off RGB on this phone.'));
        } finally {
          await refresh();
          setPhase(null);
          onChanged?.();
        }
      } },
    ]);
  };

  /** Save this wallet's indexer/proxy (null = network defaults) and reconnect with them. */
  const saveEndpoints = async (endpoints: { indexerUrl: string; transportEndpoint: string } | null) => {
    setPhase('saving');
    setEndpointError(null);
    try {
      const mnemonic = await activeMnemonic(walletId);
      await saveRgbL1Endpoints(mnemonic, network, endpoints);
      setServersEdited(false);
      if (protocolManager.getAdapterIfAvailable('RGB_L1')?.isConnected()) await protocolManager.disconnect('RGB_L1');
      const result = await reconcileRgbOnDevice();
      if (!result?.success) throw new Error(rgbStartError(result?.error));
    } catch (e: any) {
      setEndpointError(messageOf(e, 'Could not save the servers.'));
    } finally {
      await refresh();
      setPhase(null);
      onChanged?.();
    }
  };

  const backupNow = async () => {
    await runRgbBackup(true);
    await refresh();
  };

  const exportFile = async () => {
    const account = rgbL1Account();
    if (!account || exporting) return;
    setExporting(true);
    try {
      const mnemonic = await activeMnemonic(walletId);
      const file = new File(Paths.cache, `kaleidoswap-rgb-${new Date().toISOString().slice(0, 10)}.rgbbackup`);
      if (file.exists) file.delete();
      await account.backup(toFilesystemPath(file.uri), rgbBackupPassword(mnemonic));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { dialogTitle: 'Save your RGB backup', mimeType: 'application/octet-stream' });
      }
      ToastService.getInstance().success('RGB backup file created. Keep it with your recovery phrase.');
    } catch (e: any) {
      ToastService.getInstance().error(messageOf(e, 'Could not create the RGB backup.'));
    } finally {
      setExporting(false);
    }
  };

  /** Shares the RGB diagnostics: each connection step and error (no keys or seed). */
  const shareDiagnostics = () => {
    const report = rgbDiagnosticReport({ platform: Platform.OS, os: Platform.Version, selectedNetwork: network, enabled, connected, ready });
    void Share.share({ title: 'RGB diagnostics', message: report }).catch(() => ToastService.getInstance().error('Could not share the RGB diagnostics.'));
  };

  const accent = theme.colors.primary[500];
  const errorText = !!error && <Callout tone="error" message={error} style={styles.callout} />;
  const renderSections = (sections: RgbDeviceSections) => children ? children({
    connected, enabledNetwork: enabled, network: loaded ? network : undefined, ...sections,
  }) : (
    <View>
      {sections.notice}
      {sections.connection}
      {sections.backup && <>
        <Text accessibilityRole="header" style={styles.sectionLabel}>{t('Backup')}</Text>
        {sections.backup}
      </>}
    </View>
  );
  const rowIcon = (name: keyof typeof Ionicons.glyphMap, tint: string = theme.colors.text.secondary) => (
    <View style={[styles.icon, { backgroundColor: tint + '1A' }]}><Ionicons name={name} size={16} color={tint} /></View>
  );
  const chevron = <Ionicons name="chevron-forward" size={16} color={theme.colors.text.tertiary} />;

  if (!RGB_L1_ENABLED || !isRgbLibNativeAvailable()) {
    return renderSections({ backup: <View style={styles.section}><Text style={styles.description}>{t('RGB on this phone needs a newer app build.')}</Text></View> });
  }
  if (!loaded) {
    return renderSections({ backup: <View style={styles.section}><ActivityIndicator color={accent} /></View> });
  }

  if (nodeActive) {
    return renderSections({ connection: (
      <View style={styles.section}>
        <Callout tone="info" message={`Your RGB Lightning Node is the RGB account while it’s connected. ${enabled
          ? `RGB on this phone (${RGB_L1_NETWORK_LABEL[enabled]}) comes back when you remove the node.`
          : 'To use RGB on this phone instead, remove the node connection first.'}`} />
        {onOpenNode && <Button title={t('Manage RGB node')} variant="secondary" size="sm" onPress={onOpenNode} fullWidth />}
      </View>
    ) });
  }

  const servers = (
    <View style={styles.fields}>
      <Text style={styles.fieldLabel}>{t('Indexer (Esplora)')}</Text>
      <TextInput accessibilityLabel="RGB indexer URL" style={styles.input} value={indexer} editable={!busy}
        onChangeText={(v) => { setIndexer(v); setServersEdited(true); }}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholderTextColor={theme.colors.text.tertiary} />
      <Text style={styles.description}>{t('Supplies Bitcoin transactions and confirmations for RGB anchors.')}</Text>
      <Text style={styles.fieldLabel}>{t('RGB proxy')}</Text>
      <TextInput accessibilityLabel="RGB proxy endpoint" style={styles.input} value={proxy} editable={!busy}
        onChangeText={(v) => { setProxy(v); setServersEdited(true); }}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholderTextColor={theme.colors.text.tertiary} />
      <Text style={styles.description}>{t('Your RGB invoices include this endpoint so senders can deliver consignments.')}</Text>
      {!!endpointError && <Callout tone="error" message={endpointError} />}
      {connected ? (
        <View style={styles.inlineActions}>
          <TouchableOpacity accessibilityRole="button" style={styles.textButton} disabled={busy} onPress={() => { const d = rgbL1Host(network); setIndexer(d.indexerUrl); setProxy(d.transportEndpoint); void saveEndpoints(null); }}>
            <Text style={styles.secondaryAction}>{t('Use defaults')}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={styles.textButton} disabled={busy} onPress={() => void saveEndpoints({ indexerUrl: indexer, transportEndpoint: proxy })}>
            <Text style={styles.action}>{t('Save and reconnect')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.inlineActions}>
          <TouchableOpacity accessibilityRole="button" style={styles.textButton} disabled={busy} onPress={() => { const d = rgbL1Host(network); setIndexer(d.indexerUrl); setProxy(d.transportEndpoint); setServersEdited(true); }}>
            <Text style={styles.secondaryAction}>{t('Use defaults')}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  const serverSettings = (
    <>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: showServers }} onPress={() => setShowServers((v) => !v)}
        activeOpacity={0.7} style={styles.row}>
        {rowIcon('server-outline')}
        <View style={styles.text}>
          <Text style={styles.label}>{t('Indexer and RGB proxy')}</Text>
          <Text style={styles.description} numberOfLines={1}>{label}</Text>
        </View>
        <Ionicons name={showServers ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.text.tertiary} />
      </TouchableOpacity>
      {showServers && servers}
    </>
  );

  const diagnostics = (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('Share RGB diagnostics')} onPress={shareDiagnostics}
      activeOpacity={0.7} style={[styles.row, styles.divider]}>
      {rowIcon('document-text-outline')}
      <View style={styles.text}>
        <Text style={styles.label}>{t('Diagnostics')}</Text>
        <Text style={styles.description}>{t('Connection steps and errors, to share with support')}</Text>
      </View>
      <Ionicons name="share-outline" size={18} color={theme.colors.text.tertiary} />
    </TouchableOpacity>
  );

  if (connected) {
    const cloudWarn = cloud.state === 'failed' || cloud.state === 'conflict' || (backupNeeded && cloud.state !== 'backing-up');
    const cloudColor = cloudWarn ? theme.colors.warning[500] : accent;
    const checked = manifest?.network === enabled ? manifest : undefined;
    const cloudLine = cloud.state === 'backing-up' ? t('Backing up…')
      : cloud.state === 'conflict' ? t('Cloud has a newer backup from another device · choose which to keep')
      : cloud.state === 'failed' ? t('Last backup failed · {reason}').replace('{reason}', cloud.error ?? t('Retries after the next change'))
      : backupNeeded ? t('Changed since the last backup · backs up automatically')
      : cloud.lastBackupAt != null ? t(backupNeeded === false ? 'Up to date · {date}' : 'Last cloud backup · {date}').replace('{date}', new Date(cloud.lastBackupAt).toLocaleString())
      : !enabled ? t('Backup status unavailable')
      : !checked ? t('Checking cloud backup…')
      : checked.unavailable ? t('Backup status unavailable')
      : checked.at == null ? t('No cloud backup yet')
      : t('Last cloud backup · {date}').replace('{date}', new Date(checked.at).toLocaleString());
    const connection = (
      <View>
        <View style={styles.row}>
          {rowIcon('checkmark-circle', theme.colors.success[500])}
          <View style={styles.text}>
            <Text style={styles.label}>{t('Connected')} · {label}</Text>
            <Text style={styles.description} numberOfLines={1}>
              {t(canSwitch ? 'Separate balances and backups for each network' : RGB_L1_UPDATE_TO_SWITCH)}
            </Text>
          </View>
          {busy ? <ActivityIndicator color={accent} /> : canSwitch && (
            <TouchableOpacity accessibilityRole="button" style={styles.textButton} accessibilityLabel={t('Choose RGB network')} accessibilityState={{ expanded: showNetworks }} onPress={() => setShowNetworks(v => !v)}>
              <Text style={styles.action}>{t('Switch')}</Text>
            </TouchableOpacity>
          )}
        </View>
        {showNetworks && canSwitch && <View style={styles.section}>
          {RGB_L1_NETWORKS.map(n => <TouchableOpacity key={n} accessibilityRole="button"
            accessibilityLabel={`Use ${RGB_L1_NETWORK_LABEL[n]}`} accessibilityState={{ selected: n === network, disabled: busy || n === network }}
            disabled={busy || n === network} onPress={() => { setShowNetworks(false); switchNetwork(n); }} style={styles.row}>
            <View style={styles.text}>
              <Text style={styles.label}>{RGB_L1_NETWORK_LABEL[n]}</Text>
              <Text style={styles.description}>{n === 'mainnet' ? 'Real funds' : 'Test funds'} · {n === network ? 'Connected' : ready.includes(n) ? 'Wallet on this phone' : 'Set up or restore wallet'}</Text>
            </View>
            <Ionicons name={n === network ? 'checkmark-circle' : 'chevron-forward'} size={20} color={n === network ? accent : theme.colors.text.tertiary} />
          </TouchableOpacity>)}
        </View>}
        {!backupOnly && serverSettings}
        {!backupOnly && diagnostics}
        {!backupOnly && <TouchableOpacity accessibilityRole="button" onPress={turnOff} disabled={busy} activeOpacity={0.7} style={[styles.row, styles.divider]}>
          {rowIcon('power-outline')}
          <View style={styles.text}>
            <Text style={[styles.label, styles.danger]}>{t('Disconnect')}</Text>
            <Text style={styles.description}>{t('Your RGB data stays on this phone')}</Text>
          </View>
        </TouchableOpacity>}
      </View>
    );
    const repairWallet = async () => {
    if (busy || repairing) return;
    setRepairing(true);
    setError(null);
    try {
      const account = rgbL1Account();
      if (account) {
        await account.syncWallet?.();
        await account.refreshTransfers?.();
      }
      const res = await reconcileRgbOnDevice({ skipCloudRestore: true });
      if (res && !res.success) throw new Error(rgbStartError(res.error));
      ToastService.getInstance().success(t('RGB wallet repaired and synced.'));
    } catch (e: any) {
      setError(messageOf(e, 'Could not repair the RGB wallet.'));
    } finally {
      await refresh();
      setRepairing(false);
      onChanged?.();
    }
  };

  const backup = (
      <View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('Back up RGB data now')} accessibilityHint={cloudLine} onPress={backupNow}
          disabled={busy || exporting || cloud.state === 'backing-up'} activeOpacity={0.7} style={styles.row}>
          {rowIcon(cloud.state === 'failed' ? 'cloud-offline-outline' : 'cloud-done-outline', cloudColor)}
          <View style={styles.text}>
            <Text style={styles.label}>{t('Cloud backup')}</Text>
            <Text style={styles.description}>{children ? t('Backs up after every send and receive') : cloudLine}</Text>
          </View>
          {cloud.state === 'backing-up' ? <ActivityIndicator color={accent} /> : <Text style={[styles.action, { maxWidth: '32%' }]}>{t('Back up now')}</Text>}
        </TouchableOpacity>
        {cloud.state === 'conflict' && (
          <View style={[styles.section, styles.divider]}>
            <Callout
              tone="warning"
              message={cloud.error ?? t('The cloud holds a newer RGB backup from another device. Choose whether to restore it or overwrite it with this phone.')}
            />
            <View style={styles.inlineActions}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t('Restore newer cloud backup')}
                style={styles.textButton}
                disabled={busy}
                onPress={() => void run({ kind: 'cloud' })}
              >
                <Text style={styles.action}>{t('Restore cloud')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t('Overwrite cloud backup with this phone')}
                style={styles.textButton}
                disabled={busy}
                onPress={() => void runRgbBackup(true)}
              >
                <Text style={styles.secondaryAction}>{t('Overwrite cloud')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
        {localCopies.length > 0 && (
          <View style={styles.divider}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: showLocalCopies }}
              onPress={() => setShowLocalCopies((v) => !v)}
              activeOpacity={0.7}
              style={styles.row}
            >
              {rowIcon('time-outline')}
              <View style={styles.text}>
                <Text style={styles.label}>{t('Local encrypted copies')}</Text>
                <Text style={styles.description}>{localCopies.length} {localCopies.length === 1 ? 'copy' : 'copies'} kept on this phone</Text>
              </View>
              <Ionicons name={showLocalCopies ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.text.tertiary} />
            </TouchableOpacity>
            {showLocalCopies && localCopies.map((copy) => (
              <View key={copy.id} style={[styles.row, styles.divider]}>
                <View style={styles.text}>
                  <Text style={styles.label}>{new Date(copy.createdAt).toLocaleString()}</Text>
                  <Text style={styles.description}>{Math.max(1, Math.round(copy.bytes / 1024))} KB · encrypted</Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Restore local backup from ${new Date(copy.createdAt).toLocaleString()}`}
                  style={styles.textButton}
                  disabled={busy}
                  onPress={() => {
                    Alert.alert(
                      'Restore local RGB copy?',
                      `This replaces the current ${label} RGB state with the local copy from ${new Date(copy.createdAt).toLocaleString()}.`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Restore', onPress: () => void run({ kind: 'file', uri: copy.uri }) },
                      ],
                    );
                  }}
                >
                  <Text style={styles.action}>{t('Restore')}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}
        <TouchableOpacity accessibilityRole="button" onPress={exportFile} disabled={busy || exporting || repairing || cloud.state === 'backing-up'} activeOpacity={0.7} style={[styles.row, styles.divider]}>
          {rowIcon('share-outline')}
          <View style={styles.text}>
            <Text style={styles.label}>{t('Export backup file')}</Text>
            <Text style={styles.description} numberOfLines={1}>{t('Encrypted with your recovery phrase')}</Text>
          </View>
          {exporting ? <ActivityIndicator color={accent} /> : chevron}
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('Repair RGB wallet')} onPress={() => void repairWallet()} disabled={busy || exporting || repairing || cloud.state === 'backing-up'} activeOpacity={0.7} style={[styles.row, styles.divider]}>
          {rowIcon('build-outline')}
          <View style={styles.text}>
            <Text style={styles.label}>{t('Repair wallet')}</Text>
            <Text style={styles.description} numberOfLines={1}>{t('Resync UTXOs and stuck transfers after spends elsewhere')}</Text>
          </View>
          {repairing ? <ActivityIndicator color={accent} /> : chevron}
        </TouchableOpacity>
        <View style={[styles.row, styles.divider]}>
          {rowIcon('cloud-download-outline')}
          <View style={styles.text}>
            <Text style={styles.label}>{t('Restore')}</Text>
            <Text style={styles.description}>{t('Restore on a phone without RGB data for this wallet and network.')}</Text>
          </View>
        </View>
      </View>
    );
    return renderSections({ connection, backup, backupStatus: cloudLine, notice: errorText });
  }

  // Not connected: choose the network, then connect; or restore what you had.
  const connectTitle = phase === 'checking' ? 'Checking for a backup…'
    : phase === 'connecting' ? (slowConnection ? 'Synchronizing RGB wallet…' : 'Connecting…')
    : phase === 'restoring' ? 'Restoring…'
    : enabled ? 'Try again' : 'Connect';
  const connection = (
    <View>
      <View style={styles.section}>
        <Text style={styles.label}>Network</Text>
        {locked ? (
          <View style={styles.locked}>
            <Ionicons name="lock-closed-outline" size={14} color={theme.colors.text.secondary} />
            <Text style={[styles.description, styles.text]}>{RGB_L1_NETWORK_LABEL[locked]} · {RGB_L1_UPDATE_TO_SWITCH}</Text>
          </View>
        ) : (
          <>
            <SegmentedTabs scrollable
              options={RGB_L1_NETWORKS.map((n) => ({ key: n, label: RGB_L1_NETWORK_LABEL[n], disabled: busy }))}
              value={network} onChange={setNetwork} />
            <Text style={styles.description}>
              {network === 'mainnet' ? 'Real bitcoin and RGB assets. ' : 'Test bitcoin, no value. '}
              Each network is a separate RGB wallet. RGB assets need more than your recovery
              phrase: they are backed up to the cloud after every send and receive, and you can
              export a backup file.
            </Text>
          </>
        )}
        {enabled && !busy && (
          <Text style={styles.description}>On for {RGB_L1_NETWORK_LABEL[enabled]} but not connected.</Text>
        )}
        {!error && !busy && enabled && lastFailure && (
          <Callout tone="error" message={`Last connection${lastFailure.network ? ` (${RGB_L1_NETWORK_LABEL[lastFailure.network as RgbL1Network] ?? lastFailure.network})` : ''} failed. ${rgbWalletErrorMessage(lastFailure.message, 'connect')} The full error is in diagnostics below.`} />
        )}
        {(!backupOnly || locked || ready.includes(network) || enabled) && <Button title={connectTitle} size="sm" onPress={connect} disabled={busy} loading={phase === 'connecting' || phase === 'checking'} fullWidth style={styles.primary} />}
      </View>
      {!backupOnly && serverSettings}
      {!backupOnly && diagnostics}
      {!backupOnly && enabled && (
        <TouchableOpacity accessibilityRole="button" onPress={turnOff} disabled={busy} activeOpacity={0.7} style={[styles.row, styles.divider]}>
          {rowIcon('power-outline')}
          <View style={styles.text}>
            <Text style={[styles.label, styles.danger]}>Turn off</Text>
            <Text style={styles.description} numberOfLines={1}>Stop trying to connect RGB on this phone</Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
  const backup = !locked && !ready.includes(network) ? (
    <View>
      <TouchableOpacity accessibilityRole="button" onPress={restoreCloud} disabled={busy} activeOpacity={0.7} style={styles.row}>
        {rowIcon('cloud-download-outline')}
        <View style={styles.text}>
          <Text style={styles.label}>{t('Restore from cloud')}</Text>
          <Text style={styles.description} numberOfLines={1}>{t('This wallet’s automatic backup on {network}').replace('{network}', label)}</Text>
        </View>
        {phase === 'restoring' ? <ActivityIndicator color={accent} /> : chevron}
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={restoreFile} disabled={busy} activeOpacity={0.7} style={[styles.row, styles.divider]}>
        {rowIcon('document-attach-outline')}
        <View style={styles.text}>
          <Text style={styles.label}>{t('Restore from a backup file')}</Text>
          <Text style={styles.description} numberOfLines={1}>{t('A file you exported before')}</Text>
        </View>
        {chevron}
      </TouchableOpacity>
    </View>
  ) : (
    <View style={styles.section}>
      <Text style={styles.description}>{t('Connect the wallet on this phone to back up its data on {network}.').replace('{network}', label)}</Text>
    </View>
  );
  return renderSections({ connection, backup, notice: errorText });
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2], paddingHorizontal: theme.spacing[2.5], minHeight: 44, paddingVertical: theme.spacing[1] },
  section: { paddingHorizontal: theme.spacing[3], paddingVertical: theme.spacing[2], gap: theme.spacing[2] },
  sectionLabel: {
    fontSize: theme.typography.fontSize.xs, fontWeight: '700', color: theme.colors.text.tertiary, textTransform: 'uppercase', letterSpacing: 0.6,
    paddingHorizontal: theme.spacing[4], paddingTop: theme.spacing[4], paddingBottom: theme.spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border.light,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border.light },
  icon: { width: 24, height: 24, borderRadius: theme.borderRadius.full, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  label: { fontSize: theme.typography.fontSize.sm, fontWeight: '600', color: theme.colors.text.primary },
  description: { fontSize: theme.typography.fontSize.xs, color: theme.colors.text.secondary, marginTop: 2 },
  danger: { color: theme.colors.error[500] },
  callout: { marginHorizontal: theme.spacing[4], marginBottom: theme.spacing[3] },
  primary: { marginTop: theme.spacing[2] },
  locked: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[1.5] },
  action: { fontSize: theme.typography.fontSize.sm, fontWeight: '600', color: theme.colors.primary[500] },
  secondaryAction: { fontSize: theme.typography.fontSize.sm, fontWeight: '600', color: theme.colors.text.secondary },
  fields: { paddingHorizontal: theme.spacing[4], paddingBottom: theme.spacing[3], gap: theme.spacing[1.5] },
  fieldLabel: { fontSize: theme.typography.fontSize.xs, color: theme.colors.text.secondary, marginTop: theme.spacing[1.5] },
  input: {
    color: theme.colors.text.primary, borderColor: theme.colors.border.medium, borderWidth: 1, borderRadius: theme.borderRadius.md,
    paddingHorizontal: theme.spacing[3], minHeight: 44, fontSize: theme.typography.fontSize.sm,
  },
  textButton: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: theme.spacing[5], marginTop: theme.spacing[2], alignItems: 'center' },
});
