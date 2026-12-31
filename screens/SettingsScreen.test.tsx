jest.mock('../components/ArkadeMaintenanceSettings', () => ({ ArkadeMaintenanceSettings: () => null }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.16.0', ios: { buildNumber: '700' } } } }));
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import SettingsScreen from './SettingsScreen';
import * as featureHooks from '../hooks/useFeature';
import * as rgbL1 from '../services/protocols/rgbL1';
import DatabaseService from '../services/DatabaseService';
let mockNodeConnected = false;
const mockDispatch = jest.fn();
const mockState = { settings: { currency: 'USD', bitcoinUnit: 'sats', disclosureLevel: 'lite', soundEnabled: true }, nostr: { nwcConnections: [] }, wallet: { activeWallet: { id: 1, name: 'Daily wallet' }, isUnlocked: false } };
jest.mock('../store/hooks', () => ({ useAppSelector: (f: any) => f(mockState), useAppDispatch: () => mockDispatch }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: (f: any) => require('react').useEffect(f, [f]) }));
jest.mock('../services/protocols/bark', () => ({ BARK_ENABLED: true }));
jest.mock('../services/protocols/barkPreferences', () => ({ currentBarkHost: () => ({ network: 'signet' }), isBarkOff: async () => false, loadBarkHost: async () => ({ network: 'signet' }), saveBarkNetwork: jest.fn() }));
jest.mock('../services/protocols', () => ({ protocolManager: { getAdapterIfAvailable: () => null, disconnect: jest.fn() }, rgbAccountAdapter: () => null, rgbNodeConnected: () => mockNodeConnected, reconcileRgbOnDevice: jest.fn(), initializeProtocols: jest.fn(async () => new Map([['BARK', { success: true }]])) }));
jest.mock('../services/DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getWalletNetworks: async () => [], getActiveWallet: async () => ({ id: 1, encrypted_mnemonic: 'public test fixture' }) }) } }));
jest.mock('../services/SecurityService', () => ({ __esModule: true, default: { getInstance: jest.fn() } }));
jest.mock('../services/nwc/connectionStore', () => ({ removeNwcCredential: jest.fn() }));
jest.mock('../store/slices/walletSlice', () => ({ loadBtcBalance: jest.fn(), setActiveWallet: jest.fn() }));
jest.mock('../utils/feedback', () => ({ feedback: { success: jest.fn(), select: jest.fn() } }));
jest.mock('../utils/bitcoinUnits', () => ({ formatDenominatedAmount: () => ({ primary: '1,234,567', unitLabel: 'sats' }), useBitcoinPriceIn: () => 50000 }));
jest.mock('../components/RevealMnemonicModal', () => ({ RevealMnemonicModal: () => null }));
jest.mock('../components/OptionSheet', () => ({
  OptionSheet: ({ visible, title, options, onSelect }: any) => { const { Text } = require('react-native'); return visible ? options.map((o: any) => <Text key={o.id} onPress={() => onSelect(o.id)}>{`${title}: ${o.label}`}</Text>) : null; },
}));
jest.mock('../components', () => ({
  MainHeader: ({ title, onBack }: any) => { const { Text, TouchableOpacity } = require('react-native'); return <TouchableOpacity accessibilityLabel="Back" onPress={onBack}><Text>{title}</Text></TouchableOpacity>; },
  Input: (props: any) => { const { TextInput } = require('react-native'); return <TextInput {...props} />; }, Button: () => null,
}));
const navigation = { goBack: jest.fn(), navigate: jest.fn(), addListener: jest.fn() };
let mockSecurity: any;
const lockState = (over: Partial<{ pinEnabled: boolean; biometricEnabled: boolean; biometricType: string | null }>) => {
  mockSecurity = {
    getSecuritySettings: jest.fn(async () => ({ pinEnabled: false, biometricEnabled: false, biometricType: 'face', ...over })),
    authenticateWithBiometric: jest.fn(async () => true),
    setBiometricEnabled: jest.fn(async () => true),
  };
  require('../services/SecurityService').default.getInstance.mockReturnValue(mockSecurity);
};
beforeEach(() => { mockNodeConnected = false; jest.clearAllMocks(); lockState({}); (require('react-native') as any).BackHandler = { addEventListener: () => ({ remove: jest.fn() }) }; (require('react-native') as any).Keyboard = { dismiss: jest.fn() }; });
test('home shows categories and keeps sensitive and technical actions in their sections', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  expect(screen.queryByText('Daily wallet')).toBeNull();
  expect(screen.queryByText('Your wallet')).toBeNull();
  expect(screen.queryByText('Sats')).toBeNull();
  // The assistant's settings are on the home list, one name: Prismo.
  expect(screen.queryByLabelText('Mind')).toBeNull();
  expect(screen.getByLabelText('Connections')).toBeTruthy();
  expect(screen.getByLabelText('Preferences')).toBeTruthy();
  const accounts = screen.getByLabelText('Accounts & networks');
  expect(accounts.props.accessibilityState?.expanded).toBe(false);
  expect(accounts.props.accessibilityHint).toContain('Spark');
  expect(screen.queryByLabelText('Spark account settings')).toBeNull();
  fireEvent.press(accounts);
  expect(accounts.props.accessibilityState?.expanded).toBe(true);
  expect(screen.getByLabelText('Spark account settings')).toBeTruthy();
  fireEvent.press(accounts);
  expect(screen.queryByLabelText('Spark account settings')).toBeNull();
  expect(screen.queryByText('View recovery phrase')).toBeNull();
  expect(screen.queryByText('Remove wallet')).toBeNull();
  fireEvent.press(screen.getByLabelText('Security & backup'));
  expect(screen.getByText('View recovery phrase')).toBeTruthy();
  expect(screen.getByText('Remove wallet')).toBeTruthy();
  expect(screen.queryByText('Passkey unlock')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Preferences')).toBeTruthy();
  expect(navigation.goBack).not.toHaveBeenCalled();
});
test('search finds advanced settings in lite mode and handles an empty result', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'bark');
  expect(screen.getByText('Bark')).toBeTruthy();
  expect(screen.queryByText('No settings found')).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'nonexistent');
  expect(screen.getByText('No settings found')).toBeTruthy();
});
test('preferences remain actionable and connections retain their destinations', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Preferences'));
  fireEvent(screen.getByLabelText('Payment sounds'), 'valueChange', false);
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: false }));
  fireEvent.press(screen.getByLabelText('Back'));
  fireEvent.press(screen.getByLabelText('Connections'));
  fireEvent.press(screen.getByLabelText('Lightning wallet'));
  expect(navigation.navigate).toHaveBeenCalledWith('NWCConnect');
});

