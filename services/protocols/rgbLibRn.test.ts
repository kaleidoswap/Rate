const mockNative: Record<string, jest.Mock> = {};
jest.mock('../../modules/kaleido-rgb/src/native', () => ({ getNativeModule: () => mockNative }));

import { RgbLibWdkAdapter, registerWdkModule } from '@kaleidoswap/wallet-engine/adapters/wdk';
import * as KaleidoRgb from '../../modules/kaleido-rgb';
import { createRgbLibRnModule, libNetwork, rgbLibSchemas, rgbLibSubdir } from './rgbLibRn';
import { rgbOnlineOptions } from './rgbOnlineOptions';

// A stand-in for modules/kaleido-rgb: records calls, returns rgb-lib shapes.
function fakeLib() {
  const wallet = {
    goOnline: jest.fn(async () => undefined),
    getAddress: jest.fn(async () => 'tb1qrgbwallet'),
    getBtcBalance: jest.fn(async () => ({
      vanilla: { settled: 50_000, future: 60_000, spendable: 50_000 },
      colored: { settled: 3_000, future: 3_000, spendable: 3_000 },
    })),
    refresh: jest.fn(async () => ({})),
    sync: jest.fn(async () => undefined),
    listAssets: jest.fn(async () => ({
      nia: [{ assetId: 'rgb:usdt', ticker: 'USDT', name: 'Tether', precision: 6, issuedSupply: 1e12, timestamp: 0, addedAt: 0,
        balance: { settled: 40_500_000, future: 50_500_000, spendable: 40_500_000 } }],
      uda: [], cfa: [], ifa: [],
    })),
    witnessReceive: jest.fn(async () => ({ invoice: 'rgb:~/~/~/tb/w-invoice', recipientId: 'w-rid', expirationTimestamp: 1_900_000_000, batchTransferIdx: 1 })),
    blindReceive: jest.fn(async () => ({ invoice: 'rgb:~/~/~/tb/b-invoice', recipientId: 'b-rid', expirationTimestamp: null, batchTransferIdx: 2 })),
    send: jest.fn(async (_invoice: Record<string, { assignment?: unknown; witnessData?: unknown }[]>) => ({ txid: 'send-txid', batchTransferIdx: 3 })),
    sendBtc: jest.fn(async () => 'btc-txid'),
    listTransactions: jest.fn(async () => [{ transactionType: 'INCOMING', txid: 't1', received: 10_000, sent: 0, fee: 0, confirmationTime: { height: 100, timestamp: 1_700_000_000 } }]),
    listTransfers: jest.fn(async () => [{
      idx: 1, batchTransferIdx: 1, createdAt: 1_700_000_000, updatedAt: 1_700_000_100, kind: 'RECEIVE_WITNESS', status: 'WAITING_COUNTERPARTY',
      requestedAssignment: { type: 'FUNGIBLE', amount: 5_000_000 }, assignments: [{ type: 'FUNGIBLE', amount: 5_000_000 }], transportEndpoints: [],
    }]),
    listUnspents: jest.fn(async () => []),
    createUtxos: jest.fn(async () => 5),
    signPsbt: jest.fn(async (p: string) => `signed:${p}`),
    issueAssetNia: jest.fn(),
    backup: jest.fn(async () => undefined),
    backupInfo: jest.fn(async () => true),
    close: jest.fn(async () => undefined),
  };
  const lib = {
    DEFAULT_SEND_SECONDS: KaleidoRgb.DEFAULT_SEND_SECONDS,
    restoreKeys: jest.fn(async (network: string, mnemonic: string) => ({ mnemonic, network, xpub: 'x', accountXpubVanilla: 'v', accountXpubColored: 'c', masterFingerprint: 'f' })),
    decodeInvoice: jest.fn(async () => ({ recipientId: 'their-rid', transportEndpoints: ['rpcs://their-proxy'], invoice: 'i', assignment: { type: 'ANY' }, network: 'SIGNET_CUSTOM', expirationTimestamp: null })),
    Wallet: jest.fn(() => wallet),
    supportsSubdir: jest.fn(() => true),
    supportsBfa: jest.fn(() => false),
  };
  return { lib, wallet };
}

const options = { network: 'mutinynet', indexerUrl: 'https://mutinynet.example/api', transportEndpoint: 'rpcs://proxy.example/json-rpc' };
const evmChains = { '11155111': { rpcUrl: 'https://sepolia.example/rpc', minMintLockBlocks: 12, maxMintLockBlocks: 120 } };
const previousBridgeConfig = process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS;
const previousSignetBridgeConfig = process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS;

afterEach(() => {
  if (previousBridgeConfig === undefined) delete process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS;
  else process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS = previousBridgeConfig;
  if (previousSignetBridgeConfig === undefined) delete process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS;
  else process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS = previousSignetBridgeConfig;
});

test('maps app networks to rgb-lib networks; Mutinynet is a custom signet', () => {
  expect(libNetwork('mutinynet')).toBe('SIGNET_CUSTOM');
  expect(libNetwork('signet')).toBe('SIGNET');
  expect(libNetwork('mainnet')).toBe('MAINNET');
  expect(() => libNetwork('liquid')).toThrow(/Unsupported/);
});

test('the account restores keys for the network and goes online at the indexer', async () => {
  const { lib, wallet } = fakeLib();
  const { WalletManagerRgb } = createRgbLibRnModule(() => lib as any);
  const manager = new WalletManagerRgb('seed words', options);
  const account = await manager.getAccount();
  expect(lib.restoreKeys).toHaveBeenCalledWith('SIGNET_CUSTOM', 'seed words');
  expect(lib.Wallet).toHaveBeenCalledWith(expect.objectContaining({ mnemonic: 'seed words' }), { network: 'SIGNET_CUSTOM', supportedSchemas: ['NIA', 'CFA', 'UDA', 'IFA'] });
  expect(wallet.goOnline).toHaveBeenCalledWith('https://mutinynet.example/api');
  expect(await manager.getAccount()).toBe(account); // one wallet per manager
  await manager.dispose();
  expect(wallet.close).toHaveBeenCalled();
});

