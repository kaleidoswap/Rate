import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import AssetDetailScreen from './AssetDetailScreen';

let mockAssets: any[] = [];
let mockBtc: any;
let mockLevel = 'lite';
const mockWatch = jest.fn();
const mockOpenUtxos = jest.fn();
jest.mock('../store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (f: any) => f({ assets: { rgbAssets: mockAssets }, wallet: { btcBalance: mockBtc }, settings: { disclosureLevel: mockLevel } }),
}));
let mockRate = 1;
jest.mock('../hooks/useUsdValueFormat', () => ({ useUsdValueFormat: () => (usd: number) => require('../utils/portfolio').formatFiat(usd * mockRate, mockRate === 1 ? 'USD' : 'EUR') }));
jest.mock('../hooks/useRgbTransferWatch', () => ({ useRgbTransferWatch: (args: any) => { mockWatch(args); return []; } }));
jest.mock('../components/rgb/RgbWalletTools', () => ({ useRgbWalletSheets: () => ({ sheets: null, openUtxos: mockOpenUtxos, openIssue: jest.fn() }) }));
jest.mock('../store/slices/assetsSlice', () => ({ refreshRgbAssets: () => ({ type: 'refreshRgbAssets' }) }));
const mockRefreshTransfers = jest.fn(async () => undefined);
let mockMetadata: any = null;
let mockRights = 0;
jest.mock('../services/rgbWallet', () => ({
  refreshRgbTransfers: () => mockRefreshTransfers(),
  getRgbAssetMetadata: async () => mockMetadata,
  rgbInflationRights: async () => mockRights,
}));
let mockCaps: any = {};
jest.mock('../services/kaleidoPay/connect', () => ({ receiveAccountChain: () => 'signet' }));
jest.mock('../services/protocols', () => ({ rgbAccountAdapter: () => ({ protocolName: 'RGB_L1', isConnected: () => true, listUnspents: jest.fn(), account: { capabilities: () => mockCaps } }) }));
jest.mock('../components/rgb/InflateAssetSheet', () => ({ InflateAssetSheet: 'InflateAssetSheet' }));
jest.mock('../store/slices/walletSlice', () => ({ loadBtcBalance: () => ({ type: 'loadBtcBalance' }) }));
jest.mock('../components/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('../components/RecentActivityWidget', () => ({ RecentActivityWidget: 'RecentActivityWidget' }));

const usdt = {
  asset_id: 'rgb:usdt-id-0123456789abcdefghijkl', ticker: 'USDT', name: 'Tether USD', precision: 6, issued_supply: 1_000_000_000_000,
  protocol: 'RGB' as const, isRGB: true, balance: { settled: 40_500_000, future: 50_500_000, spendable: 40_500_000, offchain_outbound: 2_000_000 },
};
const open = (asset: any, navigation: any = { navigate: jest.fn(), goBack: jest.fn() }) =>
  ({ navigation, screen: render(<AssetDetailScreen navigation={navigation} route={{ params: { asset } }} />) });

beforeEach(() => { mockAssets = []; mockBtc = undefined; mockLevel = 'lite'; mockWatch.mockClear(); mockMetadata = null; mockRights = 0; mockCaps = {}; mockRate = 1; });

test('shows the balance in the asset unit, its breakdown and details', () => {
  const { screen } = open(usdt);
  expect(screen.getByLabelText('Balance 40.5 USDT')).toBeTruthy();
  expect(screen.getByText('+10 USDT incoming')).toBeTruthy();   // incoming = future − settled, once (in the hero)
  expect(screen.getByText('2 USDT')).toBeTruthy();              // in Lightning channels
  expect(screen.getByText('1,000,000 USDT')).toBeTruthy();      // issued supply, formatted
  expect(screen.getByText('rgb:usdt-i…efghijkl')).toBeTruthy();   // asset id, middle-truncated
  // The asset's own history sits under the actions.
  expect(screen.UNSAFE_getByType('RecentActivityWidget' as any).props).toEqual(expect.objectContaining({ assetId: usdt.asset_id, assetTicker: 'USDT', title: 'History' }));
});

test('actions open Receive and Send for this asset', () => {
  const { screen, navigation } = open(usdt);
  fireEvent.press(screen.getByLabelText('Receive'));
  expect(navigation.navigate).toHaveBeenCalledWith('Receive', {
    selectedAsset: { asset_id: usdt.asset_id, ticker: 'USDT', name: 'Tether USD', isRGB: true, protocol: 'RGB' },
    prefilledAssetTicker: 'USDT',
  });
  fireEvent.press(screen.getByLabelText('Send'));
  expect(navigation.navigate).toHaveBeenCalledWith('Send', expect.anything());
});

test.each([
  ['rgb:uVMNCuVU-U00Y_wv-6~7ZbW7-tEuUMcE-pB0wDzC-nt7Qsdc', true],
  ['rgb:uvmncuVU-U00Y_wv-6~7ZbW7-tEuUMcE-pB0wDzC-nt7Qsdc', false],
  ['rgb:A6Nr_ndv-Cx_t3_i-YfPXoL6-pT8ibp3-CR6LH5q-fQvTsp8', false],
])('recognizes the Utexo identity only for the Signet contract: %s', (asset_id, recognized) => {
  const { screen } = open({ ...usdt, asset_id });
  expect(!!screen.queryByText('Utexo USDT')).toBe(recognized);
});

test('shows the value in the local currency', () => {
  mockRate = 0.9;
  const { screen } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', precision: 0, unit: 'sats', balance: { spendable: 100_000 }, fiatValue: 100 });
  expect(screen.getByLabelText('Balance 100,000 sats, about €90.00')).toBeTruthy();
});

test('bitcoin shows the unit and dollar value it was opened with, and no asset id', () => {
  const { screen } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', precision: 0, unit: 'sats', balance: { spendable: 125_430 }, fiatValue: 125.43 });
  expect(screen.getByLabelText('Balance 125,430 sats, about $125.43')).toBeTruthy();
  expect(screen.queryByText('Asset ID')).toBeNull();
});

test('Bitcoin across accounts shows test sats when mainnet is empty', () => {
  mockBtc = {
    summary: { total: 0, available: 0, unavailable: 0, test: 263_498, testAvailable: 263_498 },
    networks: { onchain: 49_845, spark: 10_000, arkade: 203_653 },
    networkChains: { onchain: 'Mutinynet', spark: 'Regtest', arkade: 'Mutinynet' },
  };
  const { screen } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', unit: 'sats', btcUnitUsd: 0.001,
    balance: { spendable: 0 } });
  expect(screen.getByLabelText('Balance 263,498 sats')).toBeTruthy();
  expect(screen.queryByText(/\$/)).toBeNull();
});