test('search opens account settings directly and Back restores the search', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'spark');
  fireEvent.press(screen.getByLabelText('Spark account settings'));
  expect(screen.getByLabelText('Use this account')).toBeTruthy();
  expect(screen.queryByLabelText('Search settings')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Search settings').props.value).toBe('spark');
  expect(screen.getByLabelText('Spark account settings')).toBeTruthy();
});

describe('RGB recovery when new device-wallet setup is held', () => {
  beforeEach(() => {
    const db = DatabaseService.getInstance();
    jest.spyOn(DatabaseService, 'getInstance').mockReturnValue(Object.assign(db, { getSetting: async () => null }));
    const original = featureHooks.useFeature;
    jest.spyOn(featureHooks, 'useFeature').mockImplementation(feature => feature === 'rgbOnDevice' || feature === 'rgbNode' ? false : original(feature));
    jest.spyOn(rgbL1, 'isRgbLibNativeAvailable').mockReturnValue(true);
  });
  afterEach(() => jest.restoreAllMocks());

  test('Settings keeps a previously initialized local wallet reachable after it was turned off', async () => {
    jest.spyOn(rgbL1, 'rgbL1HomeNetwork').mockResolvedValue('mainnet');
    const screen = render(<SettingsScreen navigation={navigation} />);
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('Accounts & networks'));
    fireEvent.press(screen.getByLabelText('RGB account settings'));
    await act(async () => {});
    expect(screen.getByLabelText('Where RGB runs: This phone')).toBeTruthy();
  });
});

test('Bark’s network is picked on the same bottom sheet as every other setting', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Accounts & networks'));
  fireEvent.press(screen.getByLabelText('Bark account settings'));
  fireEvent.press(screen.getByText('Change network'));
  // An OptionSheet, not a native alert: both networks visible, the current one explained.
  expect(screen.getByText('Bark network: Mainnet')).toBeTruthy();
  expect(screen.getByText('Bark network: Signet')).toBeTruthy();
});