test('receive takes the node-style options too, and witness invoices are the default', async () => {
  const { lib, wallet } = fakeLib();
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  const invoice = await account.receiveAsset({ asset_id: 'rgb:usdt', min_confirmations: 1, duration_seconds: 3600 });
  expect(wallet.witnessReceive).toHaveBeenCalledWith('rgb:usdt', { type: 'ANY' }, 3600, ['rpcs://proxy.example/json-rpc'], 1);
  expect(invoice).toEqual(expect.objectContaining({ invoice: 'rgb:~/~/~/tb/w-invoice', recipient_id: 'w-rid' }));
  await account.receiveAsset({ assetId: null, amount: 7, witness: false });
  expect(wallet.blindReceive).toHaveBeenCalledWith(null, { type: 'FUNGIBLE', amount: 7 }, null, ['rpcs://proxy.example/json-rpc'], 1);
});

test('reception of a known collectible encodes an explicit single unit as non-fungible', async () => {
  const { lib, wallet } = fakeLib();
  wallet.listAssets.mockResolvedValueOnce({ nia: [], uda: [{ assetId: 'rgb:nft', ticker: 'NFT', precision: 0 }], cfa: [], ifa: [] } as any);
  const account = await open(lib);
  await account.listAssets();
  await expect(account.receiveAsset({ asset_id: 'rgb:nft', amount: 2 })).rejects.toThrow('Enter 1 unit to request this collectible.');
  expect(wallet.witnessReceive).not.toHaveBeenCalled();
  await account.receiveAsset({ asset_id: 'rgb:nft', amount: 1 });
  expect(wallet.witnessReceive).toHaveBeenLastCalledWith('rgb:nft', { type: 'NON_FUNGIBLE' }, null, ['rpcs://proxy.example/json-rpc'], 1);
  await account.receiveAsset({ asset_id: 'rgb:nft' });
  expect(wallet.witnessReceive).toHaveBeenLastCalledWith('rgb:nft', { type: 'ANY' }, null, ['rpcs://proxy.example/json-rpc'], 1);
});

test('send decodes the invoice and pays its recipient over the proxy it names', async () => {
  const { lib, wallet } = fakeLib();
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  await account.transfer({ token: 'rgb:usdt', recipient: 'rgb:invoice', amount: 1_000_000, witnessData: { amountSat: 1000 } });
  expect(wallet.send).toHaveBeenCalledWith({
    'rgb:usdt': [{ recipientId: 'their-rid', assignment: { type: 'FUNGIBLE', amount: 1_000_000 }, transportEndpoints: ['rpcs://their-proxy'], witnessData: { amountSat: 1000 } }],
  }, false, 2, 1);
});

test('BFA is available through the engine on test networks and uses encrypted invoices', async () => {
  const { lib, wallet } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const asset = {
    assetId: 'rgb:bridged', ticker: 'USDT', name: 'Bridged token', precision: 6,
    knownCirculatingSupply: 1_000_000_000, timestamp: 0, addedAt: 0,
    balance: { settled: 12_000_000, future: 12_000_000, spendable: 12_000_000 },
  };
  wallet.listAssets.mockResolvedValue({ nia: [], uda: [], cfa: [], ifa: [], bfa: [asset] } as any);
  process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS = JSON.stringify(evmChains);
  registerWdkModule('@utexo/wdk-wallet-rgb', () => createRgbLibRnModule(() => lib as any, { onlineOptions: rgbOnlineOptions }));
  const adapter = new RgbLibWdkAdapter();
  await adapter.connect({ protocol: 'RGB_L1', mnemonic: 'seed', dataDir: '.', ...options } as any);
  expect(lib.Wallet).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ supportedSchemas: ['NIA', 'CFA', 'UDA', 'IFA', 'BFA'] }));
  expect(rgbLibSchemas('mainnet', true)).toEqual(['NIA', 'CFA', 'UDA']);
  expect(wallet.goOnline).toHaveBeenCalledWith(options.indexerUrl, false, undefined, { evmChains });
  expect(await adapter.listAssets()).toEqual(expect.arrayContaining([expect.objectContaining({ id: asset.assetId, ticker: 'USDT' })]));
  await adapter.createInvoice({ asset: asset.assetId, assetAmount: 1_000_000 } as any);
  expect(wallet.witnessReceive).toHaveBeenCalledWith(asset.assetId, { type: 'FUNGIBLE', amount: 1_000_000 }, null, [options.transportEndpoint], 1, 'REQUIRED');
  await adapter.disconnect();
});

test('public Signet and Mutinynet use separate bridge RPCs only with a BFA native build', async () => {
  const signetChains = { '42161': { rpcUrl: 'https://arb1.arbitrum.io/rpc', minMintLockBlocks: 1200, maxMintLockBlocks: 28800 } };
  process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS = JSON.stringify(evmChains);
  delete process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS;
  const { lib, wallet } = fakeLib();
  const { WalletManagerRgb } = createRgbLibRnModule(() => lib as any, { onlineOptions: rgbOnlineOptions });
  const legacyManager = new WalletManagerRgb('seed', options);
  await legacyManager.getAccount();
  expect(wallet.goOnline).toHaveBeenLastCalledWith(options.indexerUrl);
  await legacyManager.dispose();

  lib.supportsBfa.mockReturnValue(true);
  const signetIndexer = 'https://mempool.space/signet/api';
  const signetManager = new WalletManagerRgb('seed', { ...options, network: 'signet', indexerUrl: signetIndexer });
  await signetManager.getAccount();
  expect(lib.restoreKeys).toHaveBeenLastCalledWith('SIGNET', 'seed');
  expect(wallet.goOnline).toHaveBeenLastCalledWith(signetIndexer, false, undefined, { evmChains: signetChains });
  await signetManager.dispose();
  expect(rgbOnlineOptions('mutinynet')).toEqual({ evmChains });
  delete process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS;
  expect(rgbOnlineOptions('mutinynet')?.evmChains).toHaveProperty('11155111');
  expect(rgbOnlineOptions('mainnet')).toBeUndefined();
});

test('an explicit Signet build override replaces the public Arbitrum profile', () => {
  process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS = JSON.stringify(evmChains);
  expect(rgbOnlineOptions('signet')).toEqual({ evmChains });
  process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS = '{}';
  expect(rgbOnlineOptions('signet')).toEqual({ evmChains: {} });
  process.env.EXPO_PUBLIC_RGB_L1_SIGNET_EVM_CHAINS = 'bad';
  expect(() => rgbOnlineOptions('signet')).toThrow(/Signet RGB bridge configuration is invalid/);
});

