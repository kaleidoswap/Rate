import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { RgbOnDeviceSettings, rgbStartError, type RgbDeviceSections } from './RgbOnDeviceSettings';

jest.mock('../localization/useAppLanguage', () => ({ useAppLanguage: () => ({ t: (text: string) => text }) }));

const mockAdapters: Record<string, any> = {};
const mockCalls: string[] = [];
const mockReconcile = jest.fn(async (_opts?: any): Promise<any> => ({ success: true }));
const mockSave = jest.fn(async (_m: string, _n: string | null) => undefined);
const mockReady = jest.fn(async () => undefined);
const mockRestoreFile = jest.fn(async () => undefined);
const mockRestoreCloud = jest.fn(async (): Promise<string> => 'restored');
const mockFindBackup = jest.fn(async (): Promise<any> => null);
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/my.rgbbackup' }] })) }));
let mockNetwork: string | null = null;
let mockPinned: string | null = null;
let mockLocked: string | null = null;
let mockCanSwitch = true;
let mockReadyNets: string[] = [];
const mockSwitch = jest.fn(async (_n: string): Promise<any> => ({ success: true }));
jest.mock('../services/DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ id: 7, encrypted_mnemonic: 'seed words' }) }) } }));
jest.mock('../services/protocols', () => ({
  protocolManager: { getAdapterIfAvailable: (p: string) => mockAdapters[p], disconnect: jest.fn(async () => undefined) },
  reconcileRgbOnDevice: (...a: any[]) => { mockCalls.push('reconcile'); return (mockReconcile as any)(...a); },
  switchRgbOnDeviceNetwork: (...a: any[]) => { mockCalls.push(`switch:${a[0]}`); return (mockSwitch as any)(...a); },
}));
jest.mock('../services/protocols/rgbL1', () => ({
  RGB_L1_ENABLED: true,
  loadRgbL1Network: async () => mockNetwork,
  saveRgbL1Network: (...a: any[]) => { mockCalls.push(`save:${a[1]}`); mockNetwork = a[1]; if (a[1]) mockPinned = a[1]; return (mockSave as any)(...a); },
  pinnedRgbL1Network: async () => mockPinned,
  lockedRgbL1Network: async () => mockLocked,
  isRgbL1NetworkSwitchSupported: () => mockCanSwitch,
  readyRgbL1Networks: async () => mockReadyNets,
  rgbL1Restorer: () => jest.fn(),
  RGB_L1_UPDATE_TO_SWITCH: 'Update the app to switch networks.',
  RGB_L1_DEFAULT_NETWORK: 'mainnet',
  RGB_L1_NETWORKS: ['mainnet', 'mutinynet', 'signet', 'testnet'],
  RGB_L1_NETWORK_LABEL: { mainnet: 'Mainnet', mutinynet: 'Mutinynet', signet: 'Signet', testnet: 'Testnet' },
  markRgbL1Ready: (...a: any[]) => { mockCalls.push('ready'); return (mockReady as any)(...a); },
  rgbBackupPassword: () => 'derived-password',
  isRgbLibNativeAvailable: () => true,
  rgbL1Host: () => ({ network: 'mutinynet', indexerUrl: 'https://default-indexer', transportEndpoint: 'rpcs://default-proxy' }),
  loadRgbL1Host: async () => mockHost,
  saveRgbL1Endpoints: (...a: any[]) => (mockSaveEndpoints as any)(...a),
}));
const mockHost = { network: 'mutinynet', indexerUrl: 'https://default-indexer', transportEndpoint: 'rpcs://default-proxy' };
const mockSaveEndpoints = jest.fn(async () => undefined);
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache' } },
  File: class { exists = false; uri: string; constructor(dir: any, name: string) { this.uri = `${dir.uri}/${name}`; } delete() {} },
}));
let mockBackupListener: ((status: any) => void) | undefined;
const mockRunBackup = jest.fn(async () => undefined);
jest.mock('../services/protocols/rgbBackup', () => ({
  rgbBackupStatus: () => ({ state: 'idle' }),
  onRgbBackupStatus: (listener: any) => { mockBackupListener = listener; return () => { mockBackupListener = undefined; }; },
  runRgbBackup: (...a: any[]) => (mockRunBackup as any)(...a),
  resetRgbBackupLineage: async () => { mockCalls.push('reset-lineage'); },
  exportRgbBackupFile: async (_seed: string, _network: string, account: any, path: string) => account.backup(path, 'derived-password'),
  restoreRgbFromFile: (...a: any[]) => { mockCalls.push('restore-file'); return (mockRestoreFile as any)(...a); },
  restoreRgbFromCloud: (...a: any[]) => { mockCalls.push('restore-cloud'); return (mockRestoreCloud as any)(...a); },
  findRgbCloudBackup: (...a: any[]) => (mockFindBackup as any)(...a),
}));
jest.mock('../utils/feedback', () => ({ feedback: { select: jest.fn() } }));
jest.mock('../services/ToastService', () => ({ __esModule: true, default: { getInstance: () => ({ success: jest.fn(), error: jest.fn() }) } }));

