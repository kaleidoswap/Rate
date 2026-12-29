import { useAppLanguage } from '../localization/useAppLanguage';
import { LANGUAGE_LABELS, LANGUAGE_OPTIONS, type AppLanguage } from '../localization/language';
import { AccountSettings } from '../components/AccountSettings';
import { BARK_ENABLED } from '../services/protocols/bark';
import { loadRgbL1Network, rgbL1HomeNetwork, RGB_L1_ENABLED, RGB_L1_NETWORK_LABEL, type RgbL1Network } from '../services/protocols/rgbL1';
import { RgbAccountSettings, RGB_STATUS } from '../components/RgbAccountSettings';
import { RgbOnDeviceSettings } from '../components/RgbOnDeviceSettings';
import { rgbNetworkLabel } from '../services/protocols/rgbAccount';
import { currentBarkHost, isBarkOff, loadBarkHost, saveBarkNetwork, setBarkOff } from '../services/protocols/barkPreferences';
import { toEngineProtocol } from '../utils/protocol-bridge'
// screens/SettingsScreen.tsx
import React, { useCallback, useState, useEffect, useMemo } from 'react';
import { View, ScrollView, StyleSheet, Switch, Alert, Text, TouchableOpacity, BackHandler, Keyboard, Platform, Clipboard } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { NetworkIcon } from '../components/NetworkIcon';
import { NostrIcon, RgbNodeIcon } from '../components/ProtocolIcons';
import { RootState } from '../store';
import {
  setCurrency,
  setLanguage,
  setNodeType,
  setRemoteNodeUrl,
  setUnitPreference,
  selectDisplayDenomination,
  selectDisclosureLevel,
  setDisclosureLevel,
  setSoundEnabled,
  setTransactionNotifications,
  setAutoLockTimeout,
  setLabsFeature,
  setCrashReports,
  type DisplayDenomination,
} from '../store/slices/settingsSlice';
import { CHANNEL, LABS_COPY, LABS_FEATURES, isFeatureOn } from '../services/features';
import { useFeature } from '../hooks/useFeature';
import { CRASH_REPORTING_AVAILABLE } from '../services/crashReporting';
import { feedback } from '../utils/feedback';
import { OptionSheet, type SheetOption } from '../components/OptionSheet';
import { readAppUpdateInfo } from '../services/updateInfo';
import { formatDenominatedAmount, useBitcoinPriceIn } from '../utils/bitcoinUnits';
import { loadBtcBalance, setActiveWallet } from '../store/slices/walletSlice';
import { Button, Input, MainHeader } from '../components';
import { useAppTheme } from '../theme/ThemeProvider';
import { protocolColor } from '../theme';
import DatabaseService from '../services/DatabaseService';
import { getStoredHandle } from '../services/kaleidoswapMe';
import { syncPaymentPush, setPaymentNotificationsEnabled, scheduleBackgroundPaymentCheck, defineBackgroundPaymentCheck } from '../services/paymentNotifications';
import SecurityService, { type SecuritySettings } from '../services/SecurityService';
import { RevealMnemonicModal } from '../components/RevealMnemonicModal';
import { initializeProtocols, protocolManager, rgbNodeConnected } from '../services/protocols';
import { removeNwcCredential, WALLET_SERVICE_NWC_URI_KEY } from '../services/nwc/connectionStore';
import { clearNwcConnections } from '../store/slices/nostrSlice';
import {
  NETWORK_LABEL,
  PROTOCOL_DEFAULT_NETWORK,
  LEGACY_NETWORK,
  PROTOCOL_SUPPORTED_NETWORKS,
  PROTOCOL_TO_NETWORK_TYPE,
  buildDefaultNetworkConfig,
  buildNetworkConfig,
  resolveSparkNetwork,
  type ProtocolNetwork,
} from '../services/protocols/networkConfig';

interface Props {
  navigation: any;
}

type WalletProtocol = 'RGB' | 'SPARK' | 'ARKADE';
type SettingsAccount = WalletProtocol | 'BARK';
const WALLET_PROTOCOLS: readonly WalletProtocol[] = ['RGB', 'SPARK', 'ARKADE'];
const ACCOUNT_NAMES: Record<SettingsAccount, string> = { RGB: 'RGB', SPARK: 'Spark', ARKADE: 'Arkade', BARK: 'Bark' };
const RGB_VIA_NWC = process.env.EXPO_PUBLIC_RGB_VIA_NWC !== '0';
const LABS_TERMS = 'labs experimental features beta arkade prismo assistant contacts chat places map nwc wallet connections rgb node lightning channels';
const BACKUP_TERMS = 'security backup rgb data restore view recovery phrase seed words mnemonic';
const ACCOUNT_TERMS = 'accounts wallet protocols network spark arkade rgb bark servers mutinynet signet regtest testnet mainnet';
const WALLET_TOOL_TERMS = 'advanced wallet tools open lightning channel liquidity';
const ABOUT_TERMS = 'about informazioni version build update ota channel runtime bundle embedded';
const APP_LOCK_TERMS = 'app lock biometric face id touch fingerprint pin passcode auto-lock autolock timeout';
const AUTO_LOCK_MINUTES = [0, 1, 5, 15, 30, 60];
const autoLockLabel = (m: number) => m === 0 ? 'Immediately' : m === 60 ? 'After 1 hour' : `After ${m} minute${m === 1 ? '' : 's'}`;

function biometricLabel(type: SecuritySettings['biometricType']): string {
  if (type === 'face') return Platform.OS === 'ios' ? 'Face ID' : 'Face unlock';
  if (type === 'fingerprint') return Platform.OS === 'ios' ? 'Touch ID' : 'Fingerprint';
  if (type === 'iris') return 'Iris';
  return 'Biometric unlock';
}

// ---------------------------------------------------------------------------
// Reusable building blocks — consistent, fully-themed rows so nothing renders
// invisible on the dark surface.
// ---------------------------------------------------------------------------

const SectionLabel: React.FC<{ children: React.ReactNode; tone?: 'default' | 'danger' }> = ({ children, tone = 'default' }) => {
  const { t } = useAppLanguage();
  const theme = useAppTheme(); const styles = useMemo(() => createStyles(theme), [theme]);
  return <Text accessibilityRole="header" style={[styles.sectionLabel, tone === 'danger' && { color: theme.colors.error[500] }]}>{typeof children === 'string' ? t(children) : children}</Text>;
};

const Group: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const theme = useAppTheme(); const styles = useMemo(() => createStyles(theme), [theme]);
  return <View style={styles.group}>{children}</View>;
};

const Row: React.FC<{
  icon?: keyof typeof Ionicons.glyphMap;
  /** A custom mark (e.g. a protocol logo) in place of the Ionicons glyph. */
  iconNode?: React.ReactNode;
  iconColor?: string;
  label: string;
  description?: string;
  value?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityHint?: string;
  right?: React.ReactNode;
  first?: boolean;
}> = ({ icon, iconNode, iconColor, label, description, value, onPress, onLongPress, accessibilityHint, right, first }) => {
  const { t } = useAppLanguage();
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const content = (
    <View style={[styles.row, !first && styles.rowDivider]}>
      {(icon || iconNode) && (
        <View style={[styles.rowIcon, { backgroundColor: theme.colors.surface.secondary }]}>
          {iconNode ?? <Ionicons name={icon!} size={18} color={iconColor ?? theme.colors.text.secondary} />}
        </View>
      )}
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{t(label)}</Text>
        {description && <Text style={styles.rowDescription}>{t(description)}</Text>}
      </View>
      {right ?? (
        <View style={styles.rowRight}>
          {value != null && <Text style={styles.rowValue}>{value}</Text>}
          {onPress && <Ionicons name="chevron-forward" size={18} color={theme.colors.text.tertiary} />}
        </View>
      )}
    </View>
  );
  if (onPress || onLongPress) {
    return (
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t(label)} accessibilityHint={accessibilityHint ? t(accessibilityHint) : undefined} activeOpacity={0.7} onPress={onPress} onLongPress={onLongPress}>
        {content}
      </TouchableOpacity>
    );
  }
  return content;
};