test.each([
  '{',
  '[]',
  JSON.stringify({ '0': evmChains['11155111'] }),
  JSON.stringify({ '18446744073709551616': evmChains['11155111'] }),
  JSON.stringify({ '11155111': { ...evmChains['11155111'], rpcUrl: 'http://sepolia.example' } }),
  JSON.stringify({ '11155111': { ...evmChains['11155111'], rpcUrl: 'https://user:secret@sepolia.example' } }),
  JSON.stringify({ '11155111': { ...evmChains['11155111'], maxMintLockBlocks: 1 } }),
])('invalid bridge configuration fails before opening a native wallet (%#)', async (config) => {
  process.env.EXPO_PUBLIC_RGB_L1_MUTINYNET_EVM_CHAINS = config;
  const { lib } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const { WalletManagerRgb } = createRgbLibRnModule(() => lib as any, { onlineOptions: rgbOnlineOptions });
  await expect(new WalletManagerRgb('seed', options).getAccount()).rejects.toThrow('The Mutinynet RGB bridge configuration is invalid.');
  expect(lib.Wallet).not.toHaveBeenCalled();
});

test('proxy v1 only creates invoices with enough time left for a sender operation', async () => {
  const { lib, wallet } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();

  await expect(account.receiveAsset({ durationSeconds: 600 })).rejects.toMatchObject({ code: 'RGB_INVOICE_INVALID' });
  await expect(account.receiveAsset({ duration_seconds: 900, witness: false })).rejects.toMatchObject({ code: 'RGB_INVOICE_INVALID' });
  expect(wallet.witnessReceive).not.toHaveBeenCalled();
  expect(wallet.blindReceive).not.toHaveBeenCalled();

  await account.receiveAsset({ durationSeconds: 1800 });
  expect(wallet.witnessReceive).toHaveBeenCalledWith(null, { type: 'ANY' }, 1800, [options.transportEndpoint], 1, 'REQUIRED');
  await account.receiveAsset({ duration_seconds: 604_800, witness: false });
  expect(wallet.blindReceive).toHaveBeenCalledWith(null, { type: 'ANY' }, 604_800, [options.transportEndpoint], 1, 'REQUIRED');
});

test('proxy v1 transfer uses the invoice encryption and a separate sender proxy deadline', async () => {
  const { lib, wallet } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const nowSeconds = 1_800_000_000;
  const now = jest.spyOn(Date, 'now').mockReturnValue(nowSeconds * 1000);
  const publicKey = 'ab'.repeat(32);
  const invoiceExpiry = nowSeconds + 1_800;
  try {
    lib.decodeInvoice.mockResolvedValue({
      recipientId: 'sbc:utxob:fixture', network: 'SIGNET_CUSTOM', assignment: { type: 'FUNGIBLE', amount: 25 },
      assetId: 'rgb:bridged', transportEndpoints: ['rpcs://recipient/1.0/json-rpc'],
      publicKey, encryption: 'OPTIONAL', expirationTimestamp: invoiceExpiry,
    } as any);
    const account = await open(lib);
    await account.transfer({ token: 'rgb:bridged', recipient: 'rgb:invoice', amount: 25 });
    expect(wallet.send).toHaveBeenCalledWith({
      'rgb:bridged': [{
        recipientId: 'sbc:utxob:fixture', assignment: { type: 'FUNGIBLE', amount: 25 },
        transportEndpoints: ['rpcs://recipient/1.0/json-rpc'], publicKey, encryption: 'OPTIONAL', expirationTimestamp: invoiceExpiry,
      }],
    }, false, 2, 1, nowSeconds + 1_200, options.transportEndpoint);
    expect(await account.decodeRgbInvoice('rgb:invoice')).toEqual(expect.objectContaining({ public_key: publicKey, encryption: 'OPTIONAL' }));
  } finally { now.mockRestore(); }
});

test.each(['NIA', 'CFA'] as const)('pays an open-amount %s proxy v1 invoice on mainnet', async (assetSchema) => {
  const { lib, wallet } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const assetId = 'rgb:open-amount';
  const transportEndpoints = ['rpcs://recipient/1.0/json-rpc'];
  const recipientId = 'bc:utxob:fixture';
  const publicKey = 'ab'.repeat(32);
  const expirationTimestamp = Math.floor(Date.now() / 1000) + 3600;
  lib.decodeInvoice.mockResolvedValue({
    recipientId, network: 'MAINNET', assetId, assetSchema, transportEndpoints,
    assignment: { type: 'FUNGIBLE', amount: 0 }, encryption: 'REQUIRED', publicKey, expirationTimestamp,
  } as any);
  const account = await open(lib, 'mainnet');

  expect((await account.decodeRgbInvoice('rgb:invoice')).assignment).toEqual({ type: 'Any' });
  await account.transfer({ token: assetId, recipient: 'rgb:invoice', amount: 25 });
  expect(wallet.send).toHaveBeenCalledWith({
    [assetId]: [{
      recipientId, assignment: { type: 'FUNGIBLE', amount: 25 }, transportEndpoints,
      publicKey, encryption: 'REQUIRED', expirationTimestamp,
    }],
  }, false, 2, 1, expect.any(Number), options.transportEndpoint);
});

test.each([
  [{ publicKey: null }, /proxy v1/],
  [{ transportEndpoints: [] }, /proxy v1/],
  [{ expiresInSeconds: 600 }, /15 minutes/],
  [{ assignment: { type: 'MINT_RIGHT' } }, /requests an asset right/],
])('rejects a proxy invoice the mobile wallet cannot pay: %j', async (fields, error) => {
  const { lib, wallet } = fakeLib();
  lib.supportsBfa.mockReturnValue(true);
  const { expiresInSeconds, ...invoiceFields } = fields as { expiresInSeconds?: number };
  lib.decodeInvoice.mockResolvedValue({
    recipientId: 'sbc:utxob:fixture', network: 'SIGNET_CUSTOM', assignment: { type: 'ANY' },
    publicKey: 'ab'.repeat(32), encryption: 'REQUIRED', transportEndpoints: ['rpcs://recipient/1.0/json-rpc'],
    expirationTimestamp: Math.floor(Date.now() / 1000) + (expiresInSeconds ?? 3600), ...invoiceFields,
  } as any);
  const account = await open(lib);
  await expect(account.transfer({ token: 'rgb:bridged', recipient: 'rgb:invoice', amount: 25 })).rejects.toThrow(error);
  expect(wallet.send).not.toHaveBeenCalled();
});