const connectedL1 = (backupRequired = false) => ({ isConnected: () => true, account: { backupRequired: async () => backupRequired, backup: jest.fn(async () => undefined) } });
const lastAlert = () => (Alert.alert as jest.Mock).mock.calls.at(-1);
const press = (buttons: any[], text: string) => buttons.find((b) => b.text === text).onPress();

let sections: RgbDeviceSections;
/** Every control at once; the pages that lay them out are tested in RgbAccountSettings. */
const settings = (props: { nodeActive?: boolean } = {}) => (
  <RgbOnDeviceSettings walletId={7} {...props}>
    {current => {
      sections = current;
      return <>{current.notice}{current.setup}{current.restore}{current.backup}{current.networks}{current.servers}{current.turnOff}</>;
    }}
  </RgbOnDeviceSettings>
);

beforeEach(() => {
  jest.clearAllMocks();
  mockCalls.length = 0;
  mockNetwork = null;
  mockPinned = null;
  mockLocked = null;
  mockCanSwitch = true;
  mockReadyNets = [];
  for (const k of Object.keys(mockAdapters)) delete mockAdapters[k];
  mockFindBackup.mockReset().mockResolvedValue(null);
  mockReconcile.mockReset().mockImplementation(async () => { mockAdapters.RGB_L1 = connectedL1(true); return { success: true }; });
});

test('Connect goes straight to the backup check, then saves mainnet and connects', async () => {
  const screen = render(settings());
  await act(async () => {});
  expect(screen.getByText('Restore from cloud')).toBeTruthy();
  expect(screen.getByText('Restore from a backup file')).toBeTruthy();
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  // The backup check runs; no cloud backup, no confirm needed.
  expect(mockFindBackup).toHaveBeenCalledWith('seed words', 'mainnet');
  expect(mockCalls).toEqual(['save:mainnet', 'reconcile']);
  expect(mockReconcile).toHaveBeenCalledWith({ skipCloudRestore: true });
  // Connected: status, backups, export and disconnect.
  expect(sections.connected).toBe(true);
  expect(sections.enabledNetwork).toBe('mainnet');
  expect(sections.backupSummary).toMatchObject({ value: 'Waiting', warning: true, failed: false });
  expect(screen.getByText('Changed since the last backup · backs up automatically')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Back up RGB data now')); });
  expect(mockRunBackup).toHaveBeenCalledWith(true);
  await act(async () => { fireEvent.press(screen.getByText('Export backup file')); });
  expect(mockAdapters.RGB_L1.account.backup).toHaveBeenCalledWith(expect.stringMatching(/kaleidoswap-rgb-.*\.rgbbackup$/), 'derived-password');
  fireEvent.press(screen.getByText('Turn off RGB on this phone'));
  const [offTitle, , offButtons] = lastAlert();
  expect(offTitle).toBe('Turn off RGB on this phone?');
  await act(async () => { await press(offButtons, 'Turn off'); });
  expect(mockSave).toHaveBeenLastCalledWith('seed words', null);
  expect(mockReconcile).toHaveBeenLastCalledWith();
});

test('the TestFlight settings guide to an explicit Mutinynet opt-in', async () => {
  const features = require('../services/features') as typeof import('../services/features');
  const channel = jest.replaceProperty(features, 'CHANNEL', 'beta');
  try {
    const screen = render(settings());
    await act(async () => {});
    expect(screen.getByText('Choose Signet for Utexo Mint or Mutinynet for faucet assets.')).toBeTruthy();
    fireEvent.press(screen.getByText('Mutinynet'));
    fireEvent.press(screen.getByText('Connect'));
    await act(async () => {});
    expect(mockFindBackup).toHaveBeenCalledWith('seed words', 'mutinynet');
    expect(mockCalls).toEqual(['save:mutinynet', 'reconcile']);
  } finally {
    channel.restore();
  }
});

test('before it starts, the network is picked; Mutinynet is saved on connect', async () => {
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByText('Mutinynet'));
  await act(async () => {});
  expect(screen.getByText(/Test bitcoin, no value/)).toBeTruthy();
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  expect(mockFindBackup).toHaveBeenCalledWith('seed words', 'mutinynet');
  expect(mockSave).toHaveBeenCalledWith('seed words', 'mutinynet');
});

