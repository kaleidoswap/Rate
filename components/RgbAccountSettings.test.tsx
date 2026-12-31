import React, { useState } from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import type { RgbBackupStatus } from '../services/protocols/rgbBackup';
import { RgbAccountSettings as Settings, type RgbSettingsPage } from './RgbAccountSettings';

jest.mock('../localization/useAppLanguage', () => ({ useAppLanguage: () => ({ t: (text: string) => text }) }));
jest.mock('../store/hooks', () => ({ useAppSelector: (select: any) => select({ settings: { hideBalances: false } }), useAppDispatch: () => jest.fn() }));
jest.mock('./rgb/RgbWalletTools', () => ({
  RgbWalletTools: () => {
    const { Text } = require('react-native');
    return <Text>Maintenance rows</Text>;
  },
}));
jest.mock('./rgb/RgbSlotsPage', () => ({
  RgbSlotsPage: () => {
    const { Text } = require('react-native');
    return <Text>Slots page</Text>;
  },
}));
const mockAdapters: Record<string, any> = {};
let mockNetwork: string | null = null;
jest.mock('../services/DatabaseService', () => ({ __esModule: true, default: { getInstance: () => ({ getActiveWallet: async () => ({ id: 7, encrypted_mnemonic: 'seed words' }) }) } }));
jest.mock('../services/protocols', () => ({
  protocolManager: { getAdapterIfAvailable: (p: string) => mockAdapters[p] },
  rgbAccountAdapter: () => mockAdapters.RGB_LN ?? mockAdapters.RGB_L1 ?? null,
}));
jest.mock('../services/protocols/rgbL1', () => ({
  ...jest.requireActual('../services/protocols/rgbL1'),
  RGB_L1_ENABLED: true,
  isRgbLibNativeAvailable: () => true,
  isRgbL1NetworkSwitchSupported: () => true,
  lockedRgbL1Network: async () => null,
  pinnedRgbL1Network: async () => null,
  readyRgbL1Networks: async () => [],
  loadRgbL1Host: async () => ({ indexerUrl: 'https://indexer.example', transportEndpoint: 'rpcs://proxy.example' }),
  installedRgbLibVersion: () => 'test-native-release',
  RGB_L1_NETWORK_LABEL: { mainnet: 'Mainnet', mutinynet: 'Mutinynet' },
  loadRgbL1Network: async () => mockNetwork,
}));
jest.mock('../utils/feedback', () => ({ feedback: { select: jest.fn() } }));
const mockRunBackup = jest.fn(async (_force: boolean) => undefined);
let mockBackupListener: ((status: RgbBackupStatus) => void) | undefined;
const mockFindBackup = jest.fn(async (_mnemonic: string, _network: string): Promise<{ createdAt: number } | null> => null);
jest.mock('../services/protocols/rgbBackup', () => ({
  rgbBackupStatus: () => ({ state: 'idle' }),
  onRgbBackupStatus: (listener: (status: RgbBackupStatus) => void) => {
    mockBackupListener = listener;
    return () => { mockBackupListener = undefined; };
  },
  runRgbBackup: (force: boolean) => mockRunBackup(force),
  findRgbCloudBackup: (mnemonic: string, network: string) => mockFindBackup(mnemonic, network),
}));

beforeEach(() => { jest.clearAllMocks(); mockNetwork = null; for (const k of Object.keys(mockAdapters)) delete mockAdapters[k]; });

let goTo: (page: RgbSettingsPage | null) => void;
/** Keeps the open page the way the Settings screen does. */
function RgbAccountSettings({ start = null, ...props }: Omit<React.ComponentProps<typeof Settings>, 'page' | 'onPage'> & { start?: RgbSettingsPage | null }) {
  const [page, setPage] = useState<RgbSettingsPage | null>(start);
  goTo = setPage;
  return <Settings {...props} page={page} onPage={setPage} />;
}
const phoneWallet = (extra: Record<string, unknown> = {}) => ({
  protocolName: 'RGB_L1', isConnected: () => true, account: { backupRequired: async () => false }, listAssets: jest.fn(async () => []),
  listUnspents: jest.fn(async () => []), createRgbUtxos: jest.fn(), ...extra,
});
const props = { walletId: 7, node: { connected: false }, onOpenNode: jest.fn() };
const show = async (element = <RgbAccountSettings {...props} />) => {
  const screen = render(element);
  await act(async () => {});
  return screen;
};
const back = () => act(async () => { goTo(null); });