test('transfers read like the node’s, and refreshes are throttled', async () => {
  const { lib, wallet } = fakeLib();
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  const [t] = await account.listTransfers('rgb:usdt');
  expect(t).toEqual(expect.objectContaining({ kind: 'ReceiveWitness', status: 'WaitingCounterparty', created_at: 1_700_000_000, requested_assignment: expect.objectContaining({ value: 5_000_000 }) }));
  await account.listAssets();
  await account.listAssets();
  expect(wallet.refresh).toHaveBeenCalledTimes(1);
  await account.refreshWallet();
  expect(wallet.refresh).toHaveBeenCalledTimes(2);
  // Each refresh also syncs, so a BTC deposit shows with no pending transfer; a failed sync is only reported.
  expect(wallet.sync).toHaveBeenCalledTimes(2);
  wallet.sync.mockRejectedValueOnce(new Error('indexer down'));
  wallet.refresh.mockResolvedValueOnce({ 1: {} } as any);
  expect(await account.refreshTransfers()).toBe(true);
});

test('the engine’s RGB_L1 adapter runs on it end to end', async () => {
  const { lib, wallet } = fakeLib();
  registerWdkModule('@utexo/wdk-wallet-rgb', () => createRgbLibRnModule(() => lib as any));
  const adapter = new RgbLibWdkAdapter();
  await adapter.connect({ protocol: 'RGB_L1', mnemonic: 'seed', dataDir: '.', ...options } as any);
  expect(adapter.isConnected()).toBe(true);
  expect(await adapter.getBtcBalance()).toEqual({ confirmed: 50_000, unconfirmed: 10_000, total: 50_000 });
  const assets = await adapter.listAssets();
  expect(assets.map((a) => a.id)).toEqual(['BTC', 'rgb:usdt']);
  expect((await adapter.getReceiveAddress()).address).toBe('tb1qrgbwallet');
  const invoice = await adapter.createInvoice({ asset: 'rgb:usdt', assetAmount: 2_000_000 } as any);
  expect(invoice.invoice).toBe('rgb:~/~/~/tb/w-invoice');
  expect(wallet.witnessReceive).toHaveBeenLastCalledWith('rgb:usdt', { type: 'FUNGIBLE', amount: 2_000_000 }, null, ['rpcs://proxy.example/json-rpc'], 1);
  const txs = await adapter.listTransactions();
  expect(txs[0]).toEqual(expect.objectContaining({ id: 't1', type: 'receive', status: 'confirmed', timestamp: 1_700_000_000_000 }));
  expect((await adapter.sendBtcOnchain({ address: 'tb1qdest', amount: 1000 } as any)).txid).toBe('btc-txid');
  await adapter.disconnect();
  expect(wallet.close).toHaveBeenCalled();
});

test('every change schedules a backup; witness invoices get their output funded; invoices decode in the node’s shape', async () => {
  const { lib, wallet } = fakeLib();
  const onChange = jest.fn();
  const account = await new (createRgbLibRnModule(() => lib as any, { onChange }).WalletManagerRgb)('seed', options).getAccount();
  await account.receiveAsset({ assetId: 'rgb:usdt' });
  await account.sendTransaction({ to: 'tb1q', value: 1000 });
  await account.createUtxos();
  expect(onChange).toHaveBeenCalledTimes(3);
  // A refresh that moved a transfer counts as a change; an idle one doesn't.
  wallet.refresh.mockResolvedValueOnce({ 1: { updatedStatus: 'SETTLED' } } as any);
  await account.refreshWallet();
  expect(onChange).toHaveBeenCalledTimes(4);
  await account.refreshWallet();
  expect(onChange).toHaveBeenCalledTimes(4);
  lib.decodeInvoice.mockResolvedValue({ recipientId: 'wvout:abc', transportEndpoints: [], assetId: 'rgb:usdt', invoice: 'i',
    assignment: { type: 'FUNGIBLE', amount: 500 }, network: 'SIGNET_CUSTOM', expirationTimestamp: null } as any);
  await account.transfer({ token: 'rgb:usdt', recipient: 'rgb:witness-invoice', amount: 500 });
  expect(wallet.send).toHaveBeenLastCalledWith({ 'rgb:usdt': [expect.objectContaining({ recipientId: 'wvout:abc', witnessData: { amountSat: 1000 }, transportEndpoints: ['rpcs://proxy.example/json-rpc'] })] }, false, 2, 1);
  expect(onChange).toHaveBeenCalledTimes(5);
  expect(await account.decodeRgbInvoice('rgb:witness-invoice')).toEqual(expect.objectContaining({
    asset_id: 'rgb:usdt', recipient_id: 'wvout:abc', assignment: { type: 'Fungible', value: 500 },
  }));
});

test('a folder name in dataDir opens the wallet in its own folder; anything else uses the original one', async () => {
  expect(rgbLibSubdir('rgb-mutinynet')).toBe('rgb-mutinynet');
  expect(rgbLibSubdir('.')).toBeNull();
  expect(rgbLibSubdir('../escape')).toBeNull();
  expect(rgbLibSubdir(undefined)).toBeNull();
  const { lib } = fakeLib();
  await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', { ...options, dataDir: 'rgb-mutinynet' }).getAccount();
  expect(lib.Wallet).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ network: 'SIGNET_CUSTOM', subdir: 'rgb-mutinynet' }));
  await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', { ...options, dataDir: '.' }).getAccount();
  expect(lib.Wallet).toHaveBeenLastCalledWith(expect.anything(), expect.not.objectContaining({ subdir: expect.anything() }));
});

test('wallets open with IFA except on mainnet, where rgb-lib refuses it', async () => {
  expect(rgbLibSchemas('mainnet')).toEqual(['NIA', 'CFA', 'UDA']);
  expect(rgbLibSchemas('mutinynet')).toContain('IFA');
  const { lib, wallet } = fakeLib();
  await (await open(lib, 'mainnet')).listAssets();
  expect(lib.Wallet).toHaveBeenLastCalledWith(expect.anything(), { network: 'MAINNET', supportedSchemas: ['NIA', 'CFA', 'UDA'] });
  expect(wallet.listAssets).toHaveBeenLastCalledWith(['NIA', 'CFA', 'UDA']);
});

test('a native build that can’t open other folders never opens a wallet meant for its own folder', async () => {
  const { lib } = fakeLib();
  lib.supportsSubdir.mockReturnValue(false);
  const manager = new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', { ...options, dataDir: 'rgb-mutinynet' });
  await expect(manager.getAccount()).rejects.toThrow(/Update the app/);
  expect(lib.Wallet).not.toHaveBeenCalled();
});