test('a failed upload says why and when the last good one was', async () => {
  mockNetwork = 'mutinynet';
  mockAdapters.RGB_L1 = connectedL1(true);
  const screen = render(settings());
  await act(async () => {});
  act(() => mockBackupListener?.({ state: 'failed', error: 'offline', lastBackupAt: Date.now() }));
  expect(sections.backupSummary).toMatchObject({ value: 'Failed', failed: true, warning: true, lastBackup: expect.stringMatching(/^Today, /) });
  expect(screen.getByText(/Last backup failed · offline Last cloud backup · Today, /)).toBeTruthy();
  await act(async () => { sections.backUpNow?.(); });
  expect(mockRunBackup).toHaveBeenCalledWith(true);
});

test('a wallet with nothing in the cloud is flagged, and an unread status is not', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  const empty = render(settings());
  await act(async () => {});
  expect(sections.backupSummary).toMatchObject({ value: 'None yet', warning: true, failed: false });
  empty.unmount();
  mockFindBackup.mockRejectedValue(new Error('offline'));
  render(settings());
  await act(async () => {});
  expect(sections.backupSummary).toMatchObject({ value: 'Unavailable', warning: false });
});

test('a cloud backup found on Connect is restored only with consent, in one ask', async () => {
  mockFindBackup.mockResolvedValue({ createdAt: Date.UTC(2026, 0, 2) });
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  const [title, , buttons] = lastAlert();
  expect(title).toBe('Cloud backup found');
  expect(buttons.map((b: any) => b.text)).toEqual(['Cancel', 'Start empty', 'Restore']);
  expect(mockSave).not.toHaveBeenCalled();
  await act(async () => { await press(buttons, 'Restore'); });
  // A locked network is refused before restoring. Only verified restored data is marked ready.
  expect(mockCalls).toEqual(['save:mainnet', 'restore-cloud', 'ready', 'reconcile']);
  expect(mockReconcile).toHaveBeenCalledWith({ skipCloudRestore: true });
});

test('starting empty over a cloud backup is one confirmation, not two', async () => {
  mockFindBackup.mockResolvedValue({ createdAt: 1 });
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  const [title, body, buttons] = lastAlert();
  expect(title).toBe('Cloud backup found');
  expect(body).toContain('keeps the existing cloud backup separate');
  await act(async () => { await press(buttons, 'Start empty'); });
  expect(mockCalls).toEqual(['save:mainnet', 'reset-lineage', 'reconcile']);
});