test('the overview says what is held, whether it is backed up and which network, and each row opens its page', async () => {
  mockNetwork = 'mutinynet';
  mockFindBackup.mockResolvedValueOnce({ createdAt: Date.now() });
  mockAdapters.RGB_L1 = phoneWallet();
  mockAdapters.RGB_L1.listAssets.mockResolvedValue([
    { id: 'rgb:example', name: 'Example', ticker: 'EX', layer: 'RGB_L1', balance: { availableDisplay: '1' } }, { id: 'btc', layer: 'BTC_L1' },
  ]);
  const screen = await show();
  expect(within(screen.getByTestId('rgb-account-summary')).getByText('RGB on this phone')).toBeTruthy();
  expect(screen.getByLabelText('RGB status: Connected')).toBeTruthy();
  expect(screen.getByLabelText('Assets: 1')).toBeTruthy();
  expect(screen.getByLabelText('Receive slots: 0 free')).toBeTruthy();
  expect(screen.getByLabelText(/^Backup: Today, /)).toBeTruthy();
  expect(screen.getByText('Test · Mutinynet')).toBeTruthy();
  expect(screen.queryByText('Your latest changes are not backed up')).toBeNull();
  // Nothing technical on the overview.
  for (const hidden of ['Export backup file', 'Indexer', 'Turn off RGB on this phone', 'Maintenance rows']) expect(screen.queryByText(hidden)).toBeNull();

  await act(async () => { fireEvent.press(screen.getByLabelText('Assets: 1')); });
  expect(screen.getByText(/Example · EX/)).toBeTruthy();
  expect(screen.queryByTestId('rgb-account-summary')).toBeNull();
  await back();
  fireEvent.press(screen.getByLabelText('Receive slots: 0 free'));
  expect(screen.getByText('Slots page')).toBeTruthy();
  await back();
  fireEvent.press(screen.getByLabelText(/^Backup: /));
  expect(screen.getByText('Export backup file')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Back up RGB data now')); });
  expect(mockRunBackup).toHaveBeenCalledWith(true);
  await back();
  fireEvent.press(screen.getByLabelText('Network: Mutinynet'));
  expect(screen.getByLabelText('Use Mainnet')).toBeTruthy();
  await back();
  fireEvent.press(screen.getByLabelText('Advanced'));
  for (const name of ['Indexer', 'Maintenance rows', 'Technical details', 'Turn off RGB on this phone']) expect(screen.getByText(name)).toBeTruthy();
  expect(mockFindBackup).toHaveBeenCalledTimes(1);
});

test('mainnet is not marked as a test network', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = phoneWallet();
  const screen = await show();
  expect(screen.getByText('Mainnet')).toBeTruthy();
  expect(screen.queryByText(/^Test · /)).toBeNull();
});

test('a failed backup is on the overview with its action; an upload clears it', async () => {
  mockNetwork = 'mainnet';
  const backupRequired = jest.fn().mockResolvedValue(true);
  mockAdapters.RGB_L1 = phoneWallet({ account: { backupRequired } });
  const screen = await show();
  // Waiting for the automatic upload is not a failure.
  expect(screen.getByLabelText('Backup: Waiting')).toBeTruthy();
  expect(screen.queryByText('Your latest changes are not backed up')).toBeNull();
  act(() => mockBackupListener?.({ state: 'failed', error: 'offline', lastBackupAt: Date.now() }));
  expect(screen.getByText('Your latest changes are not backed up')).toBeTruthy();
  expect(screen.getByText(/Last cloud backup · Today, .* Your recovery phrase alone cannot restore RGB assets\./)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Back up now')); });
  expect(mockRunBackup).toHaveBeenCalledWith(true);
  act(() => mockBackupListener?.({ state: 'backing-up' }));
  expect(screen.queryByText('Your latest changes are not backed up')).toBeNull();
  expect(screen.getByLabelText('Backup: Backing up…')).toBeTruthy();
  backupRequired.mockResolvedValue(false);
  await act(async () => mockBackupListener?.({ state: 'done', lastBackupAt: Date.now() }));
  expect(screen.getByLabelText(/^Backup: Today, /)).toBeTruthy();
});

test('counts that cannot be read are left out', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = phoneWallet({ listAssets: jest.fn(async () => { throw new Error('offline'); }), listUnspents: jest.fn(async () => { throw new Error('offline'); }) });
  const screen = await show();
  expect(screen.getByLabelText('Assets')).toBeTruthy();
  expect(screen.getByLabelText('Receive slots')).toBeTruthy();
});