test('selecting Bark mainnet saves the preference and reconnects through protocol initialization', async () => {
  const { saveBarkNetwork } = require('../services/protocols/barkPreferences');
  const { protocolManager, initializeProtocols } = require('../services/protocols');
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Accounts & networks'));
  fireEvent.press(screen.getByLabelText('Bark account settings'));
  fireEvent.press(screen.getByText('Change network'));
  await act(async () => { fireEvent.press(screen.getByText('Bark network: Mainnet')); });
  expect(saveBarkNetwork).toHaveBeenCalledWith('public test fixture', 'mainnet');
  expect(protocolManager.disconnect).toHaveBeenCalledWith('BARK');
  expect(initializeProtocols).toHaveBeenCalledWith('public test fixture', []);
});

test('account pages expose supported controls and back returns to the account list', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Accounts & networks'));
  fireEvent.press(screen.getByLabelText('Spark account settings'));
  expect(screen.getByText('Reconnect account')).toBeTruthy();
  expect(screen.getByLabelText('Use this account')).toBeTruthy();
  expect(screen.queryByLabelText('Ark server URL')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back'));
  fireEvent.press(screen.getByLabelText('Arkade account settings'));
  await act(async () => {});
  fireEvent.press(screen.getByText('Server settings'));
  fireEvent.changeText(screen.getByLabelText('Ark server URL'), 'http://unsafe.example');
  fireEvent.press(screen.getByText('Save and reconnect'));
  expect(screen.getByText('Use an HTTPS URL without credentials, query parameters or a fragment.')).toBeTruthy();
  expect(require('../services/protocols').protocolManager.disconnect).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Back'));
  // RGB status reads the same as its hub: Not connected, never "Offline".
  expect(screen.getByLabelText('RGB account settings').props.accessibilityHint).toMatch(/^Not connected/);
  expect(screen.getByLabelText('Spark account settings').props.accessibilityHint).toMatch(/^Offline/);
  fireEvent.press(screen.getByLabelText('RGB account settings'));
  await act(async () => {});
  // RGB: choose RGB on this phone or a remote RGB Lightning Node; no "use this account" switch.
  expect(screen.queryByLabelText('Use this account')).toBeNull();
  expect(screen.queryByText('Change network')).toBeNull();
  expect(screen.getByLabelText('RGB status: Not connected')).toBeTruthy();
  // The node's how-to and connect live on their own screen.
  expect(screen.queryByText('How to connect')).toBeNull();
  fireEvent.press(screen.getByLabelText('Where RGB runs: This phone'));
  expect(screen.getByText('Where RGB runs')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Connect an RGB node'));
  expect(navigation.navigate).toHaveBeenCalledWith('RgbNode');
  // Back closes the page, then the account.
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('RGB status: Not connected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('RGB account settings')).toBeTruthy();
});

const openSecurity = async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Security & backup'));
  await act(async () => {});
  return screen;
};

test('turning on Face ID needs a biometric check and is not saved when it fails', async () => {
  const screen = await openSecurity();
  expect(screen.getByText('App lock')).toBeTruthy();
  mockSecurity.authenticateWithBiometric.mockResolvedValueOnce(false);
  await act(async () => { fireEvent(screen.getByLabelText('Face ID'), 'valueChange', true); });
  expect(mockSecurity.authenticateWithBiometric).toHaveBeenCalledWith(expect.any(String), { allowDeviceFallback: false });
  expect(mockSecurity.setBiometricEnabled).not.toHaveBeenCalled();
  await act(async () => { fireEvent(screen.getByLabelText('Face ID'), 'valueChange', true); });
  expect(mockSecurity.setBiometricEnabled).toHaveBeenCalledWith(true);
});

test('without enrolled biometrics only a PIN is offered, and auto-lock waits for a lock', async () => {
  lockState({ biometricType: null });
  const screen = await openSecurity();
  expect(screen.queryByLabelText('Face ID')).toBeNull();
  expect(screen.queryByLabelText('Biometric unlock')).toBeNull();
  expect(screen.queryByLabelText('Auto-lock')).toBeNull();
  fireEvent.press(screen.getByLabelText('Set up PIN'));
  expect(navigation.navigate).toHaveBeenCalledWith('SecuritySetup', { mode: 'pin' });
});

test('with a PIN the user can change it, turn it off after confirming, and pick the auto-lock time', async () => {
  const { Alert } = require('react-native');
  lockState({ pinEnabled: true });
  const screen = await openSecurity();
  fireEvent.press(screen.getByLabelText('Change PIN'));
  expect(navigation.navigate).toHaveBeenCalledWith('SecuritySetup', { mode: 'pin' });
  fireEvent.press(screen.getByLabelText('Turn off PIN'));
  expect(Alert.alert).toHaveBeenLastCalledWith('Turn off PIN?', expect.stringContaining('turns off the app lock'), expect.any(Array));
  Alert.alert.mock.calls.at(-1)[2].find((b: any) => b.text === 'Turn off').onPress();
  expect(navigation.navigate).toHaveBeenCalledWith('SecuritySetup', { mode: 'disablePin' });
  fireEvent.press(screen.getByLabelText('Auto-lock'));
  fireEvent.press(screen.getByText('Auto-lock: After 15 minutes'));
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'settings/setAutoLockTimeout', payload: 15 }));
});