test('Restore from cloud with no backup says so and changes nothing', async () => {
  const screen = render(settings());
  await act(async () => {});
  await act(async () => { fireEvent.press(screen.getByText('Restore from cloud')); });
  expect(screen.getByText(/There’s no RGB backup of this wallet/)).toBeTruthy();
  expect(mockSave).not.toHaveBeenCalled();
});

test('a backup check that fails never starts an empty wallet', async () => {
  mockFindBackup.mockRejectedValue(new Error('Backup server error (503).'));
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  expect(screen.getByText(/Couldn’t check for a cloud backup \(Backup server error \(503\)\.\)/)).toBeTruthy();
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockReconcile).not.toHaveBeenCalled();
});

test('a start that fails, or reports nothing, shows the error and leaves it off', async () => {
  mockReconcile.mockResolvedValueOnce({ success: false, error: 'Indexer unreachable' });
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  expect(screen.getByText('Indexer unreachable')).toBeTruthy();
  expect(mockCalls).toEqual(['save:mainnet', 'reconcile', 'save:null']);
  mockCalls.length = 0;
  mockReconcile.mockResolvedValueOnce(undefined);
  fireEvent.press(screen.getByText('Connect'));
  await act(async () => {});
  expect(screen.getByText('RGB on this phone didn’t start. Try again.')).toBeTruthy();
  expect(mockCalls).toEqual(['save:mainnet', 'reconcile', 'save:null']);
});

test('RGB data can be restored from an exported file before it starts', async () => {
  const screen = render(settings());
  await act(async () => {});
  await act(async () => { fireEvent.press(screen.getByText('Restore from a backup file')); });
  const [title, , buttons] = lastAlert();
  expect(title).toBe('Restore RGB data?');
  await act(async () => { await press(buttons, 'Restore'); });
  expect(mockRestoreFile).toHaveBeenCalledWith(expect.objectContaining({ mnemonic: 'seed words', path: '/cache/my.rgbbackup' }));
  // The native restore validates the data before reconciliation opens it.
  expect(mockCalls).toEqual(['save:mainnet', 'restore-file', 'ready', 'reconcile']);
});

test('a network already on this phone connects without questions; restore is not offered for it', async () => {
  mockPinned = 'mutinynet';
  mockReadyNets = ['mutinynet'];
  const screen = render(settings());
  await act(async () => {});
  expect(screen.getByText('Mainnet')).toBeTruthy(); // the other network can still be picked
  expect(screen.queryByText('Restore from cloud')).toBeNull();
  expect(mockFindBackup).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByText('Connect')); });
  expect(mockRestoreCloud).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockCalls).toEqual(['save:mutinynet', 'reconcile']);
});

test('connected: switching asks first, explains the separate wallets, then switches', async () => {
  mockNetwork = 'mainnet';
  mockPinned = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Use Mutinynet'));
  const [title, message, buttons] = lastAlert();
  expect(title).toBe('Switch to Mutinynet?');
  expect(message).toMatch(/own RGB wallet.*separate balances.*Mainnet RGB assets stay here/);
  expect(mockSwitch).not.toHaveBeenCalled();
  await act(async () => { await press(buttons, 'Switch'); });
  expect(mockSwitch).toHaveBeenCalledWith('mutinynet');
});

test('a failed switch shows why', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  mockSwitch.mockResolvedValueOnce({ success: false, error: 'Couldn’t restore your RGB backup (offline).' });
  const screen = render(settings());
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Use Mutinynet'));
  await act(async () => { await press(lastAlert()[2], 'Switch'); });
  expect(screen.getByText(/Couldn’t restore your RGB backup/)).toBeTruthy();
});