export default function SettingsScreen({ navigation }: Props) {
  const { t, preference } = useAppLanguage();
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const dispatch = useAppDispatch();
  const settings = useAppSelector((state: RootState) => state.settings);
  const nostrState = useAppSelector((state: RootState) => state.nostr);
  const selectedNwcConnection = (nostrState.nwcConnections ?? []).find(
    (connection) => connection.id === nostrState.selectedNwcConnectionId,
  );
  const rgbConnection = RGB_VIA_NWC && selectedNwcConnection?.type === 'rln' ? selectedNwcConnection : undefined;
  const disclosureLevel = useAppSelector(selectDisclosureLevel);
  const feature = {
    arkade: useFeature('arkade'), prismo: useFeature('prismo'), map: useFeature('map'), nwc: useFeature('nwc'),
    rgbNode: useFeature('rgbNode'), lsp: useFeature('lsp'), bark: useFeature('bark'), rgbOnDevice: useFeature('rgbOnDevice'),
  };
  const updateInfo = useMemo(() => readAppUpdateInfo(), []);
  const expoVersion = updateInfo.version;
  const updateSummary = (() => {
    const build = updateInfo.buildNumber ? `${t('Build')} ${updateInfo.buildNumber}` : null;
    if (updateInfo.isDev || !updateInfo.updatesEnabled) {
      return [build, t(updateInfo.sourceLabel)].filter(Boolean).join(' · ');
    }
    const source = updateInfo.isEmbeddedLaunch
      ? t('Embedded')
      : ['OTA', updateInfo.updateIdShort, updateInfo.createdAtLabel].filter(Boolean).join(' · ');
    return [build, updateInfo.channel, updateInfo.runtimeShort, source].filter(Boolean).join(' · ');
  })();
  const copyUpdateDetails = () => { Clipboard.setString(updateInfo.details); feedback.success(); };
  const showAbout = () => Alert.alert(
    t('KaleidoSwap Wallet'),
    `${updateInfo.details}\n\n${t('A non-custodial Bitcoin & RGB wallet.')}`,
    [
      { text: t('Copy'), onPress: copyUpdateDetails },
      { text: t('OK') },
    ],
  );
  const [settingsQuery, setSettingsQuery] = useState('');
  const [accountsExpanded, setAccountsExpanded] = useState(false);
  type SettingsPage = 'preferences' | 'security' | 'connections' | 'advanced' | 'labs';
  const [accountView, setAccount] = useState<SettingsAccount | 'rgb-backup' | null>(null);
  const account = accountView === 'rgb-backup' ? 'RGB' : accountView;
  const [page, setPage] = useState<SettingsPage | null>(null);
  const titles: Record<SettingsPage, string> = { preferences: 'Preferences', security: 'Security & backup', connections: 'Connections', advanced: 'Advanced', labs: 'Labs' };
  const sections = [
    { page: 'connections', terms: 'nostr profile relays keys identity' },
    ...(!RGB_VIA_NWC ? [{ page: 'advanced', terms: 'direct node connectivity url' }] : []),
    { page: 'connections', terms: 'prismo kaleidomind ai assistant mind personalize voice memory budget model' },
    { page: 'connections', terms: 'wallet connection lightning nwc rgb node' },
    { page: 'connections', terms: 'connected apps webrgb nostr nwc qr' },
    { page: 'connections', terms: 'browser connection passkey phone rgb' },
    { page: 'security', terms: APP_LOCK_TERMS },
    { page: 'security', terms: BACKUP_TERMS },
    { page: 'preferences', terms: 'preferences bitcoin balance unit sats satoshis btc denomination sound sounds payment currency fiat notifications language lingua italiano english espanol francais deutsch portugues crash reports bugs privacy' },
    { page: 'preferences', terms: 'display detail mode lite advanced simple view interface' },
    { page: null, terms: ACCOUNT_TERMS },
    ...(feature.lsp ? [{ page: 'advanced', terms: WALLET_TOOL_TERMS }] : []),
    { page: 'security', terms: 'danger remove delete wallet' },
    { page: 'labs', terms: LABS_TERMS },
    { page: null, terms: ABOUT_TERMS },
  ];
  const query = settingsQuery.trim().toLowerCase();
  const showSection = (terms: string) => account ? false : query
    ? query.split(/\s+/).every(word => terms.includes(word))
    : sections.find(section => section.terms === terms)?.page === page;
  const hasSettingsSearchResults = !query || sections.some(section => showSection(section.terms));
  const atHome = !account && page === null && !query;
  const openPage = (next: SettingsPage) => { Keyboard.dismiss(); setSettingsQuery(''); setPage(next); };
  const goBack = useCallback(() => {
    if (account) setAccount(null);
    else if (settingsQuery) { setSettingsQuery(''); Keyboard.dismiss(); }
    else if (page) setPage(null);
    else navigation.goBack();
  }, [settingsQuery, page, navigation, account]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!account && !page && !settingsQuery) return false;
      goBack(); return true;
    });
    return () => subscription.remove();
  }, [account, page, settingsQuery, goBack]));
  const [isEditingUrl, setIsEditingUrl] = useState(false);
  const [tempNodeUrl, setTempNodeUrl] = useState(settings.remoteNodeUrl);

  // Per-protocol network (read from / written to the wallet's DB config).
  const activeWallet = useAppSelector((state: RootState) => state.wallet?.activeWallet);
  // kaleidoswap.me handle, re-read whenever Settings comes back into view (it changes on its own screen).
  const [lightningAddress, setLightningAddress] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    if (activeWallet?.id == null) return;
    void getStoredHandle(activeWallet.id).then(h => setLightningAddress(h?.lightningAddress ?? null));
  }, [activeWallet?.id]));
  const toggleTransactionNotifications = (on: boolean) => {
    dispatch(setTransactionNotifications(on));
    void setPaymentNotificationsEnabled(on).catch(e => console.warn('[push] setting failed', e));
    void scheduleBackgroundPaymentCheck(on).catch(e => console.warn('[push] schedule failed', e));
    if (activeWallet?.id != null) void syncPaymentPush(activeWallet.id, on).catch(e => console.warn('[push] sync failed', e));
  };
  const isWalletUnlocked = useAppSelector((state: RootState) => state.wallet?.isUnlocked);
  const [revealedMnemonic, setRevealedMnemonic] = useState<string | null>(null);
  const [showRevealModal, setShowRevealModal] = useState(false);

  const handleRecoverMnemonic = async () => {
    const walletId = (activeWallet as any)?.id;
    if (!walletId) {
      Alert.alert('No wallet found', 'Create or restore a wallet before recovering a recovery phrase.');
      return;
    }
    if (!isWalletUnlocked) {
      Alert.alert('Unlock wallet first', 'Unlock your wallet before recovering the recovery phrase.');
      return;
    }

    try {
      const mnemonic = await SecurityService.getInstance().revealMnemonic(walletId);
      if (mnemonic === null) return;
      if (!mnemonic) {
        Alert.alert('Unavailable', 'No recovery phrase is stored for this wallet on this device.');
        return;
      }
      setRevealedMnemonic(mnemonic);
      setShowRevealModal(true);
    } catch (e: any) {
      Alert.alert('Security required', e?.message || 'Could not authenticate this device.');
    }
  };

  // App lock: what SecurityService has stored, re-read whenever it may have changed.
  const [lock, setLock] = useState<SecuritySettings | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  const refreshLock = useCallback(async () => {
    try {
      setLock(await SecurityService.getInstance().getSecuritySettings());
    } catch {
      setLock(null);
    }
  }, []);
  useFocusEffect(useCallback(() => { void refreshLock(); }, [refreshLock]));
  useEffect(() => { if (page === 'security') void refreshLock(); }, [page, refreshLock]);
  const biometricUsable = !!lock?.biometricEnabled && !!lock.biometricType;
  const lockOn = !!lock?.pinEnabled || biometricUsable;
  const bioLabel = biometricLabel(lock?.biometricType ?? null);

  const turnOffBiometric = async () => {
    const security = SecurityService.getInstance();
    // Without a PIN this removes the lock, so the owner confirms it first.
    if (!lock?.pinEnabled && !(await security.authenticateWithBiometric('Confirm to turn off the app lock'))) return;
    if (!(await security.setBiometricEnabled(false))) Alert.alert('Error', 'Could not change the app lock. Please try again.');
  };

  const toggleBiometric = async (on: boolean) => {
    if (!lock || lockBusy) return;
    if (!on && !lock.pinEnabled) {
      Alert.alert('Turn off app lock?', 'Without a PIN, anyone with your unlocked phone can open this wallet.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn off', style: 'destructive', onPress: () => void runLockChange(turnOffBiometric) },
      ]);
      return;
    }
    await runLockChange(async () => {
      if (!on) return turnOffBiometric();
      if (!lock.biometricType) return;
      const security = SecurityService.getInstance();
      // Proves the biometric works before the lock relies on it.
      if (!(await security.authenticateWithBiometric(`Confirm ${bioLabel} to unlock your wallet`, { allowDeviceFallback: false }))) return;
      if (!(await security.setBiometricEnabled(true))) Alert.alert('Error', 'Could not change the app lock. Please try again.');
    });
  };

  const runLockChange = async (change: () => Promise<void>) => {
    setLockBusy(true);
    try {
      await change();
    } finally {
      await refreshLock();
      setLockBusy(false);
    }
  };

  const turnOffPin = () => {
    Alert.alert('Turn off PIN?', biometricUsable
      ? `You will unlock the wallet with ${bioLabel} only.`
      : 'This turns off the app lock. Anyone with your unlocked phone can open this wallet.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Turn off', style: 'destructive', onPress: () => navigation.navigate('SecuritySetup', { mode: 'disablePin' }) },
    ]);
  };

  const closeRevealModal = () => {
    setShowRevealModal(false);
    setRevealedMnemonic(null);
  };

  const [savedRgbWalletId, setSavedRgbWalletId] = useState<number | null>(null);
  const hasSavedRgbData = savedRgbWalletId !== null && savedRgbWalletId === activeWallet?.id;
  const [protoNetworks, setProtoNetworks] = useState<Record<string, string>>({});
  /** Bumped when the RGB account changes in Settings, to re-read its network. */
  const [rgbRevision, setRgbRevision] = useState(0);
  const [protocolStatus, setProtocolStatus] = useState<Record<SettingsAccount, boolean>>({
    RGB: false,
    SPARK: false,
    ARKADE: false,
    BARK: false,
  });
  const [protocolConnecting, setProtocolConnecting] = useState<Partial<Record<SettingsAccount, boolean>>>({});
  // Which accounts this wallet uses (chosen at setup, changed here). RGB is on when
  // either its node is paired or RGB on this phone is on.
  const [accountEnabled, setAccountEnabledState] = useState<Partial<Record<SettingsAccount, boolean>>>({});
  const [protocolErrors, setProtocolErrors] = useState<Partial<Record<SettingsAccount, string>>>({});
  // TestFlight users can opt in here. The held onboarding feature keeps their
  // default wallet Spark-only and leaves any saved RGB selection in place.
  const allowNewPhoneSetup = feature.rgbOnDevice || (CHANNEL === 'beta' && RGB_L1_ENABLED);
  const showRgbDataBackup = allowNewPhoneSetup || !!protoNetworks.rgbL1
    || !!protocolManager.getAdapterIfAvailable('RGB_L1')?.isConnected();
  const refreshProtocolStatus = useCallback(() => {
    setProtocolStatus({
      RGB: rgbNodeConnected() || !!protocolManager.getAdapterIfAvailable('RGB_L1')?.isConnected(),
      SPARK: protocolManager.getAdapterIfAvailable('SPARK')?.isConnected() ?? false,
      ARKADE: protocolManager.getAdapterIfAvailable('ARKADE')?.isConnected() ?? false,
      BARK: protocolManager.getAdapterIfAvailable('BARK')?.isConnected() ?? false,
    });
  }, []);

  useEffect(() => {
    refreshProtocolStatus();
    const unsubscribe = navigation.addListener?.('focus', refreshProtocolStatus);
    return () => { if (typeof unsubscribe === 'function') unsubscribe(); };
  }, [navigation, refreshProtocolStatus]);

  useEffect(() => {
    let current = true;
    (async () => {
      const id = activeWallet?.id;
      if (!id) return;
      try {
        const nets = await DatabaseService.getInstance().getWalletNetworks(id);
        const map: Record<string, string> = {};
        for (const n of nets) {
          let net = LEGACY_NETWORK[n.type] ?? 'regtest';
          try {
            if (n.config) net = JSON.parse(n.config).network || net;
          } catch { /* keep default */ }
          if (n.type === 'spark') net = resolveSparkNetwork(net);
          map[n.type] = net;
        }
        const wallet = await DatabaseService.getInstance().getActiveWallet();
        const enabled: Partial<Record<SettingsAccount, boolean>> = {
          SPARK: nets.some((n) => n.type === 'spark' && n.enabled),
          ARKADE: nets.some((n) => n.type === 'arkade' && n.enabled),
          RGB: nets.some((n) => n.type === 'rln' && n.enabled),
        };
        let hasLocalData = false;
        if (wallet && wallet.id === id && wallet.encrypted_mnemonic) {
          if (BARK_ENABLED) {
            enabled.BARK = !(await isBarkOff(wallet.encrypted_mnemonic));
            map.bark = enabled.BARK ? (await loadBarkHost(wallet.encrypted_mnemonic))?.network ?? '' : '';
          }
          const onDevice = await loadRgbL1Network(wallet.encrypted_mnemonic);
          if (onDevice) enabled.RGB = true;
          map.rgbL1 = onDevice ?? '';
          if (RGB_L1_ENABLED && !feature.rgbOnDevice && !onDevice) {
            hasLocalData = !!(await rgbL1HomeNetwork(wallet.encrypted_mnemonic));
          }
        }
        if (!current) return;
        setSavedRgbWalletId(hasLocalData ? id : null);
        setAccountEnabledState(enabled);
        setProtoNetworks(map);
      } catch { /* ignore */ }
    })();
    return () => { current = false; };
  }, [activeWallet, rgbRevision, feature.rgbOnDevice]);

  /** The RGB account's network: the RGB node's when it is the account, else this phone's. */
  const rgbNetwork = (): string | null => {
    if (rgbNodeConnected()) return rgbNetworkLabel(rgbConnection?.network ?? protoNetworks.rln);
    return RGB_L1_NETWORK_LABEL[protoNetworks.rgbL1 as RgbL1Network] ?? null;
  };

  const changeProtocolNetwork = (proto: WalletProtocol, network: ProtocolNetwork, patch: Record<string, unknown> = {}) => {
    if (protocolConnecting[proto]) return;
    const id = (activeWallet as any)?.id;
    const type = PROTOCOL_TO_NETWORK_TYPE[proto];
    if (!id) return;
    (async () => {
      let saved = false;
      setProtocolConnecting((prev) => ({ ...prev, [proto]: true }));
      setProtocolErrors((prev) => ({ ...prev, [proto]: undefined }));
      try {
        const db = DatabaseService.getInstance();
        const nets = await db.getWalletNetworks(id);
        const existing = nets.find((n) => n.type === type);
        const cfg = existing?.config ? JSON.parse(existing.config) : JSON.parse(buildDefaultNetworkConfig(type));
        const nextConfig = buildNetworkConfig(type, network, { ...cfg, ...patch });
        const effectiveNetwork = JSON.parse(nextConfig).network as ProtocolNetwork;
        if (existing) {
          await db.updateNetworkConfig(id, type, { enabled: true, config: nextConfig });
        } else {
          await db.addNetworkToWallet(id, { type, enabled: true, config: nextConfig });
        }

        saved = true;
        await protocolManager.disconnect(toEngineProtocol(proto));
        const refreshedWallet = await db.getActiveWallet();
        const updatedNetwork = refreshedWallet?.networks?.find((n) => n.type === type);
        const mnemonic = refreshedWallet?.encrypted_mnemonic;
        if (!updatedNetwork || !mnemonic) {
          throw new Error('Wallet seed or network config is unavailable.');
        }

        let results = await initializeProtocols(mnemonic, [updatedNetwork]);
        let result = results.get(toEngineProtocol(proto));
        // The first Spark network switch can race a disposed signer and throw
        // "Cannot read property 'publicKey' of undefined". A second connect succeeds.
        if (!result?.success && /publicKey/i.test(result?.error ?? '')) {
          results = await initializeProtocols(mnemonic, [updatedNetwork]);
          result = results.get(toEngineProtocol(proto));
        }
        if (!result?.success) {
          throw new Error(result?.error || `${proto} did not connect.`);
        }

        if (refreshedWallet) dispatch(setActiveWallet(refreshedWallet));
        setProtoNetworks((prev) => ({ ...prev, [type]: effectiveNetwork }));
        refreshProtocolStatus();
        // The account page shows the new network and "Connected"; no extra alert.
        dispatch(loadBtcBalance() as any);
      } catch (e: any) {
        refreshProtocolStatus();
        const effectiveNetwork = type === 'spark' ? resolveSparkNetwork(network) : network;
        if (saved) setProtoNetworks((prev) => ({ ...prev, [type]: effectiveNetwork }));
        setProtocolErrors((prev) => ({ ...prev, [proto]: e?.message ?? 'Connection failed' }));
        Alert.alert(saved ? 'Settings saved, connection failed' : 'Could not save settings', e?.message ?? 'Please try again.');
      } finally {
        setProtocolConnecting((prev) => ({ ...prev, [proto]: false }));
      }
    })();
  };

  /** Turn an account on (connect it) or off (disconnect it, keep its settings). */
  const setAccountEnabled = async (account: 'SPARK' | 'ARKADE' | 'BARK', on: boolean) => {
    if (protocolConnecting[account]) return;
    const id = (activeWallet as any)?.id;
    if (!id) return;
    setProtocolConnecting(prev => ({ ...prev, [account]: true }));
    setProtocolErrors(prev => ({ ...prev, [account]: undefined }));
    try {
      const db = DatabaseService.getInstance();
      const wallet = await db.getActiveWallet();
      const mnemonic = wallet?.encrypted_mnemonic;
      if (!wallet || wallet.id !== id || !mnemonic) throw new Error('Unlock your active wallet first.');
      if (account === 'BARK') {
        if (on) await saveBarkNetwork(mnemonic, (protoNetworks.bark || 'mainnet') as 'mainnet' | 'signet');
        else await setBarkOff(mnemonic);
      } else {
        const type = PROTOCOL_TO_NETWORK_TYPE[account];
        const existing = (await db.getWalletNetworks(id)).find((n) => n.type === type);
        if (existing) await db.updateNetworkConfig(id, type, { enabled: on, config: existing.config });
        else if (on) await db.addNetworkToWallet(id, { type, enabled: true, config: buildDefaultNetworkConfig(type) });
      }
      setAccountEnabledState(prev => ({ ...prev, [account]: on }));
      if (on) {
        const refreshed = await db.getActiveWallet();
        const nets = account === 'BARK' ? [] : (refreshed?.networks ?? []).filter((n) => n.type === PROTOCOL_TO_NETWORK_TYPE[account]);
        const result = (await initializeProtocols(mnemonic, nets)).get(account);
        if (result && !result.success) throw new Error(result.error || `${account} did not connect.`);
        if (account === 'BARK') setProtoNetworks(prev => ({ ...prev, bark: currentBarkHost()?.network ?? 'mainnet' }));
      } else if (protocolManager.getAdapterIfAvailable(account)?.isConnected()) {
        await protocolManager.disconnect(account);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not change the account.';
      setProtocolErrors(prev => ({ ...prev, [account]: message }));
      Alert.alert(on ? 'Account turned on, connection failed' : 'Could not turn off the account', message);
    } finally {
      refreshProtocolStatus();
      await dispatch(loadBtcBalance());
      setProtocolConnecting(prev => ({ ...prev, [account]: false }));
    }
  };

  const changeBarkNetwork = async (network: 'mainnet' | 'signet') => {
    if (protocolConnecting.BARK) return;
    setProtocolConnecting(prev => ({ ...prev, BARK: true }));
    setProtocolErrors(prev => ({ ...prev, BARK: undefined }));
    let saved = false;
    try {
      const wallet = await DatabaseService.getInstance().getActiveWallet();
      if (!wallet?.encrypted_mnemonic || wallet.id !== activeWallet?.id) throw new Error('Unlock your active wallet before changing its network.');
      await saveBarkNetwork(wallet.encrypted_mnemonic, network);
      saved = true;
      setProtoNetworks(prev => ({ ...prev, bark: network }));
      await protocolManager.disconnect('BARK');
      const results = await initializeProtocols(wallet.encrypted_mnemonic, []);
      const result = results.get('BARK');
      if (!result?.success) throw new Error(result?.error || 'Bark could not connect.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not connect Bark.';
      setProtocolErrors(prev => ({ ...prev, BARK: message }));
      Alert.alert(saved ? 'Network saved, connection failed' : 'Could not change network', message);
    } finally {
      refreshProtocolStatus();
      await dispatch(loadBtcBalance());
      setProtocolConnecting(prev => ({ ...prev, BARK: false }));
    }
  };
  const [networkPicker, setNetworkPicker] = useState<WalletProtocol | 'BARK' | null>(null);
  const pickBarkNetwork = () => setNetworkPicker('BARK');

  const pickProtocolNetwork = (proto: WalletProtocol) => setNetworkPicker(proto);

  const handleNodeTypeChange = async (useRemoteNode: boolean) => {
    const newType = useRemoteNode ? 'remote' : 'local';
    try {
      dispatch(setNodeType(newType));
      Alert.alert(
        'Node Type Changed',
        `Switched to ${newType} node. You may need to restart the app for changes to take effect.`,
        [{ text: 'OK' }]
      );
    } catch (error) {
      console.error('Failed to change node type:', error);
      Alert.alert('Error', 'Failed to change node type. Please try again.');
    }
  };

  const handleNodeUrlSave = () => {
    if (!tempNodeUrl.trim()) {
      Alert.alert('Error', 'Please enter a valid node URL');
      return;
    }
    try {
      // eslint-disable-next-line no-new
      new URL(tempNodeUrl);
      dispatch(setRemoteNodeUrl(tempNodeUrl));
      setIsEditingUrl(false);
      Alert.alert(
        'Node URL Updated',
        'The remote node URL has been updated. You may need to restart the app for changes to take effect.',
        [{ text: 'OK' }]
      );
    } catch (error) {
      Alert.alert('Error', 'Please enter a valid URL (e.g., https://example.com:3000)');
    }
  };

  const displayDenomination = useAppSelector(selectDisplayDenomination);
  const denominationLabel: Record<DisplayDenomination, string> = {
    sats: 'Sats',
    BTC: 'BTC',
    fiat: settings.currency,
  };

  // Which settings selector sheet is open (one bottom sheet at a time).
  const [activeSheet, setActiveSheet] = useState<null | 'unit' | 'currency' | 'display' | 'autoLock' | 'language'>(null);
  const btcPrice = useBitcoinPriceIn(settings.currency);

  // Live previews for the unit selector (sample = 1,234,567 sats), matching
  // exactly how balances render elsewhere in the app.
  const PREVIEW_SATS = 1234567;
  const unitPreview = (d: DisplayDenomination): string => {
    const f = formatDenominatedAmount(PREVIEW_SATS, {
      denomination: d,
      currency: settings.currency,
      price: btcPrice,
    });
    return d === 'fiat' ? f.primary : `${f.primary} ${f.unitLabel}`;
  };
  const unitOptions: SheetOption[] = [
    { id: 'sats', label: 'Satoshis', description: 'Show balances in sats', preview: unitPreview('sats'), badge: 'Default' },
    { id: 'BTC', label: 'Bitcoin (BTC)', description: '8-decimal bitcoin', preview: unitPreview('BTC') },
    { id: 'fiat', label: `Local currency (${settings.currency})`, description: 'Show values in fiat', preview: btcPrice ? unitPreview('fiat') : '—' },
  ];
  const currencyOptions: SheetOption[] = ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'JPY'].map((c) => ({ id: c, label: c }));
  const autoLockMinutes = settings.autoLockTimeout ?? 5;
  const autoLockOptions: SheetOption[] = AUTO_LOCK_MINUTES.map((m) => ({ id: String(m), label: autoLockLabel(m), badge: m === 5 ? 'Default' : undefined }));
  const displayModeOptions: SheetOption[] = [
    { id: 'lite', label: 'Simple', description: 'Balances and payments, without networks and technical options' },
    { id: 'advanced', label: 'Advanced', description: 'Shows networks, routes, channels and wallet tools' },
  ];

  // soundEnabled may be undefined in state persisted before this setting existed.
  const soundOn = settings.soundEnabled ?? true;
  const handleSoundToggle = (value: boolean) => {
    dispatch(setSoundEnabled(value));
    // Play a confirming chime when turning sound ON so the change is audible.
    if (value) feedback.success();
  };

  const handleRemoveWallet = () => {
    Alert.alert(
      'Remove wallet from this device?',
      'Your wallet and its settings are deleted from this device. Your funds can only be recovered with your recovery phrase, so make sure it is written down.\n\nThis cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove Wallet',
          style: 'destructive',
          onPress: async () => {
            try {
              // The device owner confirms it (biometrics or passcode) where the device can ask.
              const security = SecurityService.getInstance();
              if (await security.isDeviceAuthAvailable()
                && !(await security.authenticateForReveal('Authenticate to remove this wallet'))) return;
              await require('../services/agentWallet/lifecycle').closeAgentWallet().catch(() => {});
              const { protocolManager } = require('../services/protocols');
              await protocolManager.disconnectAll();
              const DBService = require('../services/DatabaseService').default;
              const db = DBService.getInstance();
              const aw = await db.getActiveWallet();
              if (aw?.id) await db.deleteWallet(aw.id);
              await Promise.all([
                ...(nostrState.nwcConnections ?? []).map((connection) => removeNwcCredential(connection.id)),
                SecureStore.deleteItemAsync(WALLET_SERVICE_NWC_URI_KEY),
              ]);
              dispatch(clearNwcConnections());
              dispatch(setActiveWallet(null as any));
              navigation.reset({ index: 0, routes: [{ name: 'InitialLoad' as any }] });
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to remove wallet');
            }
          },
        },
      ]
    );
  };

  const openRgbNode = () => {
    if (feature.rgbNode || rgbNodeConnected() || (nostrState.nwcConnections ?? []).length > 0) navigation.navigate('RgbNode');
    else Alert.alert(t('RGB Lightning node'), t('Turn on RGB Lightning node in Settings → Labs to connect one.'));
  };
  const rgbChanged = () => {
    refreshProtocolStatus();
    setRgbRevision((revision) => revision + 1);
    void dispatch(loadBtcBalance());
  };

  const availableAccounts: SettingsAccount[] = [...WALLET_PROTOCOLS];
  if (BARK_ENABLED) availableAccounts.push('BARK');
  // Keep existing wallets reachable even when their Labs feature is off.
  const visibleAccounts = availableAccounts.filter(proto =>
    proto === 'SPARK' || accountEnabled[proto] || protocolStatus[proto]
    || (proto === 'ARKADE' ? feature.arkade : proto === 'BARK' ? feature.bark : feature.rgbOnDevice || feature.rgbNode || hasSavedRgbData));
  const accountColors = { RGB: theme.colors.primary[500], SPARK: theme.colors.networks.spark, ARKADE: theme.colors.networks.arkade, BARK: protocolColor('BARK') };
  const accountIcon = (proto: SettingsAccount, size: number) => proto === 'RGB' && rgbNodeConnected()
    ? <RgbNodeIcon size={size} /> : <NetworkIcon network={proto} size={size} color={accountColors[proto]} />;

  const canGoBack = !!(account || page || (typeof navigation.canGoBack === 'function' ? navigation.canGoBack() : true));
  const isAdvancedMode = disclosureLevel !== 'lite';

  return (
    <View style={styles.container}>
      <MainHeader title={accountView === 'rgb-backup' ? t('RGB data backup') : account ? ACCOUNT_NAMES[account] : t(query ? 'Search settings' : page ? titles[page] : 'Settings')} onBack={canGoBack ? goBack : undefined} />
      <ScrollView key={account ?? page ?? 'home'} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

        {!account && !page && <Input
          value={settingsQuery}
          onChangeText={setSettingsQuery}
          placeholder={t("Search settings")}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.searchInput}
          accessibilityLabel="Search settings"
          leftIcon={<Ionicons name="search-outline" size={19} color={theme.colors.text.tertiary} />}
          rightIcon={settingsQuery ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSettingsQuery('')} style={styles.clearSearch}><Ionicons name="close-circle" size={20} color={theme.colors.text.tertiary} /></TouchableOpacity> : undefined}
        />}

        {atHome && isAdvancedMode && visibleAccounts.length > 0 && (
          <>
            <SectionLabel>Accounts</SectionLabel>
            <View style={styles.quickAccountGrid}>
              {visibleAccounts.map(proto => {
                const connected = protocolStatus[proto];
                const connecting = protocolConnecting[proto] ?? false;
                const error = protocolErrors[proto];
                const network = proto === 'BARK' ? protoNetworks.bark ?? currentBarkHost()?.network : protoNetworks[PROTOCOL_TO_NETWORK_TYPE[proto]] ?? PROTOCOL_DEFAULT_NETWORK[PROTOCOL_TO_NETWORK_TYPE[proto]];
                const networkLabel = proto === 'RGB' ? rgbNetwork()
                  : network ? (proto === 'BARK' && network === 'signet' ? 'Signet' : NETWORK_LABEL[network as ProtocolNetwork] ?? network) : null;
                const failed = !!error && !error.startsWith('skipped');
                const status = connecting ? 'Connecting...' : connected ? 'Connected'
                  : proto === 'RGB' ? (failed ? 'Error' : RGB_STATUS.notConnected)
                  : accountEnabled[proto] === false ? 'Off' : failed ? 'Error' : 'Offline';
                const name = ACCOUNT_NAMES[proto];
                const dotColor = failed ? theme.colors.error[500] : connected ? theme.colors.success[500] : theme.colors.gray[400];
                return (
                  <TouchableOpacity
                    key={proto}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={t('{account} account settings').replace('{account}', name)}
                    accessibilityHint={`${t(status)}${networkLabel ? ` · ${networkLabel}` : ''}`}
                    onPress={() => { Keyboard.dismiss(); setAccount(proto); }}
                    style={styles.quickAccountPill}
                  >
                    <View style={styles.quickAccountHeader}>
                      <View style={[styles.accountIcon, { backgroundColor: accountColors[proto] + '1A' }]}>
                        {accountIcon(proto, 15)}
                      </View>
                      <Text style={styles.quickAccountName} numberOfLines={1}>{name}</Text>
                      <View style={[styles.quickAccountDot, { backgroundColor: dotColor }]} />
                    </View>
                    <View style={styles.quickAccountFooter}>
                      <View style={[styles.quickAccountNetBadge, { backgroundColor: accountColors[proto] + '18' }]}>
                        <Text style={[styles.quickAccountNetText, { color: accountColors[proto] }]} numberOfLines={1}>
                          {networkLabel ?? t(status)}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={14} color={theme.colors.text.tertiary} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {atHome && <>
          <Group>
            <Row first icon="flash-outline" iconColor={theme.colors.networks.lightning} label="Lightning address"
              description={lightningAddress ?? undefined} value={lightningAddress ? undefined : 'Get one'}
              onPress={() => navigation.navigate('LightningAddress')} />
            <Row icon="options-outline" label="Preferences" onPress={() => openPage('preferences')} />
            <Row icon="shield-checkmark-outline" label="Security & backup" onPress={() => openPage('security')} />
            <Row icon="link-outline" label="Connections" onPress={() => openPage('connections')} />
            <Row
              icon="layers-outline"
              iconColor={theme.colors.primary[500]}
              label="Advanced mode"
              description={isAdvancedMode ? 'Showing layer filters, network controls and routes' : 'Enable extra layers, network filters and route controls'}
              right={
                <Switch
                  accessibilityLabel="Advanced mode"
                  value={isAdvancedMode}
                  onValueChange={(on) => {
                    feedback.select();
                    dispatch(setDisclosureLevel(on ? 'advanced' : 'lite'));
                  }}
                  trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
                />
              }
            />
          </Group>
        </>}

        {(!atHome || !isAdvancedMode) && showSection(ACCOUNT_TERMS) && <View style={styles.accountsPanel}>
          {query ? <Text accessibilityRole="header" style={styles.accountSearchHeading}>{t('Accounts & networks')}</Text> : (
            <TouchableOpacity accessible accessibilityRole="button" accessibilityLabel={t('Accounts & networks')}
              accessibilityHint={visibleAccounts.map(proto => ACCOUNT_NAMES[proto]).join(', ')}
              accessibilityState={{ expanded: accountsExpanded }} activeOpacity={0.7}
              onPress={() => setAccountsExpanded(open => !open)} style={styles.accountsToggle}>
              <Text style={[styles.rowText, styles.rowLabel]}>{t('Accounts & networks')}</Text>
              <View style={styles.accountMarks} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {visibleAccounts.map(proto => <View key={proto} style={[styles.accountMark, { backgroundColor: accountColors[proto] + '1A' }]}>{accountIcon(proto, 14)}</View>)}
              </View>
              <Ionicons name={accountsExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.colors.text.tertiary} />
            </TouchableOpacity>
          )}
          {(query || accountsExpanded) ? visibleAccounts.map(proto => {
            const connected = protocolStatus[proto];
            const connecting = protocolConnecting[proto] ?? false;
            const error = protocolErrors[proto];
            const network = proto === 'BARK' ? protoNetworks.bark ?? currentBarkHost()?.network : protoNetworks[PROTOCOL_TO_NETWORK_TYPE[proto]] ?? PROTOCOL_DEFAULT_NETWORK[PROTOCOL_TO_NETWORK_TYPE[proto]];
            const networkLabel = proto === 'RGB' ? rgbNetwork()
              : network ? (proto === 'BARK' && network === 'signet' ? 'Signet' : NETWORK_LABEL[network as ProtocolNetwork] ?? network) : null;
            const failed = !!error && !error.startsWith('skipped');
            // RGB uses the same words as its hub and node screen: Connected / Not connected.
            const status = connecting ? 'Connecting...' : connected ? 'Connected'
              : proto === 'RGB' ? (failed ? 'Error' : RGB_STATUS.notConnected)
              : accountEnabled[proto] === false ? 'Off' : failed ? 'Error' : 'Offline';
            const name = ACCOUNT_NAMES[proto];
            return (
              <TouchableOpacity key={proto} activeOpacity={0.7} accessibilityRole="button"
                accessibilityLabel={t('{account} account settings').replace('{account}', name)}
                accessibilityHint={`${t(status)}${networkLabel ? ` · ${networkLabel}` : ''}`}
                onPress={() => { Keyboard.dismiss(); setAccount(proto); }}
                style={styles.accountCard}>
                <View style={[styles.accountIcon, { backgroundColor: accountColors[proto] + '1A' }]}>
                  {accountIcon(proto, 16)}
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.rowLabel}>{name}</Text>
                  {!!networkLabel && (connected || accountEnabled[proto] !== false) && <Text style={styles.rowDescription}>{networkLabel}</Text>}
                </View>
                <Text style={[styles.accountStatus, { color: failed ? theme.colors.error[500] : connected ? theme.colors.success[500] : theme.colors.text.secondary }]}>{t(status)}</Text>
                <Ionicons name="chevron-forward" size={17} color={theme.colors.text.tertiary} />
              </TouchableOpacity>
            );
          }) : null}
        </View>}

        {atHome && <>
          <SectionLabel>More</SectionLabel>
          <Group>
            {feature.map && <Row icon="map-outline" label="Places to pay" description="Nearby businesses accepting bitcoin" onPress={() => navigation.navigate('Map')} />}
            <Row icon="flask-outline" label="Labs" description="Experimental features you can turn on" onPress={() => openPage('labs')} />
            {(__DEV__ || !RGB_VIA_NWC || feature.lsp) && <Row icon="construct-outline" label="Advanced" onPress={() => openPage('advanced')} />}
            <Row icon="information-circle-outline" label="About" description={updateSummary} value={`v${expoVersion ?? '—'}`}
              accessibilityHint="Long-press to copy update details" onLongPress={copyUpdateDetails} onPress={showAbout} />

          </Group>
        </>}
        {!!query && !account && showSection(ABOUT_TERMS) && (
          <Group>
            <Row first icon="information-circle-outline" label="About" description={updateSummary} value={`v${expoVersion ?? '—'}`}
              accessibilityHint="Long-press to copy update details" onLongPress={copyUpdateDetails} onPress={showAbout} />
          </Group>
        )}

        {page === 'labs' && !account && <Text style={styles.pageDescription}>{t('Experimental features are still being tested. Turn one on to try it; your funds stay in their accounts whether it is on or off.')}</Text>}
        {page === 'security' && !account && <Text style={styles.pageDescription}>Lock the app on this phone and keep your recovery phrase private. The phrase gives access to your funds.</Text>}


        {!account && !hasSettingsSearchResults && (
          <View style={styles.searchEmpty} accessibilityRole="text">
            <Ionicons name="search-outline" size={24} color={theme.colors.text.tertiary} />
            <Text style={styles.searchEmptyTitle}>No settings found</Text>
            <Text style={styles.searchEmptyText}>Try “wallet”, “security”, “network”, or “display”.</Text>
          </View>
        )}

        {/* Nostr */}
        {showSection('nostr profile relays keys identity') && <>
        <SectionLabel>Nostr</SectionLabel>
        <Group>
          <Row
            first
            iconNode={<NostrIcon size={20} />}
            label="Profile, relays &amp; keys"
            description={nostrState.isConnected ? 'Connected to relays' : 'Open to check your relay connections'}
            right={
              <View style={styles.rowRight}>
                <View style={[styles.statusPill, { backgroundColor: (nostrState.isConnected ? theme.colors.success[500] : theme.colors.gray[400]) + '22' }]}>
                  <View style={[styles.statusDot, { backgroundColor: nostrState.isConnected ? theme.colors.success[500] : theme.colors.gray[400] }]} />
                  <Text style={[styles.statusPillText, { color: nostrState.isConnected ? theme.colors.success[500] : theme.colors.text.tertiary }]}>
                    {nostrState.isConnected ? 'On' : 'Off'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.colors.text.tertiary} />
              </View>
            }
            onPress={() => navigation.navigate('NostrSettings')}
          />
        </Group>
        </>}

        {/* The HTTP node controls are a legacy/developer transport. Mobile uses
            NWC by default, where showing this switch was misleading because it
            had no effect on the active adapter. */}
        {!RGB_VIA_NWC && showSection('direct node connectivity url') && (
          <>
          <SectionLabel>Direct node</SectionLabel>
          <Group>
          <Row
            first
            icon="server-outline"
            label="Use Remote Node"
            description="Connect to a remote RGB Lightning node"
            right={
              <Switch
                value={settings.nodeType === 'remote'}
                onValueChange={handleNodeTypeChange}
                trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
              />
            }
          />
          {settings.nodeType === 'remote' && (
            <View style={styles.nodeUrlBlock}>
              <Text style={styles.rowLabel}>Node URL</Text>
              {isEditingUrl ? (
                <>
                  <Input
                    value={tempNodeUrl}
                    onChangeText={setTempNodeUrl}
                    placeholder="https://example.com:3000"
                    style={{ marginVertical: theme.spacing[2] }}
                  />
                  <View style={styles.urlButtons}>
                    <Button title="Cancel" variant="secondary" onPress={() => { setTempNodeUrl(settings.remoteNodeUrl); setIsEditingUrl(false); }} style={{ flex: 1 }} />
                    <Button title="Save" onPress={handleNodeUrlSave} style={{ flex: 1 }} />
                  </View>
                </>
              ) : (
                <View style={styles.urlView}>
                  <Text style={styles.urlText} numberOfLines={1}>{settings.remoteNodeUrl || 'Not set'}</Text>
                  <TouchableOpacity onPress={() => setIsEditingUrl(true)} style={styles.editChip}>
                    <Text style={styles.editChipText}>Edit</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
          </Group>
          </>
        )}

        {/* Prismo — the assistant's settings, one name everywhere. */}
        {feature.prismo && showSection('prismo kaleidomind ai assistant mind personalize voice memory budget model') && <>
        <SectionLabel>Prismo</SectionLabel>
        <Group>
          <Row first icon="sparkles-outline" label="Prismo settings" description="Voice, responses, memory and payments" onPress={() => navigation.navigate('MindSettings')} />
        </Group>
        </>}

        {(feature.nwc || feature.rgbNode || (nostrState.nwcConnections ?? []).length > 0) && showSection('wallet connection lightning nwc rgb node') && <>
        <SectionLabel>Wallet connection</SectionLabel>
        <Group>
          <Row
            first
            icon="flash-outline"
            iconNode={nostrState.connectedWallet && nostrState.nwcWalletType === 'rln' ? <RgbNodeIcon size={18} /> : undefined}
            iconColor={theme.colors.warning[500]}
            label="Lightning wallet"
            description={nostrState.connectedWallet
              ? nostrState.nwcWalletType === 'rln'
                ? `${selectedNwcConnection?.alias || 'RGB Lightning node'} · RGB, Lightning and channels`
                : `${selectedNwcConnection?.alias || 'NWC wallet'} · ${nostrState.nwcCapabilities?.includes('createInvoice') ? 'send and receive' : 'limited permissions'}`
              : 'Connect any NWC wallet or RGB Lightning node'}
            value={
              nostrState.connectedWallet
                ? nostrState.nwcWalletType === 'rln'
                  ? 'RGB Lightning node'
                  : 'Connected'
                : undefined
            }
            onPress={() => navigation.navigate('NWCConnect')}
          />
        </Group>
        </>}

        {showSection('connected apps webrgb nostr nwc qr') && <>
        <SectionLabel>WebRGB</SectionLabel>
        <Group>
          <Row first icon="link-outline" label="Connected apps" description="Manage WebRGB connections" onPress={() => navigation.navigate('WebRgbConnections')} />
        </Group>
        </>}

        {showSection('browser connection passkey phone rgb') && <>
          <SectionLabel>Browser connection</SectionLabel>
          <Group><Row first icon="desktop-outline" label="Pair a browser" description="Approve RGB payments on this phone" onPress={() => navigation.navigate('PhoneWallet')} /></Group>
        </>}
        {showSection(APP_LOCK_TERMS) && <>
        <SectionLabel>App lock</SectionLabel>
        <Group>
          {lock === null ? (
            <Row first icon="lock-closed-outline" label="App lock unavailable" description="Could not read the lock settings. Tap to retry." onPress={() => void refreshLock()} />
          ) : <>
            {(lock.biometricType || lock.biometricEnabled) && (
              <Row
                first
                icon={lock.biometricType === 'face' ? 'scan-outline' : lock.biometricType === 'iris' ? 'eye-outline' : 'finger-print'}
                iconColor={theme.colors.primary[500]}
                label={bioLabel}
                description={lock.biometricType ? `Unlock the wallet with ${bioLabel}` : 'Not available on this device'}
                right={
                  <Switch
                    accessibilityLabel={bioLabel}
                    value={lock.biometricEnabled}
                    disabled={lockBusy}
                    onValueChange={(on) => void toggleBiometric(on)}
                    trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
                  />
                }
              />
            )}
            {lock.pinEnabled ? <>
              <Row first={!lock.biometricType && !lock.biometricEnabled} icon="keypad-outline" label="Change PIN" description="Needs your current PIN" onPress={() => navigation.navigate('SecuritySetup', { mode: 'pin' })} />
              <Row icon="close-circle-outline" label="Turn off PIN" description={biometricUsable ? `Unlock with ${bioLabel} only` : 'Removes the app lock'} onPress={turnOffPin} />
            </> : (
              <Row first={!lock.biometricType && !lock.biometricEnabled} icon="keypad-outline" label="Set up PIN" description="A 6-digit code to unlock the wallet" onPress={() => navigation.navigate('SecuritySetup', { mode: 'pin' })} />
            )}
            {lockOn && (
              <Row icon="timer-outline" label="Auto-lock" description="After the app has been in the background" value={autoLockLabel(autoLockMinutes)} onPress={() => setActiveSheet('autoLock')} />
            )}
          </>}
        </Group>
        </>}

        {/* Security */}
        {showSection(BACKUP_TERMS) && <>
        <SectionLabel>Security</SectionLabel>
        <Group>
          <Row
            first
            icon="key-outline"
            iconColor={theme.colors.warning[500]}
            label="View recovery phrase"
            description="Your private words restore your wallet keys"
            value={isWalletUnlocked ? 'Unlocked' : 'Locked'}
            onPress={handleRecoverMnemonic}
          />
          {activeWallet?.id != null && showRgbDataBackup && <Row icon="cloud-upload-outline" label="RGB data backup"
            description="RGB assets need an encrypted data backup as well as your recovery phrase. Check the last backup, retry or export a copy."
            onPress={() => { Keyboard.dismiss(); setAccount('rgb-backup'); }} />}
        </Group>
        <Text style={styles.pageDescription}>Keep both your recovery phrase and any required account backups. A connected Lightning node has its own backup procedure.</Text>
        </>}

        {/* Preferences — display detail first: it shapes everything else. */}
        {showSection('display detail mode lite advanced simple view interface') && <>
          <SectionLabel>Interface detail</SectionLabel>
          <Group>
          <Row first icon="options-outline" label="Display detail" description="How much detail the app shows" value={disclosureLevel === 'lite' ? 'Simple' : 'Advanced'} onPress={() => setActiveSheet('display')} />
          </Group>
        </>}

        {showSection('preferences bitcoin balance unit sats satoshis btc denomination sound sounds payment currency fiat notifications language lingua italiano english espanol francais deutsch portugues crash reports bugs privacy') && <>
        <SectionLabel>Preferences</SectionLabel>
        <Group>

          <Row icon="language-outline" label="Language" description="App and Prismo voice" value={preference === 'system' ? t('System language') : (LANGUAGE_LABELS[preference as AppLanguage] ?? t('System language'))} onPress={() => setActiveSheet('language')} />
          <Row icon="logo-bitcoin" iconColor={theme.colors.warning[500]} label="Balance unit" description="Sats, BTC or local currency" value={denominationLabel[displayDenomination]} onPress={() => setActiveSheet('unit')} />
          {/* Theme picker intentionally omitted: the app is dark-only for now —
              screens import the static dark theme, so a Light/System toggle had
              no visible effect. Re-add once screens consume useAppTheme(). */}
          <Row
            icon="volume-high-outline"
            iconColor={theme.colors.accent[500]}
            label="Payment sounds"
            description="Play sounds for wallet actions"
            right={
              <Switch
                accessibilityLabel="Payment sounds"
                value={soundOn}
                onValueChange={handleSoundToggle}
                trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
              />
            }
          />
          <Row
            icon="notifications-outline"
            iconColor={theme.colors.primary[500]}
            label="Payment notifications"
            description="When a payment lands, even with the app closed"
            right={
              <Switch
                accessibilityLabel="Payment notifications"
                value={settings.transactionNotifications ?? true}
                onValueChange={toggleTransactionNotifications}
                trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
              />
            }
          />
          <Row icon="cash-outline" iconColor={theme.colors.success[500]} label="Currency" description="Used for fiat estimates" value={settings.currency} onPress={() => setActiveSheet('currency')} />
          {CRASH_REPORTING_AVAILABLE && <Row
            icon="bug-outline"
            label="Send crash reports"
            description="Crash details help us fix bugs. Never balances, addresses, keys or your recovery phrase."
            right={
              <Switch
                accessibilityLabel="Send crash reports"
                value={settings.crashReports ?? false}
                onValueChange={(on) => { dispatch(setCrashReports(on)); }}
                trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
              />
            }
          />}
        </Group>
        </>}

        {account === 'RGB' && activeWallet?.id != null && (
          <RgbAccountSettings walletId={activeWallet.id}
            allowNewPhoneSetup={feature.rgbOnDevice || hasSavedRgbData}
            node={{ connected: rgbNodeConnected(), alias: selectedNwcConnection?.alias, network: selectedNwcConnection?.network ?? protoNetworks.rln }}
            onOpenNode={() => feature.rgbNode || (nostrState.nwcConnections ?? []).length > 0
              ? navigation.navigate('RgbNode')
              : Alert.alert(t('RGB Lightning node'), t('Turn on RGB Lightning node in Settings → Labs to connect one.'))}
            onChanged={() => { refreshProtocolStatus(); setRgbRevision((r) => r + 1); void dispatch(loadBtcBalance()); }} />
        )}
        {account && account !== 'RGB' && activeWallet?.id != null && <AccountSettings account={account} walletId={activeWallet.id}
          network={account === 'BARK' ? protoNetworks.bark ?? currentBarkHost()?.network ?? 'mainnet' : protoNetworks[PROTOCOL_TO_NETWORK_TYPE[account]] ?? PROTOCOL_DEFAULT_NETWORK[PROTOCOL_TO_NETWORK_TYPE[account]]}
          connected={protocolStatus[account]}
          busy={!!protocolConnecting[account]} error={protocolErrors[account]}
          enabled={accountEnabled[account] ?? true}
          onEnabled={(on) => void setAccountEnabled(account, on)}
          onNetwork={() => account === 'BARK' ? pickBarkNetwork() : pickProtocolNetwork(account)}
          onReconnect={() => account === 'BARK' ? void changeBarkNetwork((protoNetworks.bark ?? currentBarkHost()?.network ?? 'mainnet') as 'mainnet' | 'signet') : changeProtocolNetwork(account, (protoNetworks[PROTOCOL_TO_NETWORK_TYPE[account]] ?? PROTOCOL_DEFAULT_NETWORK[PROTOCOL_TO_NETWORK_TYPE[account]]) as ProtocolNetwork)}
          onSave={patch => { if (account === 'ARKADE') changeProtocolNetwork(account, (protoNetworks.arkade ?? 'signet') as ProtocolNetwork, patch); }}
        />}

        {feature.lsp && showSection(WALLET_TOOL_TERMS) && <>
          <SectionLabel>Wallet tools</SectionLabel>
          <Group><Row first icon="git-branch-outline" label="Open a Lightning channel" description="Add inbound or outbound liquidity" onPress={() => navigation.navigate('LSP')} /></Group>
        </>}

        {/* Remove from this device */}
        {page === 'advanced' && !account && __DEV__ && <>
          <SectionLabel>Developer previews</SectionLabel>
          <Group>
            {__DEV__ && <Row icon="receipt-outline" label="Activity & Receive review" description="Search, periods and incoming payment states" onPress={() => navigation.navigate('WalletFlowsReview')} />}
            {__DEV__ && <Row icon="flask-outline" label="Wallet review" description="Backup, balance and payment examples" onPress={() => navigation.navigate('WalletReview')} />}
            {__DEV__ && <Row icon="color-palette-outline" label="Component preview" description="Review shared mobile components" onPress={() => navigation.navigate('DesignSystem')} />}
          </Group>
        </>}

        {showSection(LABS_TERMS) && <>
        <SectionLabel>Labs</SectionLabel>
        <Group>
          {LABS_FEATURES.map((feature, idx) => (
            <Row
              key={feature}
              first={idx === 0}
              icon="flask-outline"
              label={LABS_COPY[feature].label}
              description={LABS_COPY[feature].description}
              right={
                <Switch
                  accessibilityLabel={t(LABS_COPY[feature].label)}
                  value={isFeatureOn(feature, settings.labs)}
                  onValueChange={(enabled) => { dispatch(setLabsFeature({ feature, enabled })); }}
                  trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }}
                />
              }
            />
          ))}
        </Group>
        {CHANNEL === 'dev' && <Text style={styles.pageDescription}>{t('Development build: every feature starts on.')}</Text>}
        </>}

        {showSection('danger remove delete wallet') && <>
        <SectionLabel tone="danger">Remove from this device</SectionLabel>
        <Group>
          <TouchableOpacity activeOpacity={0.7} onPress={handleRemoveWallet}>
            <View style={styles.row}>
              <View style={[styles.rowIcon, { backgroundColor: theme.colors.error[500] + '1A' }]}>
                <Ionicons name="trash-outline" size={18} color={theme.colors.error[500]} />
              </View>
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: theme.colors.error[500] }]}>Remove Wallet</Text>
                <Text style={styles.rowDescription}>Requires your backup to restore later</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.error[500]} />
            </View>
          </TouchableOpacity>
        </Group>
        </>}

        <View style={{ height: theme.spacing[10] }} />
      </ScrollView>

      {/* Settings selectors */}
      <OptionSheet visible={activeSheet === 'language'} title={t('Language')}
        options={[{ id: 'system', label: t('System language') }, ...LANGUAGE_OPTIONS]}
        selectedId={preference} onSelect={id => { dispatch(setLanguage(id)); setActiveSheet(null); }} onClose={() => setActiveSheet(null)} />
      <OptionSheet
        visible={activeSheet === 'unit'}
        title="Balance unit"
        options={unitOptions}
        selectedId={displayDenomination}
        onSelect={(id) => dispatch(setUnitPreference(id as DisplayDenomination))}
        onClose={() => setActiveSheet(null)}
      />
      <OptionSheet
        visible={activeSheet === 'currency'}
        title="Currency"
        options={currencyOptions}
        selectedId={settings.currency}
        onSelect={(id) => dispatch(setCurrency(id))}
        onClose={() => setActiveSheet(null)}
      />
      <OptionSheet
        visible={activeSheet === 'autoLock'}
        title="Auto-lock"
        options={autoLockOptions}
        selectedId={String(autoLockMinutes)}
        onSelect={(id) => dispatch(setAutoLockTimeout(Number(id)))}
        onClose={() => setActiveSheet(null)}
      />
      <OptionSheet
        visible={activeSheet === 'display'}
        title="Display detail"
        options={displayModeOptions}
        selectedId={disclosureLevel}
        onSelect={(id) => dispatch(setDisclosureLevel(id as any))}
        onClose={() => setActiveSheet(null)}
      />
      <OptionSheet
        visible={networkPicker === 'BARK'}
        title="Bark network"
        options={[
          { id: 'mainnet', label: 'Mainnet', description: 'Real bitcoin' },
          { id: 'signet', label: 'Signet', description: 'Test bitcoin. Each network keeps a separate balance.' },
        ]}
        selectedId={protoNetworks.bark ?? currentBarkHost()?.network ?? 'mainnet'}
        onSelect={id => {
          const network = id as 'mainnet' | 'signet';
          const current = protoNetworks.bark ?? currentBarkHost()?.network;
          if (network !== current || !protocolStatus.BARK) void changeBarkNetwork(network);
        }}
        onClose={() => setNetworkPicker(null)}
      />
      {(['RGB', 'SPARK', 'ARKADE'] as WalletProtocol[]).map(proto => (
        <OptionSheet
          key={proto}
          visible={networkPicker === proto}
          title={`${({ RGB: 'RGB Lightning node', SPARK: 'Spark', ARKADE: 'Arkade' } as Record<string, string>)[proto] ?? proto} network`}
          options={(PROTOCOL_SUPPORTED_NETWORKS[proto] as ProtocolNetwork[]).map(n => ({ id: n, label: NETWORK_LABEL[n] ?? n }))}
          selectedId={(protoNetworks[PROTOCOL_TO_NETWORK_TYPE[proto]] ?? PROTOCOL_DEFAULT_NETWORK[PROTOCOL_TO_NETWORK_TYPE[proto]]) as ProtocolNetwork}
          onSelect={id => {
            const next = id as ProtocolNetwork;
            const type = PROTOCOL_TO_NETWORK_TYPE[proto];
            const current = (protoNetworks[type] ?? PROTOCOL_DEFAULT_NETWORK[type]) as ProtocolNetwork;
            if (next !== current || !protocolStatus[proto]) changeProtocolNetwork(proto, next);
          }}
          onClose={() => setNetworkPicker(null)}
        />
      ))}
      <RevealMnemonicModal
        visible={showRevealModal}
        mnemonic={revealedMnemonic}
        onClose={closeRevealModal}
      />
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  clearSearch: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pageDescription: { color: theme.colors.text.secondary, fontSize: theme.typography.fontSize.sm, paddingTop: theme.spacing[4], lineHeight: 21 },
  container: {
    flex: 1,
    backgroundColor: theme.colors.background.secondary,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[2],
  },
  searchInput: {
    marginTop: theme.spacing[2],
    marginBottom: theme.spacing[3],
  },
  searchEmpty: {
    alignItems: 'center',
    paddingVertical: theme.spacing[8],
    paddingHorizontal: theme.spacing[4],
  },
  searchEmptyTitle: {
    marginTop: theme.spacing[2],
    fontSize: theme.typography.fontSize.base,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  searchEmptyText: {
    marginTop: theme.spacing[1],
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.tertiary,
    textAlign: 'center',
  },
  sectionLabel: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '700',
    color: theme.colors.text.tertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: theme.spacing[5],
    marginBottom: theme.spacing[2],
    marginLeft: theme.spacing[1],
  },
  group: {
    backgroundColor: theme.colors.surface.primary,
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[2],
    minHeight: 52,
  },
  accountsPanel: {
    marginTop: theme.spacing[3], borderRadius: theme.borderRadius.md, overflow: 'hidden',
    borderWidth: 1, borderColor: theme.colors.border.light, backgroundColor: theme.colors.surface.primary,
  },
  accountsToggle: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2], minHeight: 44, paddingHorizontal: theme.spacing[3], paddingVertical: theme.spacing[1] },
  accountMarks: { flexDirection: 'row', alignItems: 'center' },
  accountMark: { alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 10, marginLeft: -2 },
  accountSearchHeading: { marginHorizontal: theme.spacing[3], marginVertical: theme.spacing[2], fontSize: theme.typography.fontSize.sm, fontWeight: '600', color: theme.colors.text.primary },
  accountCard: {
    flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2],
    minHeight: 44, paddingHorizontal: theme.spacing[3], paddingVertical: theme.spacing[1],
    borderTopColor: theme.colors.border.light, borderTopWidth: StyleSheet.hairlineWidth,
  },
  accountIcon: { width: 24, height: 24, borderRadius: theme.borderRadius.base, alignItems: 'center', justifyContent: 'center' },
  accountStatus: { fontSize: theme.typography.fontSize.xs, fontWeight: '600', flexShrink: 1 },
  quickAccountGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing[2],
    marginBottom: theme.spacing[3],
  },
  quickAccountPill: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: theme.colors.surface.primary,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    padding: theme.spacing[2.5],
    gap: theme.spacing[2],
  },
  quickAccountHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
  },
  quickAccountName: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  quickAccountDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  quickAccountFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[1.5],
  },
  quickAccountNetBadge: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
    flexShrink: 1,
  },
  quickAccountNetText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '600',
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border.light,
  },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: theme.borderRadius.base,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
  },
  rowLabel: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  rowDescription: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.tertiary,
    marginTop: 2,
  },
  rowRight: {
    maxWidth: '35%',
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
  },
  rowValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    flexShrink: 1,
    textAlign: 'right',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 3,
    borderRadius: theme.borderRadius.full,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  nostrContent: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border.light,
  },
  nwcRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: theme.spacing[4],
    paddingTop: theme.spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border.light,
    gap: theme.spacing[3],
  },
  nodeUrlBlock: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border.light,
    paddingTop: theme.spacing[3],
  },
  urlButtons: {
    flexDirection: 'row',
    gap: theme.spacing[2],
  },
  urlView: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: theme.spacing[2],
    gap: theme.spacing[2],
  },
  urlText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },
  editChip: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.primary[50],
  },
  editChipText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },
});