test('Bitcoin detail uses the selected test network for the balance, fiat and breakdown', () => {
  mockBtc = {
    summary: { total: 15_000, available: 10_000, test: 125_000 },
    networks: { spark: 125_000, onchain: 10_000 },
    mainnetNetworks: { onchain: 10_000 },
    networkChains: { spark: 'Regtest' },
  };
  const { screen } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', unit: 'sats', btcNetwork: 'spark', btcUnitUsd: 0.001,
    balance: { spendable: 100_000 } });
  expect(screen.getByLabelText('Balance 125,000 sats')).toBeTruthy();
  expect(screen.getAllByText('Spark · Regtest (test)').length).toBeGreaterThan(0);
  expect(screen.queryByText('Bitcoin on-chain')).toBeNull();
  expect(screen.queryByText(/\$/)).toBeNull();
});

test('a live balance with the same ID on another protocol cannot replace the selected holding', () => {
  mockAssets = [
    { asset_id: usdt.asset_id, protocol: 'SPARK', balance: 22_000_000 },
    { asset_id: usdt.asset_id, protocol: 'RGB', balance: 3_000_000 },
  ];
  const { screen } = open(usdt);
  expect(screen.getByLabelText('Balance 3 USDT')).toBeTruthy();
});

test('a live balance from the store replaces the one it was opened with', () => {
  mockAssets = [{ asset_id: usdt.asset_id, balance: { settled: 1_000_000, future: 1_000_000, spendable: 1_000_000 } }];
  const { screen } = open(usdt);
  expect(screen.getByLabelText('Balance 1 USDT')).toBeTruthy();
});

test('missing asset data goes back', () => {
  const { navigation } = open(undefined);
  expect(navigation.goBack).toHaveBeenCalled();
});

test('says each thing once: no ticker, network or balance rows repeating the hero', () => {
  const { screen } = open(usdt);
  for (const repeated of ['Ticker', 'Network', 'Available to send', 'Incoming', 'Settled']) expect(screen.queryByText(repeated)).toBeNull();
  expect(screen.queryAllByText('Tether USD').length).toBe(0); // the header (mocked) carries the name
});

test('an RGB asset’s transfers are watched while open, and its history reloads when one moves', () => {
  const { screen } = open(usdt);
  const args = mockWatch.mock.calls.at(-1)[0];
  expect(args).toEqual(expect.objectContaining({ assetId: usdt.asset_id, enabled: true }));
  expect(screen.UNSAFE_getByType('RecentActivityWidget' as any).props.refreshKey).toBe(0);
  const { act } = require('@testing-library/react-native');
  act(() => args.onChange());
  expect(screen.UNSAFE_getByType('RecentActivityWidget' as any).props.refreshKey).toBe(1);
});

test('bitcoin and Spark tokens are not watched as RGB', () => {
  open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', isRGB: false, balance: 1 });
  expect(mockWatch.mock.calls.at(-1)[0].enabled).toBe(false);
  open({ asset_id: 'spark-usdb', ticker: 'USDB', name: 'USDB', isRGB: false, protocol: 'SPARK', balance: 1 });
  expect(mockWatch.mock.calls.at(-1)[0].enabled).toBe(false);
});