test('an app build that can’t switch keeps the first network and says to update', async () => {
  mockCanSwitch = false;
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  const connected = render(settings());
  await act(async () => {});
  expect(connected.getByText('Update the app to switch networks.')).toBeTruthy();
  expect(connected.queryByLabelText('Use Mutinynet')).toBeNull();
  connected.unmount();
  delete mockAdapters.RGB_L1;
  mockNetwork = null;
  mockPinned = 'mutinynet';
  mockLocked = 'mutinynet';
  const screen = render(settings());
  await act(async () => {});
  expect(screen.getByText(/Mutinynet · Update the app to switch networks/)).toBeTruthy();
  expect(screen.queryByText('Mainnet')).toBeNull();
  expect(screen.queryByText('Restore from cloud')).toBeNull();
  expect(screen.queryByText('Restore from a backup file')).toBeNull();
  // Its data is here: connecting needs no questions.
  await act(async () => { fireEvent.press(screen.getByText('Connect')); });
  expect(mockRestoreCloud).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockCalls).toEqual(['save:mutinynet', 'reconcile']);
});

test('the indexer and proxy can be changed per wallet; saving reconnects', async () => {
  mockNetwork = 'mutinynet';
  mockPinned = 'mutinynet';
  mockAdapters.RGB_L1 = connectedL1();
  const screen = render(settings());
  await act(async () => {});
  expect(screen.queryByLabelText('RGB indexer URL')).toBeNull();
  fireEvent.press(screen.getByLabelText('Indexer: Default'));
  expect(screen.getByLabelText('RGB indexer URL').props.value).toBe('https://default-indexer');
  fireEvent.changeText(screen.getByLabelText('RGB indexer URL'), 'https://my-esplora.example');
  await act(async () => { fireEvent.press(screen.getByText('Save and reconnect')); });
  expect(mockSaveEndpoints).toHaveBeenCalledWith('seed words', 'mutinynet', { indexerUrl: 'https://my-esplora.example', transportEndpoint: 'rpcs://default-proxy' });
  expect(mockReconcile).toHaveBeenCalled();
  expect(screen.getByLabelText('Indexer: Custom')).toBeTruthy();
  expect(screen.getByLabelText('RGB proxy: Default')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Use defaults')); });
  expect(mockSaveEndpoints).toHaveBeenLastCalledWith('seed words', 'mutinynet', null);
});

test('while an RGB node is connected this wallet steps aside', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  const screen = render(settings({ nodeActive: true }));
  await act(async () => {});
  expect(screen.toJSON()).toBeNull();
  expect(sections.connected).toBe(false);
});

test('start errors read as plain words', () => {
  expect(rgbStartError('skipped: your RGB Lightning Node is the RGB account')).toMatch(/Remove it to use RGB on this phone/);
  expect(rgbStartError('skipped: something else')).toBe('something else');
  expect(rgbStartError(undefined)).toMatch(/didn’t start/);
});


test('connected wallet can select public Signet from all four networks', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = connectedL1();
  const screen = render(settings());
  await act(async () => {});
  for (const name of ['Mainnet', 'Mutinynet', 'Signet', 'Testnet']) expect(screen.getByLabelText(`Use ${name}`)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Use Signet'));
  expect(lastAlert()[0]).toBe('Switch to Signet?');
  await act(async () => { await press(lastAlert()[2], 'Switch'); });
  expect(mockSwitch).toHaveBeenCalledWith('signet');
});

test('a failed connection shows its rgb-lib error, and the diagnostics can be shared even while not connected', async () => {
  const { recordRgbConnectionError, resetRgbDiagnostics } = require('../services/protocols/rgbDiagnostics');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const { Share } = require('react-native');
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as any);
  mockNetwork = 'mainnet';
  const screen = render(settings());
  await act(async () => {});
  await act(async () => { recordRgbConnectionError('mainnet', Object.assign(new Error('Internal: unreleased lock file'), { code: 'ERR_RGB_INTERNAL' })); });
  expect(screen.getByText(/Last connection \(Mainnet\) failed\./)).toBeTruthy();
  sections.shareLogs?.();
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: 'RGB diagnostics', message: expect.stringContaining('ERR_RGB_INTERNAL') }));
  resetRgbDiagnostics();
  (console.warn as jest.Mock).mockRestore?.();
});