test('turning off the only lock asks first and needs the owner to authenticate', async () => {
  const { Alert } = require('react-native');
  lockState({ biometricEnabled: true });
  const screen = await openSecurity();
  await act(async () => { fireEvent(screen.getByLabelText('Face ID'), 'valueChange', false); });
  expect(mockSecurity.setBiometricEnabled).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenLastCalledWith('Turn off app lock?', expect.any(String), expect.any(Array));
  mockSecurity.authenticateWithBiometric.mockResolvedValueOnce(false);
  await act(async () => { Alert.alert.mock.calls.at(-1)[2].find((b: any) => b.text === 'Turn off').onPress(); });
  expect(mockSecurity.setBiometricEnabled).not.toHaveBeenCalled();
  await act(async () => { Alert.alert.mock.calls.at(-1)[2].find((b: any) => b.text === 'Turn off').onPress(); });
  expect(mockSecurity.setBiometricEnabled).toHaveBeenCalledWith(false);
});

test('with a PIN, biometrics turn off without removing the lock', async () => {
  lockState({ pinEnabled: true, biometricEnabled: true, biometricType: 'fingerprint' });
  const screen = await openSecurity();
  await act(async () => { fireEvent(screen.getByLabelText('Touch ID'), 'valueChange', false); });
  expect(mockSecurity.authenticateWithBiometric).not.toHaveBeenCalled();
  expect(mockSecurity.setBiometricEnabled).toHaveBeenCalledWith(false);
});

test('search finds the app lock settings', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'face id');
  expect(screen.getByText('App lock')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'auto-lock');
  expect(screen.getByText('App lock')).toBeTruthy();
});

test('security explains both recovery requirements and opens RGB backup management', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Security & backup'));
  expect(screen.getByText(/Keep both your recovery phrase/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('RGB data backup'));
  await act(async () => {});
  expect(screen.queryByTestId('rgb-account-summary')).toBeNull();
  // Back returns to Security & backup, not to the RGB account.
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('RGB data backup')).toBeTruthy();
});

test('removes Advanced mode and Display detail from Settings home and Preferences', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  expect(screen.queryByLabelText('Advanced mode')).toBeNull();
  expect(screen.queryByLabelText('Display detail')).toBeNull();
  expect(screen.queryByLabelText('Component preview')).toBeNull();
  fireEvent.press(screen.getByLabelText('Preferences'));
  expect(screen.queryByLabelText('Display detail')).toBeNull();
  expect(screen.getByLabelText('Language')).toBeTruthy();
});

test('offers one persisted language preference for the app and Prismo', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Preferences'));
  fireEvent.press(screen.getByLabelText('Language'));
  fireEvent.press(screen.getByText('Language: Italiano'));
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'settings/setLanguage', payload: 'it' }));
  expect(screen.queryByText('Language: Italiano')).toBeNull();
});

test('the map remains accessible while Advanced and Open a Lightning channel are removed', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Places to pay'));
  expect(navigation.navigate).toHaveBeenCalledWith('Map');
  fireEvent.press(screen.getByLabelText('Connections'));
  expect(screen.queryByLabelText('Spark account settings')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Accounts & networks').props.accessibilityState?.expanded).toBe(false);
  expect(screen.queryByLabelText('Advanced')).toBeNull();
  expect(screen.queryByLabelText('Advanced mode')).toBeNull();
  expect(screen.queryByLabelText('Open a Lightning channel')).toBeNull();
});

