// screens/WalletSetupScreen.tsx
import React, { useState, useRef, useCallback, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  Alert,
  TouchableOpacity,
  Animated,
  Easing,
  StatusBar,
  useWindowDimensions,
  Keyboard,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { useAppDispatch } from '../store/hooks';
import { BackupWordCheck, backupWordsMatch } from '../components/BackupWordCheck';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { createNewWallet, setInitialized, setUnlocked } from '../store/slices/walletSlice';
import { setDisclosureLevel } from '../store/slices/settingsSlice';
import type { DisclosureLevel } from '@kaleidoswap/wallet-engine';
import { prismoText } from '../localization/prismo';
import { theme } from '../theme';
import { NetworkConfig } from '../services/DatabaseService';
import { PROTOCOL_DEFAULT_NETWORK } from '../services/protocols/networkConfig';
import { SETUP_ACCOUNTS, DEFAULT_ACCOUNTS, hasAnyAccount, saveAccountPreferences, walletNetworksFor, type AccountChoice } from '../services/protocols/accountChoices';

// New wallets start on the default networks; on a test build those hold test bitcoin.
const TEST_BUILD = PROTOCOL_DEFAULT_NETWORK.spark !== 'mainnet' || PROTOCOL_DEFAULT_NETWORK.arkade !== 'mainnet';
import { Button, Card, Input, ScreenHeader } from '../components';
import { revealStartup } from '../components/brand/StartupCover';
import { NetworkIcon } from '../components/NetworkIcon';
import { AlertBanner } from '@kaleidorg/kaleido-ui/native';
import { NWCClient, parseNwcUri } from '../services/nwc/NWCExternalClient';
import { copySensitive } from '../utils/sensitiveClipboard';
import { useScreenCaptureProtection } from '../hooks/useScreenCaptureProtection';
import {
  connectionIdForUri,
  deriveNwcCapabilities,
  friendlyNwcError,
  loadActiveNwcCredential,
  removeNwcCredential,
  saveAndSelectNwcCredential,
} from '../services/nwc/connectionStore';
import { upsertNwcConnection } from '../store/slices/nostrSlice';
import { useFeature } from '../hooks/useFeature';

interface Props {
  navigation: any;
}

type SetupStep = 'welcome' | 'rln' | 'networks' | 'creating' | 'backup' | 'confirmBackup' ;;

export default function WalletSetupScreen({ navigation }: Props) {
  // The RGB node step (NWC) only where the build ships it and Labs has it on.
  const rgbNodeStep = useFeature('rgbNode');
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Small phones drop the decorative step icon so the step's own content stays above the footer.
  const compact = windowHeight - insets.top - insets.bottom < 700;
  const dispatch = useAppDispatch();
  const [step, setStep] = useState<SetupStep>('welcome');
  // No screenshots / recordings while the new recovery phrase is on screen.
  useScreenCaptureProtection(step === 'backup' || step === 'confirmBackup');
  const [name, setName] = useState('My wallet');
  const [createdWalletId, setCreatedWalletId] = useState<number | null>(null);
  const [generatedMnemonic, setGeneratedMnemonic] = useState<string>('');
  const [backupAnswers, setBackupAnswers] = useState(['', '', '']);
  const backupConfirmed = backupWordsMatch(generatedMnemonic, backupAnswers);
  const [mnemonicCopied, setMnemonicCopied] = useState(false);

  // Disclosure level chosen at creation (default 'lite', reversible in Settings).
  const [mode, setMode] = useState<DisclosureLevel>('lite');

  const [accounts, setAccounts] = useState<AccountChoice>(DEFAULT_ACCOUNTS);
  // Connecting a Lightning node is the one path that picks its accounts by hand.
  const choosesAccounts = mode === 'advanced' && rgbNodeStep;

  // RLN (RGB Lightning Node) over NWC — paste/scan a connection string to drive a
  // remote node. Optional: the user can skip and add it later in Settings.
  const [nwcUri, setNwcUri] = useState('');
  const [rlnConnected, setRlnConnected] = useState(false);
  /** The network the connected node reports, saved with its connection. */
  const [rlnNetwork, setRlnNetwork] = useState('regtest');
  const [rlnConnecting, setRlnConnecting] = useState(false);
  const [rlnError, setRlnError] = useState('');
  const [showScanner, setShowScanner] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  // Animation values
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const slideAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  // Only the latest transition may change the step; buttons wait until it lands.
  const transitionId = useRef(0);
  const [transitioning, setTransitioning] = useState(false);
  const creatingRef = useRef(false);

  const animateTransition = useCallback((nextStep: SetupStep) => {
    const id = ++transitionId.current;
    setTransitioning(true);
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: -30,
        duration: 200,
        useNativeDriver: true,
      })
    ]).start(() => {
      if (id !== transitionId.current) return;
      setStep(nextStep);
      slideAnim.setValue(30);
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        })
      ]).start(() => {
        if (id === transitionId.current) setTransitioning(false);
      });
    });
  }, [fadeAnim, slideAnim]);

  /** Show a step at once, cancelling any transition still running. */
  const showStep = useCallback((nextStep: SetupStep) => {
    transitionId.current++;
    fadeAnim.stopAnimation();
    slideAnim.stopAnimation();
    fadeAnim.setValue(1);
    slideAnim.setValue(0);
    setTransitioning(false);
    setStep(nextStep);
  }, [fadeAnim, slideAnim]);

  useEffect(() => {
    if (step !== 'creating') return;
    spinAnim.setValue(0);
    const loop = Animated.loop(Animated.timing(spinAnim, {
      toValue: 1,
      duration: 1200,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    loop.start();
    return () => loop.stop();
  }, [step, spinAnim]);

  const animateSuccess = useCallback(() => {
    scaleAnim.setValue(0);
    Animated.spring(scaleAnim, {
      toValue: 1,
      friction: 6,
      tension: 50,
      useNativeDriver: true,
    }).start();
  }, [scaleAnim]);

  const handleNext = () => {
    Keyboard.dismiss();
    if (transitioning) return;

    if (step === 'welcome') {
      if (!name.trim()) {
        Alert.alert('Wallet name required', 'Please give your wallet a name to continue.');
        return;
      }
      dispatch(setDisclosureLevel('lite'));
      setMode('lite');
      // The standard wallet starts with the default accounts; they can be changed
      // in Settings. Only the node path stops to choose them.
      void handleCreate();
    } else if (step === 'networks') {
      if (!hasAnyAccount(accounts, rlnConnected)) {
        Alert.alert('Choose an account', 'Turn on at least one account to receive and send payments.');
        return;
      }
      handleCreate();
    }
  };

  const proceedAfterRln = () => animateTransition('networks');

  const handleConnectRln = async () => {
    Keyboard.dismiss();
    const uri = nwcUri.trim();
    setRlnError('');
    try {
      parseNwcUri(uri); // validate shape before hitting the network
    } catch (e) {
      setRlnError(e instanceof Error ? e.message : 'Invalid connection string');
      return;
    }
    setRlnConnecting(true);
    let client: NWCClient | null = null;
    try {
      client = new NWCClient(uri, { timeoutMs: 20_000 });
      const info = await client.getInfo(); // live connection test
      let isRln = (info.methods ?? []).some((method) => method.startsWith('rln_'));
      if (!isRln) {
        try {
          isRln = !!(await client.rlnNodeInfo());
        } catch {
          // A normal NIP-47 Lightning wallet is valid too.
        }
      }
      const parsed = parseNwcUri(uri);
      const id = connectionIdForUri(uri);
      const type = isRln ? 'rln' : 'ln';
      const capabilities = deriveNwcCapabilities(info.methods ?? [], isRln);
      await saveAndSelectNwcCredential(id, uri);
      dispatch(upsertNwcConnection({
        id,
        walletPubkey: parsed.walletPubkey,
        alias: info.alias,
        network: info.network || 'unknown',
        type,
        capabilities,
        relays: parsed.relays,
        lastConnectedAt: Date.now(),
      }));
      setRlnNetwork(info.network || 'regtest');
      setRlnConnected(true);
      proceedAfterRln();
    } catch (e) {
      setRlnError(friendlyNwcError(e));
    } finally {
      client?.close();
      setRlnConnecting(false);
    }
  };

  const handleSkipRln = async () => {
    Keyboard.dismiss();
    setRlnConnected(false);
    // Drop a setup-time active credential so skipping cannot reuse a stale node.
    const active = await loadActiveNwcCredential();
    if (active.id) await removeNwcCredential(active.id).catch(() => undefined);
    proceedAfterRln();
  };

  const handleOpenScanner = async () => {
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        setRlnError('Camera permission is required to scan the QR code');
        return;
      }
    }
    setRlnError('');
    setShowScanner(true);
  };

  const handleScanned = (data: string) => {
    setShowScanner(false);
    setNwcUri(data.trim());
  };

  const handleBack = () => {
    Keyboard.dismiss();
    if (step === 'networks') {
      animateTransition(mode === 'advanced' && rgbNodeStep ? 'rln' : 'welcome');
    } else if (step === 'rln') {
      animateTransition('welcome');
    } else if (step === 'backup') {
      animateTransition(choosesAccounts ? 'networks' : 'welcome');
    } else if (step === 'confirmBackup') {
      animateTransition('backup');
    } else if (step === 'welcome') {
      navigation.goBack();
    }
  };

  const handleCreate = async () => {
    if (generatedMnemonic) { animateTransition('backup'); return; }
    setBackupAnswers(['', '', '']);
    try {
      // Generate mnemonic (12 words default via @scure/bip39)
      const { generateMnemonic } = require('@scure/bip39');
      const { wordlist } = require('@scure/bip39/wordlists/english');
      const mnemonic = generateMnemonic(wordlist, 128);
      
      setGeneratedMnemonic(mnemonic);
      
      // Show backup screen first
      animateTransition('backup');
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to generate wallet');
    }
  };

  const handleProceedWithBackup = () => {
    setBackupAnswers(['', '', '']);
    animateTransition('confirmBackup');
  };

  const finalizeWalletCreation = async (fallbackStep: SetupStep) => {
    if (creatingRef.current || transitioning) return;

    creatingRef.current = true;
    Keyboard.dismiss();
    setBackupAnswers(['', '', '']);
    animateTransition('creating');

    try {
      const selectedNetworks: Omit<NetworkConfig, 'id' | 'wallet_id'>[] = walletNetworksFor(accounts);
      // Before the first connect: an account left out (Bark, RGB on this phone) must never start.
      await saveAccountPreferences(generatedMnemonic, accounts);
      // RLN is reached over NWC: enable it only when the user connected a node.
      // The NwcRgbAdapter reads the connection string from SecureStore.
      if (rlnConnected) {
        selectedNetworks.push({
          type: 'rln',
          enabled: true,
          config: JSON.stringify({ via: 'nwc', network: rlnNetwork })
        });
      }

      const resultAction = await dispatch(createNewWallet({
        name,
        mnemonic: generatedMnemonic,
        networks: selectedNetworks
      }));

      if (createNewWallet.fulfilled.match(resultAction)) {
        const wallet = resultAction.payload;
        if (wallet) {
          setCreatedWalletId(wallet.id || null);
          if (wallet.id != null && backupConfirmed) {
            void AsyncStorage.setItem(`rate:seed-backed-up:${wallet.id}`, '1').catch(() => {});
          }
          dispatch(setInitialized(true));
          dispatch(setUnlocked(true));

          navigation.replace('SecuritySetup', { walletId: wallet.id, isInitialSetup: true });
          animateSuccess();
          return;
        }
      }
      throw new Error((resultAction as any).payload || 'Failed to create wallet');
    } catch (error: any) {
      creatingRef.current = false;
      Alert.alert('Error', error.message || 'Failed to create wallet');
      animateTransition(fallbackStep);
    }
  };

  const handleConfirmBackup = async () => {
    if (creatingRef.current || transitioning) return;
    if (!backupConfirmed) {
      Alert.alert(
        'Backup Required', 
        'The words do not match yet. Check your saved recovery phrase and try again.'
      );
      return;
    }
    await finalizeWalletCreation('confirmBackup');
  };

  const handleBackUpLater = () => {
    void finalizeWalletCreation('backup');
  };

  const renderStepIndicator = () => {
    const steps: SetupStep[] = choosesAccounts
      ? ['welcome', 'rln', 'networks', 'backup', 'confirmBackup']
      : ['welcome', 'backup', 'confirmBackup'];
    const labels: Record<SetupStep, string> = {
      welcome: 'Start', rln: 'Lightning', networks: 'Accounts',
      backup: 'Backup', confirmBackup: 'Verify', creating: '',
    };
    const currentIdx = steps.indexOf(step);

    if (step === 'creating') return null;

    // Five steps at 60px lines overflow a phone: shrink the lines to fit.
    const lineWidth = Math.max(12, Math.min(60, (windowWidth - 48 - steps.length * 24) / (steps.length - 1) - 16));

    return (
      <View style={styles.stepIndicatorContainer}>
        <View style={styles.stepTrackRow}>
          {steps.map((s, idx) => (
            <React.Fragment key={s}>
              <View style={[
                styles.stepDot,
                idx <= currentIdx ? styles.stepDotActive : styles.stepDotInactive
              ]}>
                {idx < currentIdx ? (
                  <Ionicons name="checkmark" size={12} color={theme.colors.text.inverse} />
                ) : (
                  <Text style={[styles.stepDotNum, idx === currentIdx && styles.stepDotNumActive]}>
                    {idx + 1}
                  </Text>
                )}
              </View>
              {idx < steps.length - 1 && (
                <View style={[
                  styles.stepLine,
                  { width: lineWidth },
                  idx < currentIdx ? styles.stepLineActive : styles.stepLineInactive
                ]} />
              )}
            </React.Fragment>
          ))}
        </View>
        <Text style={styles.stepDotLabel}>
          {labels[step]} · {currentIdx + 1}/{steps.length}
        </Text>
      </View>
    );
  };

  const renderWelcomeStep = () => (
    <ScrollView
      style={styles.stepContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="none"
      contentContainerStyle={styles.scrollContent}
    >
      {!compact && (
        <View style={styles.iconHeader}>
          <View style={styles.welcomeIconContainer}>
            <Ionicons name="wallet" size={32} color={theme.colors.primary[500]} />
          </View>
        </View>
      )}

      <Text style={styles.stepTitle}>{prismoText('Create your wallet')}</Text>
      <Text style={styles.stepDescription}>
        Name your wallet, save your recovery phrase, and you’re ready to receive bitcoin.
      </Text>

      <View style={styles.inputWrapper}>
        <Input
          label="Wallet name"
          value={name}
          onChangeText={setName}
          placeholder="e.g. My Lightning Wallet"
          returnKeyType="done"
          onSubmitEditing={handleNext}
          autoCapitalize="words"
          autoCorrect={false}
          variant="outlined"
          size="lg"
        />
      </View>

      <Text style={styles.welcomeTipText}>
        Your wallet can send and receive bitcoin as soon as it’s created.
        {rgbNodeStep && ' You can connect a Lightning node later in Settings.'}
        {TEST_BUILD ? '\n\nThis version uses test networks: anything you receive is test bitcoin with no real value.' : ''}
      </Text>
      {rgbNodeStep && <TouchableOpacity
        style={styles.skipButton}
        accessibilityRole="button"
        onPress={() => {
          if (transitioning) return;
          if (!name.trim()) {
            Alert.alert('Wallet name required', 'Give your wallet a name before continuing.');
            return;
          }
          setMode('advanced');
          dispatch(setDisclosureLevel('advanced'));
          animateTransition('rln');
        }}
      >
        <Text style={styles.skipButtonText}>{prismoText('Connect a Lightning node')}</Text>
      </TouchableOpacity>}
      <TouchableOpacity
        style={styles.skipButton}
        accessibilityRole="button"
        accessibilityLabel="Restore an existing wallet from its recovery phrase"
        onPress={() => navigation.navigate('WalletRestore')}
      >
        <Text style={[styles.skipButtonText, { color: theme.colors.primary[500] }]}>{prismoText('I already have a wallet · Restore')}</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const renderNetworksStep = () => (
    <ScrollView
      style={styles.stepContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="none"
      contentContainerStyle={styles.scrollContent}
    >
      {!compact && (
        <View style={styles.iconHeader}>
          <View style={[styles.welcomeIconContainer, { backgroundColor: theme.colors.surface.elevated }]}>
            <Ionicons name="git-network" size={32} color={theme.colors.primary[500]} />
          </View>
        </View>
      )}

      <Text style={styles.stepTitle}>{prismoText('Choose accounts')}</Text>
      <Text style={styles.stepDescription}>
        Pick the layers this wallet uses. You can turn them on or off anytime in Settings.
      </Text>

      <Card style={styles.networkCard}>
        {SETUP_ACCOUNTS.map((item, i) => {
          const on = accounts[item.key];
          const toggle = (v: boolean) => setAccounts(prev => ({ ...prev, [item.key]: v }));
          return (
            <View key={item.key}>
              {i > 0 && <View style={styles.divider} />}
              <TouchableOpacity style={styles.networkItem} onPress={() => toggle(!on)} activeOpacity={0.7}
                accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={item.name}>
                <View style={styles.networkInfo}>
                  <View style={[styles.iconContainer, { backgroundColor: theme.colors.surface.secondary }]}>
                    <NetworkIcon network={item.icon} size={24} />
                  </View>
                  <View style={styles.networkTextContainer}>
                    <Text style={styles.networkName}>{item.name}</Text>
                    <Text style={styles.networkDesc}>{item.desc}</Text>
                  </View>
                </View>
                <Switch
                  value={on}
                  onValueChange={toggle}
                  trackColor={{ false: theme.colors.gray[300], true: theme.colors.primary[400] }}
                  thumbColor={on ? theme.colors.primary[500] : theme.colors.gray[100]}
                />
              </TouchableOpacity>
            </View>
          );
        })}
      </Card>
      {rlnConnected && <Text style={styles.stepDescription}>Your RGB node is connected too: it is the RGB account while it’s online.</Text>}
    </ScrollView>
  );

  const renderRlnStep = () => (
    <ScrollView
      style={styles.stepContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="none"
      contentContainerStyle={styles.scrollContent}
    >
      {!compact && (
        <View style={styles.iconHeader}>
          <View style={[styles.welcomeIconContainer, { backgroundColor: theme.colors.surface.elevated }]}>
            <NetworkIcon network="rgb" size={32} />
          </View>
        </View>
      )}

      <Text style={styles.stepTitle}>{prismoText('Lightning wallet')}</Text>
      <Text style={styles.stepDescription}>
        Connect any Lightning wallet over Nostr Wallet Connect. Compatible RGB Lightning
        nodes also unlock RGB assets and channel management.
      </Text>

      <View style={styles.experimentalBadge}>
        <Ionicons name="shield-checkmark-outline" size={14} color={theme.colors.warning[600]} />
        <Text style={styles.experimentalText}>Permissions are detected automatically</Text>
      </View>

      <View style={styles.inputWrapper}>
        <Input
          label="NWC connection string"
          value={nwcUri}
          onChangeText={(t) => { setNwcUri(t); if (rlnError) setRlnError(''); }}
          placeholder="nostr+walletconnect://..."
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          editable={!rlnConnecting}
          variant="outlined"
        />
      </View>

      <TouchableOpacity style={styles.scanButton} onPress={handleOpenScanner} disabled={rlnConnecting}>
        <Ionicons name="qr-code-outline" size={18} color={theme.colors.primary[500]} />
        <Text style={styles.scanButtonText}>Scan QR code</Text>
      </TouchableOpacity>

      {!!rlnError && (
        <AlertBanner variant="error" style={styles.rlnErrorBox}>
          <Ionicons name="alert-circle" size={20} color={theme.colors.error[500]} />
          <Text style={styles.rlnErrorText}>{rlnError}</Text>
        </AlertBanner>
      )}

      <View style={styles.tipContainer}>
        <View style={styles.tipIcon}>
          <Ionicons name="bulb-outline" size={18} color={theme.colors.info[500]} />
        </View>
        <Text style={styles.tipText}>
          Get a connection string from your Lightning wallet, KaleidoSwap desktop app, or self-hosted node.
        </Text>
      </View>
    </ScrollView>
  );

  const renderCreatingStep = () => (
    <View style={styles.centerContent}>
      <View style={styles.loadingContainer}>
        <Animated.View style={[styles.loadingRing, styles.loadingRing1, {
          transform: [{ rotate: spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
        }]} />
        <Animated.View style={[styles.loadingRing, styles.loadingRing2, {
          transform: [{ rotate: spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] }) }],
        }]} />
        <View style={styles.loadingIcon}>
          <Ionicons name="wallet" size={36} color={theme.colors.primary[500]} />
        </View>
      </View>
      <Text style={styles.creatingTitle}>Creating Your Wallet</Text>
      <Text style={styles.creatingDesc}>Setting up your secure environment...</Text>
    </View>
  );

  const renderBackupStep = () => {
    const words = generatedMnemonic.split(' ');

    return (
      <ScrollView
        style={styles.stepContent}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >

        <Text style={styles.stepTitle}>{prismoText('Back up your recovery phrase')}</Text>
        <Text style={styles.stepDescription}>
          Write down these 12 words in order. You'll need them to restore your wallet if you lose access.
        </Text>

        <Card style={styles.mnemonicCard}>
          <View style={styles.mnemonicGrid}>
            {words.map((word, index) => (
              <View key={index} style={styles.mnemonicItem}>
                <Text style={styles.mnemonicNumber}>{index + 1}.</Text>
                <Text style={styles.mnemonicWord}>{word}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={styles.copyButton}
            onPress={() => {
              copySensitive(generatedMnemonic);
              setMnemonicCopied(true);
              Alert.alert('Copied!', 'Recovery phrase copied. Store it safely; the clipboard will be cleared in 60 seconds.');
            }}
          >
            <Ionicons 
              name={mnemonicCopied ? 'checkmark-circle' : 'copy-outline'} 
              size={18} 
              color={mnemonicCopied ? theme.colors.success[500] : theme.colors.primary[500]} 
            />
            <Text style={[styles.copyButtonText, mnemonicCopied && styles.copyButtonTextSuccess]}>
              {mnemonicCopied ? 'Copied' : 'Copy to clipboard'}
            </Text>
          </TouchableOpacity>
        </Card>

        <View style={styles.warningBox}>
          <Ionicons name="warning" size={20} color={theme.colors.warning[600]} />
          <Text style={styles.warningText}>
            Never share your recovery phrase. Anyone with these words can access your funds.
          </Text>
        </View>

        <View style={styles.tipContainer}>
          <View style={styles.tipIcon}>
            <Ionicons name="bulb-outline" size={18} color={theme.colors.info[500]} />
          </View>
          <Text style={styles.tipText}>
            Tip: Write these words on paper and store them in a safe place. Don't save them digitally.
          </Text>
        </View>
      </ScrollView>
    );
  };

  const renderConfirmBackupStep = () => (
    <ScrollView
      style={styles.stepContent}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {!compact && (
        <View style={styles.iconHeader}>
          <View style={[styles.welcomeIconContainer, { backgroundColor: theme.colors.surface.elevated }]}>
            <Ionicons name="checkbox-outline" size={32} color={theme.colors.success[500]} />
          </View>
        </View>
      )}

      <Text style={styles.stepTitle}>{prismoText('Check your backup')}</Text>
      <Card style={styles.confirmCard}>
        <BackupWordCheck answers={backupAnswers} onChange={setBackupAnswers} />
      </Card>
      <Text accessibilityLiveRegion="polite" style={styles.stepDescription}>
        {backupConfirmed ? 'All three words match. Your backup is checked.' : backupAnswers.every(a => a.trim()) ? 'The words do not match yet. Check your saved copy.' : 'You can go back to review your phrase.'}
      </Text>

      <AlertBanner variant="warning" style={styles.reminderBox}>
        <Ionicons name="information-circle" size={24} color={theme.colors.warning[500]} />
        <View style={styles.reminderContent}>
          <Text style={styles.reminderTitle}>Important Reminder</Text>
          <Text style={styles.reminderText}>
            • Your recovery phrase restores your wallet keys{'\n'}
            • KaleidoSwap cannot recover your wallet if you lose this phrase{'\n'}
            • RGB assets also need their encrypted data backup; manage it in Security & backup
          </Text>
        </View>
      </AlertBanner>
    </ScrollView>
  );

  const getButtonTitle = () => {
    if (step === 'welcome') return 'Continue';
    if (step === 'networks') return 'Create wallet';
    if (step === 'backup') return 'I\'ve backed it up';
    if (step === 'confirmBackup') return 'Create wallet';
    return '';
  };

  return (
    <View style={styles.container} onLayout={() => { requestAnimationFrame(() => revealStartup()); }}>
      <StatusBar barStyle="light-content" />
      <ScreenHeader
        title="New Wallet"
        // The first step is the app's entry point: there is nothing to go back to.
        showBack={step === 'welcome' ? navigation.canGoBack() : step !== 'creating'}
        onBack={handleBack}
      />
      {step !== 'creating' ? renderStepIndicator() : null}

      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 20}
      >
        <Animated.View
          style={[
            styles.contentContainer,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <View style={styles.animatedContent}>
            {step === 'welcome' && renderWelcomeStep()}
            {step === 'rln' && renderRlnStep()}
            {step === 'networks' && renderNetworksStep()}
            {step === 'backup' && renderBackupStep()}
            {step === 'confirmBackup' && renderConfirmBackupStep()}
            {step === 'creating' && renderCreatingStep()}
          </View>
        </Animated.View>

        {(step === 'welcome' || step === 'networks' || step === 'backup' || step === 'confirmBackup') && (
          <View style={styles.footer}>
            <Button
              title={getButtonTitle()}
              onPress={
                step === 'backup' ? handleProceedWithBackup :
                step === 'confirmBackup' ? handleConfirmBackup :
                handleNext
              }
              disabled={transitioning || (step === 'confirmBackup' && !backupConfirmed)}
              style={styles.nextButton}
            />
            {step === 'backup' && mode === 'lite' && (
              <TouchableOpacity
                style={styles.skipButton}
                accessibilityRole="button"
                accessibilityLabel="Back up recovery phrase later"
                onPress={handleBackUpLater}
                disabled={transitioning}
              >
                <Text style={styles.skipButtonText}>Back up later</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {step === 'rln' && (
          <View style={styles.footer}>
            <Button
              title={rlnConnecting ? 'Connecting…' : 'Connect'}
              onPress={handleConnectRln}
              disabled={transitioning || rlnConnecting || !nwcUri.trim()}
              loading={rlnConnecting}
              style={styles.nextButton}
            />
            <TouchableOpacity
              style={styles.skipButton}
              onPress={handleSkipRln}
              disabled={transitioning || rlnConnecting}
            >
              <Text style={styles.skipButtonText}>Skip for now</Text>
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>

      {showScanner && (
        <View style={styles.scannerOverlay}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => handleScanned(data)}
          />
          <SafeAreaView style={styles.scannerControls}>
            <Text style={styles.scannerHint}>Scan the NWC connection QR code</Text>
            <TouchableOpacity style={styles.scannerClose} onPress={() => setShowScanner(false)}>
              <Ionicons name="close" size={24} color="white" />
              <Text style={styles.scannerCloseText}>Cancel</Text>
            </TouchableOpacity>
          </SafeAreaView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background.primary,
  },
  headerGradient: {
    paddingBottom: theme.spacing[6],
  },
  safeArea: {
    marginBottom: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing[5],
    paddingVertical: theme.spacing[3],
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: theme.borderRadius.full,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: '600',
    color: 'white',
  },
  placeholder: {
    width: 40,
  },
  stepIndicatorContainer: {
    alignItems: 'center',
    paddingTop: theme.spacing[2],
    paddingBottom: theme.spacing[3],
    gap: theme.spacing[1.5],
    backgroundColor: theme.colors.background.primary,
  },
  stepTrackRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.colors.border.medium,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: {
    backgroundColor: theme.colors.primary[500],
    borderColor: theme.colors.primary[500],
  },
  stepDotInactive: {
    backgroundColor: theme.colors.surface.secondary,
  },
  stepDotNum: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.tertiary,
  },
  stepDotNumActive: {
    color: theme.colors.text.inverse,
  },
  stepDotLabel: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.text.secondary,
  },
  stepLine: {
    width: 48,
    height: 2,
    marginHorizontal: 6,
  },
  stepLineActive: {
    backgroundColor: theme.colors.primary[500],
  },
  stepLineInactive: {
    backgroundColor: theme.colors.border.light,
  },
  keyboardAvoid: {
    flex: 1,
  },
  contentContainer: {
    flex: 1,
  },
  animatedContent: {
    flex: 1,
    backgroundColor: theme.colors.background.primary,
  },
  stepContent: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: theme.spacing[6],
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[10],
  },
  iconHeader: {
    alignItems: 'center',
    marginBottom: theme.spacing[4],
  },
  welcomeIconContainer: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: theme.colors.surface.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: {
    fontSize: theme.typography.fontSize['2xl'],
    fontWeight: '700',
    color: theme.colors.text.primary,
    textAlign: 'center',
    marginBottom: theme.spacing[2],
  },
  stepDescription: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    marginBottom: theme.spacing[6],
    lineHeight: 24,
    paddingHorizontal: theme.spacing[2],
  },
  inputWrapper: {
    marginBottom: theme.spacing[4],
  },
  tipContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.surface.primary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border.light,
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.xl,
    marginTop: theme.spacing[2],
  },
  tipIcon: {
    marginRight: theme.spacing[3],
    marginTop: 2,
  },
  tipText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
    lineHeight: 20,
  },
  welcomeTipText: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: theme.spacing[3],
  },
  networkCard: {
    padding: 0,
    overflow: 'hidden',
  },
  modeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1.5,
    borderColor: theme.colors.border.light,
    backgroundColor: theme.colors.surface.primary,
    marginBottom: theme.spacing[3],
  },
  modeOptionActive: {
    borderColor: theme.colors.primary[500],
    backgroundColor: theme.colors.surface.elevated,
  },
  modeTextContainer: {
    flex: 1,
    marginRight: theme.spacing[2],
  },
  modeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    marginBottom: 2,
  },
  recommendedBadge: {
    backgroundColor: theme.colors.primary[100],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
  },
  recommendedText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },
  modeRadio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: theme.colors.border.medium,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeRadioActive: {
    backgroundColor: theme.colors.primary[500],
    borderColor: theme.colors.primary[500],
  },
  networkItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing[4],
  },
  networkInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: theme.borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.spacing[3],
  },
  networkTextContainer: {
    flex: 1,
  },
  networkName: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 2,
  },
  networkDesc: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.tertiary,
  },
  divider: {
    height: 1,
    backgroundColor: theme.colors.border.light,
    marginLeft: theme.spacing[4] + 44 + theme.spacing[3],
  },
  experimentalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: theme.spacing[2],
    backgroundColor: theme.colors.surface.elevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.warning[500],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.full,
    marginBottom: theme.spacing[5],
  },
  experimentalText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '700',
    color: theme.colors.warning[500],
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  scanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    borderWidth: 1.5,
    borderColor: theme.colors.primary[500],
    backgroundColor: theme.colors.surface.elevated,
    marginTop: theme.spacing[3],
  },
  scanButtonText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },
  rlnErrorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing[3],
    marginTop: theme.spacing[4],
  },
  rlnErrorText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.error[500],
    lineHeight: 20,
  },
  scannerOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'black',
    zIndex: 100,
  },
  scannerControls: {
    flex: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing[10],
  },
  scannerHint: {
    color: 'white',
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.5)',
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.full,
    overflow: 'hidden',
  },
  scannerClose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: theme.spacing[5],
    paddingVertical: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
  },
  scannerCloseText: {
    color: 'white',
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing[6],
  },
  loadingContainer: {
    width: 100,
    height: 100,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing[6],
  },
  loadingRing: {
    position: 'absolute',
    borderRadius: 50,
    borderWidth: 3,
    borderColor: theme.colors.border.medium,
  },
  loadingRing1: {
    width: 100,
    height: 100,
    borderTopColor: theme.colors.primary[500],
  },
  loadingRing2: {
    width: 80,
    height: 80,
    borderBottomColor: theme.colors.primary[400],
  },
  loadingIcon: {
    width: 60,
    height: 60,
    backgroundColor: theme.colors.surface.elevated,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  creatingTitle: {
    fontSize: theme.typography.fontSize.xl,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: theme.spacing[2],
  },
  creatingDesc: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.text.secondary,
  },
  successIconContainer: {
    marginBottom: theme.spacing[6],
  },
  successGradient: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: theme.colors.success[500],
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 10,
  },
  successTitle: {
    fontSize: theme.typography.fontSize['2xl'],
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: theme.spacing[2],
  },
  successDesc: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.text.secondary,
    marginBottom: theme.spacing[8],
    textAlign: 'center',
  },
  securityPrompt: {
    width: '100%',
    backgroundColor: theme.colors.background.secondary,
    borderRadius: theme.borderRadius.xl,
    padding: theme.spacing[5],
  },
  securityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    marginBottom: theme.spacing[2],
  },
  securityTitle: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  securityDesc: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
    lineHeight: 20,
    marginBottom: theme.spacing[4],
  },
  securityButtons: {
    gap: theme.spacing[3],
  },
  securityButton: {
    shadowColor: theme.colors.primary[500],
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  skipButton: {
    alignItems: 'center',
    paddingVertical: theme.spacing[3],
  },
  skipButtonText: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.text.tertiary,
    fontWeight: '500',
  },
  footer: {
    padding: theme.spacing[5],
    paddingBottom: Platform.OS === 'ios' ? theme.spacing[8] : theme.spacing[5],
    backgroundColor: theme.colors.surface.primary,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border.light,
  },
  nextButton: {
    shadowColor: theme.colors.primary[500],
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.surface.primary,
    borderWidth: 1,
    borderColor: theme.colors.warning[500],
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.xl,
    marginBottom: theme.spacing[4],
    gap: theme.spacing[3],
  },
  warningText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
    lineHeight: 20,
  },
  mnemonicCard: {
    padding: theme.spacing[5],
    marginBottom: theme.spacing[4],
  },
  mnemonicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: theme.spacing[4],
  },
  mnemonicItem: {
    width: '50%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[2],
  },
  mnemonicNumber: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.tertiary,
    width: 24,
  },
  mnemonicWord: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '500',
    color: theme.colors.text.primary,
    flex: 1,
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing[2],
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    backgroundColor: theme.colors.surface.elevated,
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
    borderColor: theme.colors.primary[500],
  },
  copyButtonText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },
  copyButtonTextSuccess: {
    color: theme.colors.success[600],
  },
  confirmCard: {
    padding: theme.spacing[4],
    marginBottom: theme.spacing[4],
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing[3],
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: theme.colors.border.medium,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkboxChecked: {
    backgroundColor: theme.colors.primary[500],
    borderColor: theme.colors.primary[500],
  },
  checkboxText: {
    flex: 1,
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.text.primary,
    lineHeight: 24,
  },
  reminderBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.surface.primary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border.light,
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius.xl,
    gap: theme.spacing[3],
  },
  reminderContent: {
    flex: 1,
  },
  reminderTitle: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: theme.spacing[2],
  },
  reminderText: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
    lineHeight: 20,
  },
});