test('the BTC balance Receive polls syncs with the chain first, without moving transfers', async () => {
  const { lib, wallet } = fakeLib();
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  wallet.refresh.mockClear();
  const balance = await account.syncedBtcBalance();
  expect(balance.vanilla).toEqual({ settled: 50_000, future: 60_000, spendable: 50_000 });
  expect(wallet.sync).toHaveBeenCalled();
  expect(wallet.sync.mock.invocationCallOrder[0]).toBeLessThan(wallet.getBtcBalance.mock.invocationCallOrder.at(-1)!);
  expect(wallet.getBtcBalance).toHaveBeenLastCalledWith(true);
  expect(wallet.refresh).not.toHaveBeenCalled();
});

test('rgb-lib calls never overlap, whichever caller makes them', async () => {
  const { lib, wallet } = fakeLib();
  let running = 0;
  let maxRunning = 0;
  const slow = <T,>(value: T) => async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((r) => setTimeout(r, 5));
    running -= 1;
    return value;
  };
  wallet.getAddress.mockImplementation(slow('tb1q'));
  wallet.listTransfers.mockImplementation(slow([]) as any);
  wallet.listUnspents.mockImplementation(slow([]) as any);
  wallet.backupInfo.mockImplementation(slow(false));
  wallet.refresh.mockImplementation(slow({}) as any);
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  await Promise.all([
    account.getAddress(), account.listTransfers('rgb:usdt'), account.listUnspents(),
    account.backupRequired(), account.refreshTransfers(), account.listTransfers(null),
  ]);
  expect(maxRunning).toBe(1);
});

test('a failed call does not block the ones queued after it', async () => {
  const { lib, wallet } = fakeLib();
  wallet.listUnspents.mockRejectedValueOnce(new Error('indexer down'));
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  await expect(account.listUnspents()).rejects.toThrow('indexer down');
  await expect(account.getAddress()).resolves.toBe('tb1qrgbwallet');
});

test('transfers can be refreshed on demand and cancelled; transfers carry their batch and recipient', async () => {
  const { lib, wallet } = fakeLib();
  (wallet as any).failTransfers = jest.fn(async () => true);
  const onChange = jest.fn();
  const account = await new (createRgbLibRnModule(() => lib as any, { onChange }).WalletManagerRgb)('seed', options).getAccount();
  wallet.refresh.mockResolvedValueOnce({ 1: { updatedStatus: 'WAITING_CONFIRMATIONS' } } as any);
  expect(await account.refreshTransfers()).toBe(true);
  expect(await account.refreshTransfers()).toBe(false);
  expect(wallet.refresh).toHaveBeenCalledTimes(2); // on demand: not throttled
  wallet.listTransfers.mockResolvedValueOnce([{ idx: 4, batchTransferIdx: 9, recipientId: 'rid', createdAt: 1, updatedAt: 1, kind: 'SEND',
    status: 'WAITING_COUNTERPARTY', assignments: [], transportEndpoints: [] }] as any);
  expect((await account.listTransfers('rgb:usdt'))[0]).toEqual(expect.objectContaining({ batch_transfer_idx: 9, recipient_id: 'rid' }));
  expect(await account.failTransfer(9)).toBe(true);
  expect((wallet as any).failTransfers).toHaveBeenCalledWith(9, false, false);
  expect(onChange).toHaveBeenCalledTimes(2);
});

test('collectible assets are listed by name next to NIA, and issued with optional details', async () => {
  const { lib, wallet } = fakeLib();
  wallet.listAssets.mockResolvedValue({
    nia: [], uda: [], ifa: [],
    cfa: [{ assetId: 'rgb:art', name: 'Art', precision: 0, issuedSupply: 10, timestamp: 0, addedAt: 0, balance: { settled: 10, future: 10, spendable: 10 } }],
  } as any);
  (wallet as any).issueAssetCfa = jest.fn(async () => ({ assetId: 'rgb:art', name: 'Art' }));
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  const listed = await account.listAssets();
  expect(wallet.listAssets).toHaveBeenCalledWith(['NIA', 'CFA', 'UDA', 'IFA']);
  expect(listed.nia).toEqual([expect.objectContaining({ assetId: 'rgb:art', ticker: 'Art' })]);
  await account.issueAssetCfa({ name: 'Art', details: '', precision: 0, amounts: [10] });
  expect((wallet as any).issueAssetCfa).toHaveBeenCalledWith('Art', null, 0, [10], null);
});

const open = async (lib: any, network = 'mutinynet') =>
  new (createRgbLibRnModule(() => lib).WalletManagerRgb)('seed', { ...options, network }).getAccount();

test('capabilities follow what the native wallet has; IFA is off on mainnet', async () => {
  const { lib, wallet } = fakeLib();
  expect((await open(lib)).capabilities()).toEqual({ metadata: false, issueUda: false, issueIfa: false, inflate: false, drain: false, deleteTransfers: false });
  Object.assign(wallet, { getAssetMetadata: jest.fn(), issueAssetUda: jest.fn(), issueAssetIfa: jest.fn(), inflate: jest.fn(), drainTo: jest.fn(), deleteTransfers: jest.fn() });
  expect((await open(lib)).capabilities()).toEqual({ metadata: true, issueUda: true, issueIfa: true, inflate: true, drain: true, deleteTransfers: true });
  expect((await open(lib, 'mainnet')).capabilities()).toEqual(expect.objectContaining({ issueIfa: false, inflate: false, drain: true }));
});

test('metadata carries the media file of a collectible', async () => {
  const { lib, wallet } = fakeLib();
  const media = { filePath: '/data/media/abc', mime: 'image/png', digest: 'abc' };
  (wallet as any).getAssetMetadata = jest.fn(async () => ({ assetSchema: 'CFA', name: 'Art', precision: 0, initialSupply: 10, timestamp: 1 }));
  wallet.listAssets.mockResolvedValue({ nia: [], uda: [], ifa: [], cfa: [{ assetId: 'rgb:art', name: 'Art', media }] } as any);
  const account = await open(lib);
  expect(await account.getAssetMetadata('rgb:art')).toEqual(expect.objectContaining({ assetId: 'rgb:art', assetSchema: 'CFA', initialSupply: 10, media }));
  expect(await account.getAssetMetadata('rgb:other')).not.toHaveProperty('media');
});

