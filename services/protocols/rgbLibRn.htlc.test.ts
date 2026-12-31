jest.mock('../../modules/kaleido-rgb/src/native', () => ({ getNativeModule: () => null }))
import { createRgbLibRnModule } from './rgbLibRn'

const lock = { consignment: 'c', txid: 't', vout: 0, recipientId: 'r', blinding: '18446744073709551615', minConfirmations: 1, assetId: 'rgb:usdt', assetSchema: 'BFA' as const, amount: 5 }
const spend = { psbt: 'p', assetId: 'rgb:usdt', outputIndex: 1, amount: 5, txid: 't', vout: 0 }
const fungible = (amount: number) => ({ type: 'FUNGIBLE', amount })
const prepared = (amount = 5, vout = 1) => ({ operationId: 'new', coloredPsbt: 'colored', allocations: [{ assetId: 'rgb:usdt', vout, assignment: fungible(amount) }] })

async function account(overrides: Record<string, jest.Mock>) {
  const wallet: Record<string, jest.Mock> = {
    goOnline: jest.fn(async () => undefined), refresh: jest.fn(async () => ({})), listAssets: jest.fn(async () => ({})), listTransfers: jest.fn(async () => []),
    htlcAbort: jest.fn(async () => undefined), htlcApply: jest.fn(async () => undefined), htlcProvideReceive: jest.fn(async () => undefined), ...overrides,
  }
  const lib = {
    DEFAULT_SEND_SECONDS: 3600, restoreKeys: async () => ({ mnemonic: 'm' }), Wallet: jest.fn(() => wallet), supportsSubdir: () => true, supportsBfa: () => true, supportsHtlc: () => true,
  }
  const { WalletManagerRgb } = createRgbLibRnModule(() => lib as any)
  const acc = await new WalletManagerRgb('seed', { network: 'mutinynet', indexerUrl: 'https://i.example', transportEndpoint: 'rpcs://p.example' }).getAccount()
  return { acc, wallet }
}

test('locks USDT without a proxy, keeping every digit of the blinding', async () => {
  const { acc, wallet } = await account({ send: jest.fn(async () => ({ txid: 'locked' })) })
  expect(acc.supportsHtlc()).toBe(true)
  await expect(acc.lockHtlc({ assetId: 'rgb:usdt', amount: 5, recipientId: 'r', blinding: lock.blinding, htlcSat: 1000, minConfirmations: 2, feeRate: 3 })).resolves.toBe('locked')
  expect(wallet.send).toHaveBeenCalledWith({ 'rgb:usdt': [{
    recipientId: 'r', assignment: fungible(5), witnessData: { amountSat: 1000, blinding: '18446744073709551615' }, transportEndpoints: [], encryption: 'UNSUPPORTED',
  }] }, true, 3, 2)
})

test('waits for confirmations, and refuses a lock of another amount', async () => {
  const accept = jest.fn().mockRejectedValueOnce(new Error('InsufficientConfirmations')).mockResolvedValueOnce([fungible(4)]).mockResolvedValue([fungible(5)])
  const { acc } = await account({ htlcAcceptLock: accept })
  await expect(acc.acceptHtlcLock(lock)).resolves.toBe(false)
  await expect(acc.acceptHtlcLock(lock)).rejects.toThrow('agreed amount')
  await expect(acc.acceptHtlcLock(lock)).resolves.toBe(true)
})

test('drops an older spend that was never sent, and refuses to replace one that was', async () => {
  const list = jest.fn().mockResolvedValueOnce([{ operationId: 'old', status: 'PREPARED', broadcast: 'NOT_ATTEMPTED', txid: 'x' }]).mockResolvedValueOnce([{ operationId: 'new', txid: 'y' }])
    .mockResolvedValue([{ operationId: 'old', status: 'PREPARED', broadcast: 'ATTEMPTED', txid: 'x' }])
  const { acc, wallet } = await account({ htlcOperationsSpending: list, htlcPrepareSpend: jest.fn(async () => prepared()) })
  await expect(acc.prepareHtlcSpend(spend)).resolves.toMatchObject({ operationId: 'new', txid: 'y' })
  expect(wallet.htlcAbort).toHaveBeenCalledWith('old')
  await expect(acc.prepareHtlcSpend(spend)).rejects.toThrow('already sent x')
})

test.each([[4, 1], [5, 0]])('drops a spend assigning %s to output %s', async (amount, vout) => {
  const { acc, wallet } = await account({
    htlcOperationsSpending: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([{ operationId: 'new', txid: 'y' }]), htlcPrepareSpend: jest.fn(async () => prepared(amount, vout)),
  })
  await expect(acc.prepareHtlcSpend(spend)).rejects.toThrow('whole swap amount')
  expect(wallet.htlcAbort).toHaveBeenCalledWith('new')
})

test('finishing twice is safe once the payout has the consignment', async () => {
  const { acc, wallet } = await account({
    htlcOperation: jest.fn().mockResolvedValueOnce({ operationId: 'op', status: 'PREPARED' }).mockResolvedValue({ operationId: 'op', status: 'APPLIED' }),
    listTransfers: jest.fn(async () => [{ kind: 'RECEIVE_WITNESS', status: 'WAITING_CONFIRMATIONS', txid: 'y' }]),
  })
  await acc.finishHtlcSpend('y', 'rgb:usdt')
  wallet.htlcProvideReceive.mockRejectedValue(new Error('Cannot provide'))
  await acc.finishHtlcSpend('y', 'rgb:usdt')
  expect(wallet.htlcApply).toHaveBeenCalledTimes(1)
  await expect(acc.finishHtlcSpend('z', 'rgb:usdt')).rejects.toThrow('Cannot provide')
})

test('finds its own lock, and gives a payout address', async () => {
  const { acc, wallet } = await account({
    listTransfers: jest.fn(async () => [{ kind: 'SEND', status: 'FAILED', recipientId: 'r', txid: 'no' }, { kind: 'SEND', status: 'WAITING_CONFIRMATIONS', recipientId: 'r', txid: 'yes' }]),
    witnessReceive: jest.fn(async () => ({ address: 'tb1ppayout' })),
  })
  await expect(acc.htlcLockTxid('rgb:usdt', 'r')).resolves.toBe('yes')
  await expect(acc.htlcLockTxid('rgb:usdt', 'other')).resolves.toBeNull()
  await expect(acc.htlcPayoutAddress('rgb:usdt')).resolves.toBe('tb1ppayout')
  expect(wallet.witnessReceive.mock.calls[0][3]).toEqual([])
})