test('Advanced opens the RGB account’s UTXOs from an RGB asset; Lite does not offer it', () => {
  expect(open(usdt).screen.queryByLabelText('UTXOs')).toBeNull();
  mockLevel = 'advanced';
  const { screen } = open(usdt);
  fireEvent.press(screen.getByLabelText('UTXOs'));
  expect(mockOpenUtxos).toHaveBeenCalled();
});

test('pulling an RGB asset moves its transfers forward and reloads its history', async () => {
  const { act } = require('@testing-library/react-native');
  const { screen } = open(usdt);
  const scroll = screen.UNSAFE_getAllByType(require('react-native').ScrollView)[0];
  await act(async () => { await scroll.props.refreshControl.props.onRefresh(); });
  expect(mockRefreshTransfers).toHaveBeenCalled();
  expect(screen.UNSAFE_getByType('RecentActivityWidget' as any).props.refreshKey).toBe(1);
});

test('shows the RGB contract: schema, supply, issuance date, description and its image', async () => {
  mockMetadata = { schema: 'CFA', name: 'Genesis Art', ticker: 'Genesis Art', precision: 0, issuedSupply: 10, timestamp: 1_700_000_000,
    details: 'Edition of ten', media: { uri: 'file:///media/abc', mime: 'image/png', isImage: true } };
  const art = { asset_id: 'rgb:art-0123456789abcdefghijklmnop', ticker: 'Genesis Art', name: 'Genesis Art', precision: 0, protocol: 'RGB', isRGB: true, balance: 10 };
  const { screen } = open(art);
  expect(await screen.findByText('Collectible (CFA)')).toBeTruthy();
  expect(screen.getByText('Issued supply')).toBeTruthy();
  expect(screen.getByText('Issued')).toBeTruthy();
  expect(screen.getByText('Edition of ten')).toBeTruthy();
  expect(screen.getByText('Contract ID')).toBeTruthy();
  expect(screen.getByLabelText('Genesis Art image').props.source).toEqual({ uri: 'file:///media/abc' });
  expect(screen.queryByText('Ticker')).toBeNull(); // the same as the unit already shown
});

test('Advanced offers to issue more of an IFA asset the wallet holds inflation rights for', async () => {
  const { act } = require('@testing-library/react-native');
  mockMetadata = { schema: 'IFA', ticker: 'INF', precision: 2, issuedSupply: 1000, maxSupply: 5000 };
  mockRights = 4000;
  mockCaps = { inflate: true };
  const inf = { asset_id: 'rgb:inf', ticker: 'INF', name: 'Inflatable', precision: 2, protocol: 'RGB', isRGB: true, balance: 1000 };
  const lite = open(inf).screen;
  expect(await lite.findByText('Maximum supply')).toBeTruthy();
  expect(lite.queryByLabelText('Issue more INF')).toBeNull();
  mockLevel = 'advanced';
  const { screen } = open(inf);
  fireEvent.press(await screen.findByLabelText('Issue more INF'));
  expect(screen.getByText('Issue more · up to 40 INF')).toBeTruthy();
  await act(async () => undefined);
  expect(screen.UNSAFE_getByType('InflateAssetSheet' as any).props).toEqual(expect.objectContaining({ visible: true, rights: 4000 }));
});

test('the bitcoin page hides empty accounts, names the shared test network once and opens Move funds', () => {
  mockBtc = {
    summary: { total: 0, available: 0, unavailable: 0, test: 24_758, testAvailable: 24_758 },
    networks: { onchain: 11_158, spark: 0, arkade: 13_600 },
    networkChains: { onchain: 'Mutinynet', spark: 'Regtest', arkade: 'Mutinynet' },
  };
  const { screen, navigation } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', unit: 'sats', balance: { spendable: 0 } });
  expect(screen.getByText('On-chain')).toBeTruthy();
  expect(screen.getByText('Arkade')).toBeTruthy();
  expect(screen.queryByText(/^Spark/)).toBeNull();
  expect(screen.getAllByText(/Mutinynet/)).toHaveLength(1);
  fireEvent.press(screen.getByLabelText('Move funds between your accounts'));
  expect(navigation.navigate).toHaveBeenCalledWith('MoveFunds');
});

test('before the balance loads, the bitcoin page follows the same rules with the accounts it was opened with', () => {
  const { screen } = open({ asset_id: 'BTC', ticker: 'BTC', name: 'Bitcoin', unit: 'sats', balance: { spendable: 0 }, locations: [
    { label: 'On-chain · Mutinynet (test)', amount: 48_635, unit: 'sats', network: 'onchain', chain: 'Mutinynet' },
    { label: 'Lightning · Mutinynet (test)', amount: 0, unit: 'sats', network: 'lightning', chain: 'Mutinynet' },
    { label: 'Arkade · Mutinynet (test)', amount: 25_471, unit: 'sats', network: 'arkade', chain: 'Mutinynet' },
  ] });
  expect(screen.queryByText(/Lightning/)).toBeNull();
  expect(screen.getAllByText(/Mutinynet/)).toHaveLength(1);
  expect(screen.getByLabelText('Move funds between your accounts')).toBeTruthy();
});