test('UDA and IFA issuance, inflation rights and inflating', async () => {
  const { lib, wallet } = fakeLib();
  Object.assign(wallet, {
    issueAssetUda: jest.fn(async () => ({ assetId: 'rgb:nft' })),
    issueAssetIfa: jest.fn(async () => ({ assetId: 'rgb:ifa' })),
    inflate: jest.fn(async () => ({ txid: 'inflate-tx', batchTransferIdx: 7 })),
  });
  wallet.listUnspents.mockResolvedValue([
    { utxo: {}, pendingBlinded: 0, rgbAllocations: [{ assetId: 'rgb:ifa', assignment: { type: 'INFLATION_RIGHT', amount: 300 }, settled: true }, { assetId: 'rgb:ifa', assignment: { type: 'FUNGIBLE', amount: 5 }, settled: true }] },
    { utxo: {}, pendingBlinded: 0, rgbAllocations: [{ assetId: 'rgb:ifa', assignment: { type: 'INFLATION_RIGHT', amount: 200 }, settled: true }] },
  ] as any);
  const account = await open(lib);
  await account.issueAssetUda({ ticker: 'NFT', name: 'One', details: '', mediaFilePath: '/tmp/a.png' });
  expect((wallet as any).issueAssetUda).toHaveBeenCalledWith('NFT', 'One', null, 0, '/tmp/a.png', []);
  await account.issueAssetIfa({ ticker: 'IFA', name: 'Inflatable', precision: 2, amounts: [100], inflationAmounts: [500] });
  expect((wallet as any).issueAssetIfa).toHaveBeenCalledWith('IFA', 'Inflatable', 2, [100], [500], null);
  expect(await account.inflationRights('rgb:ifa')).toBe(500);
  expect(await account.inflationRights('rgb:none')).toBe(0);
  await account.inflate({ assetId: 'rgb:ifa', inflationAmounts: [50], feeRate: 4 });
  expect((wallet as any).inflate).toHaveBeenCalledWith('rgb:ifa', [50], 4, 1);
});

test('drain sends to the address at the fee rate, the default one when none is chosen', async () => {
  const { lib, wallet } = fakeLib();
  const drainTo = jest.fn(async (..._args: unknown[]) => 'drain-tx');
  (wallet as any).drainTo = drainTo;
  const account = await open(lib);
  expect(await account.drainTo({ address: 'tb1qdest', feeRate: 3 })).toBe('drain-tx');
  expect(drainTo).toHaveBeenCalledWith('tb1qdest', 3);
  await account.drainTo({ address: 'tb1qdest' });
  expect(drainTo).toHaveBeenLastCalledWith('tb1qdest', 2);
});

test('failed transfers are removed one by one or all together; collectibles are sent whole', async () => {
  const { lib, wallet } = fakeLib();
  (wallet as any).deleteTransfers = jest.fn(async () => true);
  const account = await open(lib);
  expect(await account.deleteTransfer(4)).toBe(true);
  expect((wallet as any).deleteTransfers).toHaveBeenCalledWith(4, false);
  await account.deleteFailedTransfers();
  expect((wallet as any).deleteTransfers).toHaveBeenLastCalledWith(null, false);
  wallet.listAssets.mockResolvedValue({ nia: [], cfa: [], ifa: [], uda: [{ assetId: 'rgb:nft', ticker: 'NFT', name: 'One', precision: 0 }] } as any);
  expect((await account.listAssets()).nia).toEqual([expect.objectContaining({ assetId: 'rgb:nft', issuedSupply: 1 })]);
  await account.transfer({ token: 'rgb:nft', recipient: 'rgb:invoice', amount: 1 });
  expect(wallet.send.mock.calls.at(-1)![0]['rgb:nft'][0].assignment).toEqual({ type: 'NON_FUNGIBLE' });
});

test('over kaleido-rgb’s own Wallet: every feature is offered and calls reach the native module as it reads them', async () => {
  const keys = { mnemonic: 'seed', xpub: 'x', accountXpubVanilla: 'v', accountXpubColored: 'c', masterFingerprint: 'f', witnessVersion: 'TAPROOT' };
  Object.assign(mockNative, {
    restoreKeys: jest.fn(async () => keys),
    walletDirState: jest.fn(async () => ({ exists: false, hasManifest: false, hasBdkDb: false, hasLegacyBdkBackup: false })),
    openWallet: jest.fn(async () => 3),
    goOnline: jest.fn(async () => undefined),
    drainTo: jest.fn(async () => 'drain-tx'),
    issueAssetIfa: jest.fn(async () => ({ assetId: 'rgb:ifa' })),
    inflate: jest.fn(async () => ({ txid: 'inflate-tx', batchTransferIdx: 1, entropy: '0' })),
    deleteTransfers: jest.fn(async () => true),
  });
  const account = await open(KaleidoRgb);
  expect(account.capabilities()).toEqual({ metadata: true, issueUda: true, issueIfa: true, inflate: true, drain: true, deleteTransfers: true });
  expect(mockNative.openWallet).toHaveBeenCalledWith(expect.objectContaining({ network: 'SIGNET_CUSTOM', supportedSchemas: ['NIA', 'CFA', 'UDA', 'IFA'] }));
  await account.drainTo({ address: 'tb1qdest', feeRate: 4 });
  expect(mockNative.drainTo).toHaveBeenCalledWith(3, { address: 'tb1qdest', feeRate: 4 });
  await account.issueAssetIfa({ ticker: 'IFA', name: 'Inflatable', precision: 2, amounts: [100], inflationAmounts: [500] });
  expect(mockNative.issueAssetIfa).toHaveBeenCalledWith(3, { ticker: 'IFA', name: 'Inflatable', precision: 2, amounts: [100], inflationAmounts: [500], rejectListUrl: null });
  await account.inflate({ assetId: 'rgb:ifa', inflationAmounts: [50] });
  expect(mockNative.inflate).toHaveBeenCalledWith(3, { assetId: 'rgb:ifa', inflationAmounts: [50], feeRate: 2, minConfirmations: 1 });
  await account.deleteTransfer(5);
  expect(mockNative.deleteTransfers).toHaveBeenCalledWith(3, { batchTransferIdx: 5, noAssetOnly: false });
  const mainnet = await open(KaleidoRgb, 'mainnet');
  expect(mainnet.capabilities()).toEqual(expect.objectContaining({ issueIfa: false, inflate: false, drain: true }));
  expect(mockNative.openWallet).toHaveBeenLastCalledWith(expect.objectContaining({ network: 'MAINNET', supportedSchemas: ['NIA', 'CFA', 'UDA'] }));
});