test('Remove wallet prompts to back up first when no backup is recorded yet', async () => {
  const { Alert } = require('react-native');
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Security & backup'));
  await act(async () => { fireEvent.press(screen.getByText('Remove wallet')); });
  expect(Alert.alert).toHaveBeenCalledWith(
    'Back up your wallet first',
    expect.stringContaining('not backed up your recovery phrase'),
    expect.arrayContaining([
      expect.objectContaining({ text: 'Back up now' }),
      expect.objectContaining({ text: 'Delete without backup' }),
    ]),
  );
});

test('About shows the running bundle and copies the full update details', async () => {
  const { Alert, Clipboard } = require('react-native');
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  expect(screen.getByLabelText('About')).toBeTruthy();
  expect(screen.getByText('v0.16.0')).toBeTruthy();
  expect(screen.getByText('Build 700 · Updates disabled (dev)')).toBeTruthy();
  fireEvent(screen.getByLabelText('About'), 'longPress');
  expect(Clipboard.setString).toHaveBeenCalledWith(expect.stringContaining('Version: 0.16.0'));
  expect(Clipboard.setString).toHaveBeenCalledWith(expect.stringContaining('Updates disabled (dev)'));
  fireEvent.press(screen.getByLabelText('About'));
  expect(Alert.alert).toHaveBeenCalledWith('KaleidoSwap Wallet', expect.stringContaining('Build: 700'), expect.any(Array));
  Alert.alert.mock.calls.at(-1)[2].find((b: any) => b.text === 'Copy').onPress();
  expect(Clipboard.setString).toHaveBeenCalledTimes(2);
});

test('search finds the About update row', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('Search settings'), 'ota');
  expect(screen.getByLabelText('About')).toBeTruthy();
  expect(screen.getByText('Build 700 · Updates disabled (dev)')).toBeTruthy();
});

test('Labs lists each experimental feature with a switch that records the choice', async () => {
  const screen = render(<SettingsScreen navigation={navigation} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Labs'));
  expect(screen.getByText('Prismo')).toBeTruthy();
  expect(screen.queryByText('Arkade account')).toBeNull();
  fireEvent(screen.getByLabelText('Prismo'), 'valueChange', false);
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'settings/setLabsFeature', payload: { feature: 'prismo', enabled: false } });
});

test('a Labs feature turned off updates its switch while core accounts remain visible', async () => {
  const settings = mockState.settings as typeof mockState.settings & { labs?: Record<string, boolean> };
  settings.labs = { prismo: false };
  try {
    const screen = render(<SettingsScreen navigation={navigation} />);
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('Accounts & networks'));
    expect(screen.getByLabelText('Arkade account settings')).toBeTruthy();
    expect(screen.getByLabelText('Spark account settings')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back'));
    fireEvent.press(screen.getByLabelText('Labs'));
    expect(screen.getByLabelText('Prismo').props.value).toBe(false);
  } finally {
    delete settings.labs;
  }
});

test('Connections is one list in plain words, and Settings as a tab has no back arrow at its root', async () => {
  const screen = render(<SettingsScreen navigation={navigation} route={{ name: 'SettingsTab' }} />);
  await act(async () => {});
  navigation.goBack.mockClear();
  fireEvent.press(screen.getByLabelText('Back')); // the mocked header always draws it; at a tab's root it does nothing
  expect(navigation.goBack).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Prismo')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Connections'));
  expect(screen.getByLabelText('Social profile')).toBeTruthy();
  expect(screen.getByLabelText('Connected apps')).toBeTruthy();
  expect(screen.getByLabelText('Pair a browser')).toBeTruthy();
  expect(screen.queryByText('WebRGB')).toBeNull();
  expect(screen.queryByLabelText('Prismo settings')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Connections')).toBeTruthy();
  expect(navigation.goBack).not.toHaveBeenCalled();
});

test('Prismo opens from Settings and can be added to the navigation bar', async () => {
  const screen = render(<SettingsScreen navigation={navigation} route={{ name: 'SettingsTab' }} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Prismo'));
  expect(navigation.navigate).toHaveBeenCalledWith('PrismoChat');
  fireEvent.press(screen.getByLabelText('Preferences'));
  mockDispatch.mockClear();
  fireEvent(screen.getAllByLabelText('Prismo in the navigation bar').find(node => node.props.onValueChange)!, 'valueChange', true);
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'settings/setPrismoInTabBar', payload: true }));
});