test('before it is connected, the overview is the setup: network, connect and restore', async () => {
  mockNetwork = 'mainnet';
  const screen = await show();
  expect(screen.getByLabelText('RGB status: Not connected')).toBeTruthy();
  expect(screen.getByText(/On for Mainnet/)).toBeTruthy();
  expect(screen.queryByText('Your assets')).toBeNull();
  fireEvent.press(screen.getByText('Mutinynet'));
  expect(screen.getByText('Restore from a backup file')).toBeTruthy();
  expect(screen.getByText('This wallet’s automatic backup on Mutinynet')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Restore from cloud')); });
  expect(mockFindBackup).toHaveBeenCalledWith('seed words', 'mutinynet');
  expect(screen.getByText(/There’s no RGB backup of this wallet on Mutinynet/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Advanced'));
  expect(screen.getByText('Turn off RGB on this phone')).toBeTruthy();
  expect(screen.queryByText('Maintenance rows')).toBeNull();
});

test('the backup page opened on its own still offers restoring before it is connected', async () => {
  const screen = await show(<RgbAccountSettings {...props} start="backup" />);
  expect(screen.getByText('Connect')).toBeTruthy();
  expect(screen.getByText('Restore from cloud')).toBeTruthy();
});

test('where RGB runs compares the phone and the node, and connects a node on its own screen', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_L1 = phoneWallet();
  const onOpenNode = jest.fn();
  const screen = await show(<RgbAccountSettings {...props} onOpenNode={onOpenNode} />);
  fireEvent.press(screen.getByLabelText('Where RGB runs: This phone'));
  expect(screen.getAllByText('In use')).toHaveLength(1);
  expect(screen.getByText('Assets do not move between the two. What you hold on this phone stays here.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Connect an RGB node'));
  expect(onOpenNode).toHaveBeenCalledTimes(1);
});

test('with an RGB node in use, it shows its name and network; this phone steps aside', async () => {
  mockNetwork = 'mainnet';
  const screen = await show(<RgbAccountSettings {...props} node={{ connected: true, alias: 'My node', network: 'bitcoin' }} />);
  expect(screen.getByText('On your RGB node')).toBeTruthy();
  expect(screen.getByText('My node')).toBeTruthy();
  expect(screen.getByText('Mainnet')).toBeTruthy();
  expect(screen.queryByLabelText('Network: Mainnet')).toBeNull(); // the node decides it
  expect(screen.queryByText('Share logs with support')).toBeNull();
  fireEvent.press(screen.getByLabelText('Backup: On the node'));
  expect(screen.getByText('Node backup')).toBeTruthy();
  expect(screen.queryByText('Cloud backup')).toBeNull();
  await back();
  fireEvent.press(screen.getByLabelText('Where RGB runs: Your node'));
  expect(screen.getByLabelText('Manage RGB node')).toBeTruthy();
  expect(screen.getByText(/remove the node connection first/)).toBeTruthy();
  await back();
  fireEvent.press(screen.getByLabelText('Advanced'));
  expect(screen.queryByText('Indexer')).toBeNull();
  expect(screen.queryByText('Turn off RGB on this phone')).toBeNull();
});

test('technical details follow the wallet in use and read the node only on demand', async () => {
  mockNetwork = 'mainnet';
  mockAdapters.RGB_LN = {
    isConnected: () => true,
    listAssets: async () => [],
    getNodeInfo: jest.fn(async () => ({ num_channels: 0, pubkey: 'node public key', max_media_upload_size_mb: 12, account_xpub_colored: 'private wallet data' })),
  };
  const screen = await show(<RgbAccountSettings {...props} node={{ connected: true, network: 'signet', relays: ['wss://node.example/connection?key=fixture', 'invalid'] }} />);
  fireEvent.press(screen.getByLabelText('Advanced'));
  expect(mockAdapters.RGB_LN.getNodeInfo).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByLabelText('Technical details')); });
  expect(screen.getByText('Configured on your node')).toBeTruthy();
  expect(screen.getByText('node.example')).toBeTruthy();
  expect(screen.getByText('12 MB')).toBeTruthy();
  expect(screen.queryByText(/key=fixture|private wallet data/)).toBeNull();
  screen.rerender(<RgbAccountSettings {...props} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Technical details'));
  expect(screen.getByText('rgb-lib test-native-release')).toBeTruthy();
  expect(screen.getByText('rgb:A6Nr_ndv-Cx_t3_i-YfPXoL6-pT8ibp3-CR6LH5q-fQvTsp8')).toBeTruthy();
  expect(screen.queryByText('node.example')).toBeNull();
});

test('a build holding phone setup offers only the node, but keeps a phone account set up before', async () => {
  const screen = await show(<RgbAccountSettings {...props} allowNewPhoneSetup={false} />);
  expect(screen.getByLabelText('Connect an RGB node')).toBeTruthy();
  expect(screen.queryByText('Where RGB runs')).toBeNull();
  expect(screen.queryByText('Restore from cloud')).toBeNull();
  screen.unmount();
  mockNetwork = 'mainnet';
  const existing = await show(<RgbAccountSettings {...props} allowNewPhoneSetup={false} />);
  expect(existing.getByLabelText('Where RGB runs: This phone')).toBeTruthy();
  expect(existing.getByText('Restore from a backup file')).toBeTruthy();
});