test('failed startup closes the native wallet before retry', async () => {
  const { lib, wallet } = fakeLib();
  wallet.goOnline.mockRejectedValueOnce(new Error('indexer unavailable'));
  const manager = new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('failed-seed', options);
  await expect(manager.getAccount()).rejects.toThrow('indexer unavailable');
  expect(wallet.close).toHaveBeenCalledTimes(1);
  await expect(manager.getAccount()).resolves.toBeDefined();
  await manager.dispose();
});


test.each(['wvout:abc', 'sbc:wvout:BWQcnLsM-~4IGU1b-E8QaVA4-b1bjJi2-JV1~9kh-~Prw0pl-RxG1tRQ', 'bc:wvout:abc', 'tb:wvout:abc'])(
  'funds witness outputs for chain-prefixed native recipients: %s', async recipientId => {
    const { lib, wallet } = fakeLib();
    lib.decodeInvoice.mockResolvedValue({ network: 'SIGNET_CUSTOM', recipientId, transportEndpoints: [], assignment: { type: 'FUNGIBLE', amount: 25 } } as any);
    const account = await open(lib);
    await account.transfer({ token: 'rgb:asset', recipient: 'rgb:invoice', amount: 25 });
    expect(wallet.send).toHaveBeenCalledWith({ 'rgb:asset': [expect.objectContaining({ recipientId, witnessData: { amountSat: 1000 } })] }, false, 2, 1);
  },
);

test('a chain-prefixed blinded recipient must not get a witness output', async () => {
  const { lib, wallet } = fakeLib();
  lib.decodeInvoice.mockResolvedValue({ network: 'SIGNET_CUSTOM', recipientId: 'sbc:utxob:abc', transportEndpoints: [], assignment: { type: 'FUNGIBLE', amount: 25 } } as any);
  await (await open(lib)).transfer({ token: 'rgb:asset', recipient: 'rgb:invoice', amount: 25 });
  expect(wallet.send.mock.calls[0][0]['rgb:asset'][0].witnessData).toBeUndefined();
});


test.each([
  [{ expirationTimestamp: 1 }, /expired/],
  [{ network: 'SIGNET' }, /different network/],
  [{ network: 'MAINNET' }, /different network/],
  [{ assetId: 'rgb:other' }, /different asset/],
  [{ assignment: { type: 'FUNGIBLE', amount: 99 } }, /different amount/],
])('rejects invalid invoice before native send: %j', async (fields, error) => {
  const { lib, wallet } = fakeLib();
  const decoded = await lib.decodeInvoice();
  lib.decodeInvoice.mockResolvedValue({ ...decoded, ...fields } as any);
  const account = await open(lib);
  await expect(account.transfer({ token: 'rgb:usdt', recipient: 'invoice', amount: 25 })).rejects.toThrow(error);
  expect(wallet.send).not.toHaveBeenCalled();
});

test('preserves the invoice deadline in native send', async () => {
  const { lib, wallet } = fakeLib();
  const decoded = await lib.decodeInvoice();
  const deadline = Math.floor(Date.now() / 1000) + 600;
  lib.decodeInvoice.mockResolvedValue({ ...decoded, expirationTimestamp: deadline } as any);
  const account = await open(lib);
  await account.transfer({ token: 'rgb:usdt', recipient: 'invoice', amount: 25 });
  expect(wallet.send).toHaveBeenCalledWith(expect.anything(), false, 2, 1, deadline);
});

test('phone requests use the bound native wallet, recheck approval at dispatch and schedule its normal backup', async () => {
  const { lib, wallet } = fakeLib();
  const backup = jest.fn();
  const manager = new (createRgbLibRnModule(() => lib as any, { onChange: backup }).WalletManagerRgb)('seed', options);
  const account = await manager.getAccount();
  const request = { token: 'rgb:asset', recipient: 'invoice', amount: 25 };
  await expect(account.transfer(request, () => { throw new Error('revoked'); })).rejects.toThrow('revoked');
  expect(wallet.send).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
  await account.transfer(request, () => undefined);
  expect(wallet.send).toHaveBeenCalledTimes(1);
  expect(backup).toHaveBeenCalledTimes(1);
  await manager.dispose();
});

test('an invoice expiring while queued behind a backup is never sent', async () => {
  const { lib, wallet } = fakeLib();
  const account = await open(lib);
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  let release!: () => void;
  wallet.backup.mockImplementationOnce(() => new Promise<undefined>(resolve => { release = () => resolve(undefined); }));
  const backup = account.backup('/test/backup', 'password');
  await Promise.resolve();
  const decoded = await lib.decodeInvoice();
  lib.decodeInvoice.mockResolvedValue({ ...decoded, expirationTimestamp: 1_800_000_001 } as any);
  const send = account.transfer({ token: 'rgb:usdt', recipient: 'invoice', amount: 25 });
  await Promise.resolve();
  now.mockReturnValue(1_800_000_002_000);
  release();
  try {
    await backup;
    await expect(send).rejects.toMatchObject({ code: 'RGB_INVOICE_INVALID' });
    expect(wallet.send).not.toHaveBeenCalled();
  } finally { now.mockRestore(); }
});

test('a failed goOnline closes the native wallet and reports why, with its ERR_RGB_* code', async () => {
  const { lib, wallet } = fakeLib();
  const events: string[] = [];
  wallet.goOnline.mockRejectedValueOnce(Object.assign(new Error('Indexer: connection refused'), { code: 'ERR_RGB_INDEXER' }));
  const manager = new (createRgbLibRnModule(() => lib as any, { onEvent: (stage, detail) => events.push(`${stage}:${detail}`) }).WalletManagerRgb)('seed', options);
  await expect(manager.getAccount()).rejects.toMatchObject({ code: 'ERR_RGB_INDEXER' });
  expect(wallet.close).toHaveBeenCalled();
  expect(events.some((e) => e.startsWith('go_online_failed:ERR_RGB_INDEXER: Indexer: connection refused'))).toBe(true);
  // The next try opens it again.
  await expect(manager.getAccount()).resolves.toBeTruthy();
  expect(lib.Wallet).toHaveBeenCalledTimes(2);
});

test('a runtime lock left by an earlier run is cleared before opening, never while this runtime has the wallet open', async () => {
  const { lib } = fakeLib();
  lib.restoreKeys.mockImplementation(async (network: string, mnemonic: string) => ({ mnemonic, network, xpub: 'x', accountXpubVanilla: 'v', accountXpubColored: 'c', masterFingerprint: 'aa11bb22' }));
  const clearStaleLock = jest.fn(async () => true);
  const events: string[] = [];
  const mod = createRgbLibRnModule(() => lib as any, { clearStaleLock, onEvent: (stage) => events.push(stage) });
  const first = new mod.WalletManagerRgb('seed', { ...options, dataDir: 'rgb-mutinynet-signetcustom' });
  await first.getAccount();
  expect(clearStaleLock).toHaveBeenCalledWith('rgb-mutinynet-signetcustom', 'aa11bb22');
  expect(events).toEqual(expect.arrayContaining(['open_start', 'stale_lock_cleared', 'online']));
  // Same folder while it is open here: its lock may be live.
  await new mod.WalletManagerRgb('seed', { ...options, dataDir: 'rgb-mutinynet-signetcustom' }).getAccount();
  expect(clearStaleLock).toHaveBeenCalledTimes(1);
  await first.dispose();
  await new mod.WalletManagerRgb('seed', { ...options, dataDir: 'rgb-mutinynet-signetcustom' }).getAccount();
  expect(clearStaleLock).toHaveBeenCalledTimes(1); // the second manager still has it open
});

test('an open that never finishes fails with ERR_RGB_OPEN_TIMEOUT instead of spinning forever, and is closed when it ends', async () => {
  const { lib, wallet } = fakeLib();
  let finish: () => void = () => undefined;
  wallet.goOnline.mockImplementationOnce(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
  const manager = new (createRgbLibRnModule(() => lib as any, { openTimeoutMs: 20 }).WalletManagerRgb)('seed', options);
  await expect(manager.getAccount()).rejects.toMatchObject({ code: 'ERR_RGB_OPEN_TIMEOUT', message: expect.stringMatching(/mutinynet\.example/) });
  await manager.dispose();
  finish();
  await new Promise((r) => setTimeout(r, 0));
  expect(wallet.close).toHaveBeenCalled();
});

test('a WebRGB request revoked in the native queue cannot allocate or send', async () => {
  const { lib, wallet } = fakeLib();
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  let release!: () => void;
  const syncing = new Promise<void>(resolve => { release = resolve; });
  wallet.sync.mockImplementationOnce(async () => { await syncing; return undefined; });
  const pendingSync = account.syncWallet();
  let allowed = true;
  const guard = () => { if (!allowed) throw new Error('Request expired'); };
  const receive = account.receiveAsset({ amount: 4, witness: true }, guard);
  const create = account.createReviewedUtxos(2, 1000, 2, async () => {}, guard);
  const send = account.transfer({ token: 'rgb:usdt', recipient: 'rgb:invoice', amount: 25 }, guard);
  const finished = Promise.allSettled([receive, create, send]);
  allowed = false;
  release();
  await pendingSync;
  const results = await finished;
  expect(results.map(r => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(wallet.witnessReceive).not.toHaveBeenCalled();
  expect(wallet.createUtxos).not.toHaveBeenCalled();
  expect(wallet.send).not.toHaveBeenCalled();
});

test('the reviewed UTXO transaction signs exactly the inspected PSBT, and rejection leaves it unsigned', async () => {
  const { lib, wallet } = fakeLib();
  const outputs = [{ amountSat: 10000, address: 'test-output' }];
  const prepared = { outputs, feeSat: 321, psbt: 'exact-native-psbt' };
  const finishCreateUtxos = jest.fn(async () => 1);
  Object.assign(wallet, { previewCreateUtxos: jest.fn(async () => prepared), finishCreateUtxos });
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  const guard = jest.fn();
  const review = jest.fn(async () => {});
  expect(await account.createReviewedUtxos(2, 10000, 2, review, guard)).toBe(1);
  expect(review).toHaveBeenCalledWith({ outputs, feeSat: 321 });
  expect(finishCreateUtxos).toHaveBeenCalledWith(prepared.psbt);
  review.mockRejectedValueOnce(new Error('declined'));
  await expect(account.createReviewedUtxos(2, 10000, 2, review, guard)).rejects.toThrow('declined');
  expect(finishCreateUtxos).toHaveBeenCalledTimes(1);
});

test('pre-deposit proof binds the exact invoice to the matching incoming consignment before a txid exists', async () => {
  const { lib, wallet } = fakeLib();
  const row = { invoiceString: 'rgb:full/invoice', kind: 'RECEIVE_WITNESS', status: 'WAITING_COUNTERPARTY',
    idx: 45, batchTransferIdx: 7, recipientId: 'their-rid', consignmentPath: '/private/proof', txid: null };
  const listTransfers = jest.fn().mockResolvedValue([row]);
  const checkedMint = jest.fn().mockResolvedValue({ assetId: 'rgb:bfa', amount: '100', opid: 'opid' });
  Object.assign(wallet, { listTransfers, checkedMint });
  Object.assign(lib, { supportsReceivedMint: () => true });
  lib.supportsBfa.mockReturnValue(true);
  const account = await new (createRgbLibRnModule(() => lib as any).WalletManagerRgb)('seed', options).getAccount();
  expect(account.supportsReceivedMint()).toBe(true);
  const guard = jest.fn();
  const proof = await account.getReceivedMintForInvoice(row.invoiceString, guard);
  expect(proof).toMatchObject({ network: options.network, invoice: row.invoiceString, assetId: 'rgb:bfa' });
  expect(proof).not.toHaveProperty('txid');
  expect(checkedMint).toHaveBeenCalledWith('their-rid', row.consignmentPath);
  expect(wallet.refresh).toHaveBeenCalledWith(undefined, expect.arrayContaining([{ status: 'WAITING_COUNTERPARTY', incoming: true }]), false);
  await expect(account.getReceivedMintForInvoice('rgb:same-recipient/different-invoice', guard)).rejects.toThrow('Unknown');
  wallet.refresh.mockResolvedValueOnce({ 7: { failure: { code: 'PROXY_ERROR' }, updatedStatus: null } });
  await expect(account.getReceivedMintForInvoice(row.invoiceString, guard)).rejects.toThrow('could not verify');
  expect(checkedMint).toHaveBeenCalledTimes(1);
  checkedMint.mockResolvedValueOnce(null);
  expect(await account.getReceivedMintForInvoice(row.invoiceString, guard)).toBeNull();
  listTransfers.mockResolvedValue([row, { ...row, invoiceString: 'rgb:another-invoice-for-the-same-recipient' }]);
  await expect(account.getReceivedMintForInvoice(row.invoiceString, guard)).rejects.toThrow('ambiguous');
  listTransfers.mockResolvedValue([{ ...row, status: 'FAILED' }]);
  await expect(account.getReceivedMintForInvoice(row.invoiceString, guard)).rejects.toThrow('failed');
});
