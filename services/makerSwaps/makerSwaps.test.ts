jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../protocols', () => ({ protocolManager: { getAdapterIfAvailable: jest.fn() } }))
jest.mock('../DatabaseService', () => ({ __esModule: true, default: { getInstance: jest.fn() } }))
jest.mock('../protocols/rgbL1', () => ({ loadRgbL1Host: jest.fn() }))
jest.mock('light-bolt11-decoder', () => ({
  decode: (invoice: string) => {
    const [, sats, hash] = /_(\d+)_([0-9a-f]{64})$/.exec(invoice)!
    return { sections: [{ name: 'amount', value: `${sats}000` }, { name: 'payment_hash', value: hash }] }
  },
}))
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { RawTx, Transaction } from '@scure/btc-signer'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { Esplora, RefusedTransaction, spentOutpoints } from './chain'
import type { SwapContext } from './context'
import { swapReceives } from './index'
import { createPair, payPair } from './pair'
import { createReverse, createSubmarine, fundSubmarine } from './create'
import { swapPhase } from './phase'
import { advanceSwap } from './settle'
import { getSwap, listSwaps, readSecret, updateSwap, type MakerSwap } from './store'

const MAKER = 'https://maker.example/v2'
const USDT = 'rgb:usdt'
const LOCK = 'a1'.repeat(32)
const OTHER = 'b2'.repeat(32)
const HASH = 'c3'.repeat(32)
const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

/** A transaction spending the lock, as the SDK would return it. */
function spendOf(txid: string, index: number) {
  const raw = RawTx.encode({
    version: 2, segwitFlag: true, lockTime: 0,
    inputs: [{ txid: hexToBytes(txid), index, finalScriptSig: new Uint8Array(), sequence: 0xfffffffd }],
    outputs: [{ amount: 900n, script: hexToBytes(`0014${'11'.repeat(20)}`) }], witnesses: [[new Uint8Array(64)]],
  })
  return { hex: () => bytesToHex(raw), txid: () => Transaction.fromRaw(raw, { allowUnknownInputs: true }).id }
}

/** A chain, a maker and a wallet that remember what was asked of them. */
function world() {
  const state = {
    tip: 1000, status: 'swap.created', txs: {} as Record<string, any>, spends: {} as Record<string, { txid: string; confirmed: boolean }>,
    broadcast: [] as string[], reverseTx: undefined as string | undefined, makerDown: false, partialSig: true,
    operations: {} as Record<string, any>, calls: [] as string[], lockAmount: undefined as bigint | undefined, broadcastFails: false, feeRate: 2, htlcSat: 1000n, claimFeeRate: 2n, claimFunding: undefined as any,
  }
  const spend = spendOf(LOCK, 0)
  const rgbLock = (amount: bigint) => ({
    assetId: USDT, amount, recipientId: 'recipient', blinding: '18446744073709551615', htlcSat: state.htlcSat, claimFeeRate: state.claimFeeRate, minConfirmations: 1, cooperativeRefund: 'v1',
  })
  const client = {
    getSubmarinePairs: async () => ({ pairs: new Map([
      ['BTC', new Map([['BTC', { hash: 'h', rate: 1, limits: { minimal: 10_000n, maximal: 900_000n }, fees: { percentage: 0.5, minerFees: 500n } }]])],
      ['USDT-RGB', new Map([['BTC', { hash: 'h', rate: 0.002, limits: { minimal: 10_000_000n, maximal: 600_000_000n }, fees: { percentage: 0.5, minerFees: 1000n } }]])],
    ]) }),
    getReversePairs: async () => ({ pairs: new Map([['BTC', new Map([
      ['BTC', { hash: 'h', rate: 1, limits: { minimal: 10_000n, maximal: 900_000n }, fees: { percentage: 0.5, minerFees: { lockup: 500n, claim: 200n } } }],
      ['USDT-RGB', { hash: 'h', rate: 500, limits: { minimal: 10_000n, maximal: 900_000n }, fees: { percentage: 0.5, minerFees: { lockup: 1_000_000n, claim: 200n } } }],
    ])]]) }),
    swapRestoreIndex: jest.fn(async () => ({ index: 6n })),
    createSwap: jest.fn(async (r: any) => {
      const usdt = !!r.rgbContractId
      const amount = state.lockAmount ?? (usdt ? 50_750_000n : 101_000n)
      return { id: 'sub1', address: 'lockaddr', expectedAmount: amount, timeoutBlockHeight: 1100n, swapAuth: 'auth', rgb: usdt ? rgbLock(amount) : undefined }
    }),
    createReverseSwap: jest.fn(async (r: any) => {
      const usdt = !!r.rgbContractId
      const amount = state.lockAmount ?? (usdt ? 48_750_000n : 99_000n)
      return {
        id: 'rev1', invoice: `lntbs1_${r.invoiceAmount}_${r.preimageHash}`, lockupAddress: 'lockaddr', timeoutBlockHeight: 1100,
        onchainAmount: amount, swapAuth: 'auth', rgb: usdt ? rgbLock(amount) : undefined,
      }
    }),
    getSwap: async () => { if (state.makerDown) throw new Error('down'); return { status: state.status } },
    getReverseTx: async () => { if (!state.reverseTx) throw new Error('none'); return { id: state.reverseTx } },
    getReverseRgbLock: async () => ({ consignment: 'maker-consignment', txid: LOCK, vout: 0 }),
    postSubmarineRgbLock: jest.fn(async () => undefined),
    getRgbRefundPartialSig: jest.fn(async () => { if (!state.partialSig) throw new Error('refused'); return {} }),
  }
  const template = (amount: bigint) => ({ psbt: 'psbt', swapOutpoint: `${LOCK}:0`, paymentOutputIndex: 1, assetId: USDT, amount })
  const prepared = (kind: string, amount: bigint) => {
    state.calls.push(kind)
    return {
      template: () => template(amount),
      finalizeClaim: () => ({ transaction: spend }), finalizeRefund: () => ({ transaction: spend }),
      beginCooperativeRefund: () => ({ request: () => ({}), complete: () => ({ transaction: spend }) }),
    }
  }
  const script = (response: any) => {
    const amount = response.expectedAmount ?? response.onchainAmount
    return {
      constructClaim: async (_: unknown, p: any) => { state.calls.push(p.options.cooperative ? 'claim:coop' : 'claim:script'); return spend },
      constructRefund: async (p: any) => { state.calls.push(p.options.cooperative ? 'refund:coop' : 'refund:script'); return spend },
      prepareRgbClaim: async (p: any) => { state.claimFunding = p.funding; return prepared('rgb-claim', amount) },
      prepareRgbRefund: async (p: any) => { state.claimFunding = p.funding; return prepared('rgb-refund:script', amount) },
      prepareRgbCooperativeRefund: async () => prepared('rgb-refund:coop', amount),
    }
  }
  const sdk: any = {
    Network: { Mainnet: 2, Signet: 3 }, BitcoinChain: { Bitcoin: 0, BitcoinSignet: 3 }, Chain: { Bitcoin: { new: (c: number) => c } }, Currency: { Btc: 0, UsdtRgb: 3 },
    SwapMasterKey: { fromWalletMnemonic: () => ({ masterXpub: () => 'xpub', deriveSwapKey: (i: bigint) => ({ public_: () => `pub${i}` }) }) },
    SwapScript: { fromReverse: (_: unknown, r: any) => script(r), fromSubmarine: (_: unknown, r: any) => script(r) },
    validateReverseTimeoutHeadroom: jest.fn(), validateSubmarineRefundTimeout: jest.fn(),
    Preimage: { fromBytes: (b: ArrayBuffer) => b }, Fee: { Relative: { new: (n: number) => n } }, RgbSpendFunding: { HtlcValue: { new: (v: unknown) => v } },
    ClientConnection: { Esplora: { new: (v: unknown) => v } }, ChainClient: class {}, BtcLikeTransaction: { fromHexBitcoin: (h: string) => h },
  }
  const rgb = {
    supportsHtlc: () => true,
    sendTransaction: jest.fn(async () => LOCK), lockHtlc: jest.fn(async () => LOCK), htlcLockTxid: jest.fn(async (): Promise<string | null> => null),
    sentConsignment: jest.fn(async () => 'own-consignment'), acceptHtlcLock: jest.fn(async () => true),
    htlcPayoutAddress: jest.fn(async () => 'payout'), getAddress: jest.fn(async () => 'payout'),
    prepareHtlcSpend: jest.fn(async () => (state.operations[spend.txid()] = { operationId: 'op', coloredPsbt: 'colored', txid: spend.txid(), broadcast: 'NOT_ATTEMPTED' })),
    htlcOperation: jest.fn(async (txid: string) => state.operations[txid] ?? null),
    markHtlcBroadcast: jest.fn(async () => { state.operations[spend.txid()].broadcast = 'ATTEMPTED' }),
    abortHtlcSpend: jest.fn(async () => undefined), finishHtlcSpend: jest.fn(async () => undefined),
  }
  const esplora = {
    url: 'https://esplora.example', tip: async () => state.tip, feeRate: async () => state.feeRate, claimFloor: async () => state.feeRate, tx: async (id: string) => state.txs[id] ?? null, txHex: async () => 'lockhex',
    addressTxs: async () => Object.values(state.txs), spender: async (id: string, v: number) => state.spends[`${id}:${v}`] ?? null,
    broadcast: jest.fn(async (hex: string, txid: string) => {
      if (state.broadcastFails) throw new Error('offline')
      state.broadcast.push(hex); state.txs[txid] = { txid, status: { confirmed: false } }; state.spends[`${LOCK}:0`] = { txid, confirmed: false }
    }),
  }
  const ctx = { sdk, walletId: 1, mnemonic, network: 'mutinynet', esplora, rgb, usdt: USDT, client: () => client } as unknown as SwapContext
  const lock = (value: number, height?: number, txid = LOCK) => {
    state.txs[txid] = { txid, status: { confirmed: !!height, block_height: height }, vout: [{ scriptpubkey_address: 'lockaddr', value }] }
  }
  const confirm = () => { state.txs[spend.txid()].status = { confirmed: true, block_height: state.tip } }
  return { ctx, state, client, rgb, esplora, sdk, lock, confirm, spend }
}

const invoice = (sats: number, prefix = 'lntbs1') => `${prefix}_${sats}_${HASH}`
const submarine = (w: ReturnType<typeof world>, asset: 'BTC' | 'USDT-RGB', sats = 100_000) => createSubmarine(w.ctx, { makerUrl: MAKER, asset, invoice: invoice(sats) })
const reverse = (w: ReturnType<typeof world>, asset: 'BTC' | 'USDT-RGB') => createReverse(w.ctx, { makerUrl: MAKER, asset, sats: 100_000 })
const step = async (w: ReturnType<typeof world>, id: string): Promise<[string, MakerSwap]> => { const s = await advanceSwap(w.ctx, id); return [swapPhase(s), s] }

beforeEach(async () => {
  await AsyncStorage.clear()
  const vault = new Map<string, string>()
  ;(SecureStore.setItemAsync as jest.Mock).mockImplementation(async (k, v) => { vault.set(k, v) })
  ;(SecureStore.getItemAsync as jest.Mock).mockImplementation(async (k) => vault.get(k) ?? null)
  global.fetch = jest.fn(async () => ({ status: 400, json: async () => ({ error: 'invalid_rgb_lock' }) })) as any
})

test('reads the outpoint a transaction spends', () => {
  expect(spentOutpoints(spendOf(LOCK, 3).hex())).toEqual([`${LOCK}:3`])
  expect(spentOutpoints(spendOf('01'.padEnd(64, '0'), 0).hex())).toEqual([`${'01'.padEnd(64, '0')}:0`])
})

describe('creating', () => {
  test('continues after the keys the maker knows, then counts locally', async () => {
    const w = world()
    expect((await submarine(w, 'BTC')).keyIndex).toBe(7)
    await expect(submarine(w, 'BTC')).rejects.toThrow('reused a swap id')
    expect(w.client.swapRestoreIndex).toHaveBeenCalledTimes(1)
    expect(w.client.createSwap.mock.calls[1][0].refundPublicKey).toBe('pub8')
  })
  test('stops when a new phone cannot learn which keys were used', async () => {
    const w = world(); w.client.swapRestoreIndex.mockRejectedValue(new Error('offline'))
    await expect(submarine(w, 'BTC')).rejects.toThrow('offline')
    expect(w.client.createSwap).not.toHaveBeenCalled()
  })
  test('saves the swap without its credential, which goes to SecureStore', async () => {
    const w = world(); await submarine(w, 'USDT-RGB')
    expect(await AsyncStorage.getItem('rate-maker-swaps:v1:1')).not.toContain('"auth"')
    expect(await readSecret('sub1', 'auth')).toBe('auth')
    expect((await getSwap(1, 'sub1')).rgb).toMatchObject({ blinding: '18446744073709551615', amount: 50_750_000 })
  })
  test.each([['BTC', 110_000n], ['USDT-RGB', 60_000_000n]] as const)('refuses an overpriced %s lock', async (asset, amount) => {
    const w = world(); w.state.lockAmount = amount
    await expect(submarine(w, asset)).rejects.toThrow('more than its published price')
    expect(await listSwaps(1)).toEqual([])
  })
  test.each([['BTC', 90_000n], ['BTC', 100_001n], ['USDT-RGB', 40_000_000n]] as const)('refuses a %s payout of %s', async (asset, amount) => {
    const w = world(); w.state.lockAmount = amount
    await expect(reverse(w, asset)).rejects.toThrow('less than its published price')
  })
  test('refuses an invoice of another network, and one for another payment', async () => {
    const w = world()
    await expect(createSubmarine(w.ctx, { makerUrl: MAKER, asset: 'BTC', invoice: invoice(100_000, 'lnbc1') })).rejects.toThrow('another network')
    w.client.createReverseSwap.mockResolvedValueOnce({ id: 'x', invoice: invoice(100_000), lockupAddress: 'a', timeoutBlockHeight: 1100, onchainAmount: 99_000n, swapAuth: 'auth', rgb: undefined })
    await expect(reverse(w, 'BTC')).rejects.toThrow('another payment')
  })
  test('refuses another contract than the pinned USDT', async () => {
    const w = world()
    const lock = await w.client.createSwap({ rgbContractId: USDT })
    w.client.createSwap.mockResolvedValueOnce({ ...lock, rgb: { ...lock.rgb!, assetId: 'rgb:fake' } })
    await expect(submarine(w, 'USDT-RGB')).rejects.toThrow('different asset')
  })
})

describe('on-chain → Lightning', () => {
  test('USDT: locks once, hands the proof to the maker and completes when the lock is taken', async () => {
    const w = world(); await submarine(w, 'USDT-RGB')
    await fundSubmarine(w.ctx, 'sub1')
    expect(w.rgb.lockHtlc).toHaveBeenCalledWith(expect.objectContaining({ assetId: USDT, amount: 50_750_000, htlcSat: 1000, blinding: '18446744073709551615' }))
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('already paid')
    w.lock(1000)
    expect((await step(w, 'sub1'))[0]).toBe('locking')
    expect(w.client.postSubmarineRgbLock).toHaveBeenCalledWith('sub1', { consignment: 'own-consignment', txid: LOCK, vout: 0 }, 'auth')
    await step(w, 'sub1')
    expect(w.client.postSubmarineRgbLock).toHaveBeenCalledTimes(1)
    w.state.spends[`${LOCK}:0`] = { txid: OTHER, confirmed: true }
    expect((await step(w, 'sub1'))[0]).toBe('paid')
  })
  test('keeps offering the proof, less and less often', async () => {
    const w = world(); await submarine(w, 'USDT-RGB'); await fundSubmarine(w.ctx, 'sub1'); w.lock(1000)
    w.client.postSubmarineRgbLock.mockRejectedValueOnce(new Error('busy'))
    expect((await step(w, 'sub1'))[1].lastError).toBe('busy')
    await step(w, 'sub1')
    expect(w.client.postSubmarineRgbLock).toHaveBeenCalledTimes(1)
    await updateSwap(1, 'sub1', { lockPostNextAt: 0 })
    await step(w, 'sub1')
    expect((await getSwap(1, 'sub1')).lockPostedAt).toBeTruthy()
  })
  test('sends nothing when the maker cannot take the proof or closed the swap', async () => {
    const w = world(); await submarine(w, 'USDT-RGB')
    ;(global.fetch as jest.Mock).mockResolvedValue({ status: 404 })
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('Nothing was sent')
    w.state.status = 'swap.expired'
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('Nothing was sent')
    expect(w.rgb.lockHtlc).not.toHaveBeenCalled()
    expect((await step(w, 'sub1'))[0]).toBe('closed')
  })
  test('a payment that shows up after the timeout is still refunded', async () => {
    const w = world(); await submarine(w, 'BTC')
    w.rgb.sendTransaction.mockRejectedValueOnce(new Error('connection lost'))
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('connection lost')
    const { timeoutHeight } = await getSwap(1, 'sub1')
    w.state.tip = timeoutHeight + 5
    expect((await step(w, 'sub1'))[0]).toBe('checking')
    w.lock(101_000, timeoutHeight + 4)
    expect((await step(w, 'sub1'))[0]).toBe('refunding')
  })
  test('an interrupted send is never repeated: the chain or the wallet tells what happened', async () => {
    const w = world(); await submarine(w, 'BTC')
    w.rgb.sendTransaction.mockRejectedValue(new Error('timeout'))
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('timeout')
    expect((await step(w, 'sub1'))[0]).toBe('checking')
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('already paid')
    w.lock(101_000)
    expect((await step(w, 'sub1'))[1].lockTxid).toBe(LOCK)
  })
  test('two sends at once pay once', async () => {
    const w = world(); await submarine(w, 'BTC')
    const sent = await Promise.allSettled([fundSubmarine(w.ctx, 'sub1'), fundSubmarine(w.ctx, 'sub1')])
    expect(sent.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(w.rgb.sendTransaction).toHaveBeenCalledTimes(1)
  })
  test('a send refused for lack of funds can be tried again', async () => {
    const w = world(); await submarine(w, 'BTC')
    w.rgb.sendTransaction.mockRejectedValueOnce(new Error('Insufficient funds'))
    await expect(fundSubmarine(w.ctx, 'sub1')).rejects.toThrow('Insufficient')
    expect((await fundSubmarine(w.ctx, 'sub1')).lockTxid).toBe(LOCK)
  })
  test.each([['BTC', 101_000, 'refund'], ['USDT-RGB', 1000, 'rgb-refund']] as const)('%s: refunds with the maker as soon as the swap fails', async (asset, value, call) => {
    const w = world(); await submarine(w, asset); await fundSubmarine(w.ctx, 'sub1'); w.lock(value, 999)
    w.state.status = 'invoice.failedToPay'
    expect((await step(w, 'sub1'))[0]).toBe('refunding')
    expect(w.state.calls).toEqual([`${call}:coop`])
    w.confirm()
    expect((await step(w, 'sub1'))[0]).toBe('refunded')
    expect(w.state.broadcast).toHaveLength(1)
    if (asset === 'USDT-RGB') expect(w.rgb.finishHtlcSpend).toHaveBeenCalledWith(w.spend.txid(), USDT)
  })
  test('a maker that refuses or disappears cannot stop the refund at the timeout', async () => {
    const w = world(); await submarine(w, 'USDT-RGB'); await fundSubmarine(w.ctx, 'sub1'); w.lock(1000, 999)
    w.state.status = 'invoice.failedToPay'; w.state.partialSig = false
    const [phase, swap] = await step(w, 'sub1')
    expect([phase, swap.lastError]).toEqual(['refund-wait', 'refused'])
    const wait = (swap.timeoutHeight - w.state.tip) * (w.ctx.network === 'mutinynet' ? 30_000 : 600_000)
    expect(Math.abs(swap.refundAt! - Date.now() - wait)).toBeLessThan(60_000)
    expect(w.rgb.abortHtlcSpend).toHaveBeenCalledWith('op')
    w.state.makerDown = true; w.state.tip = 1100
    expect((await step(w, 'sub1'))[0]).toBe('refunding')
    expect(w.state.calls).toEqual(['rgb-refund:coop', 'rgb-refund:script'])
  })
  test('never spends USDT whose proof is missing', async () => {
    const w = world(); await submarine(w, 'USDT-RGB'); await fundSubmarine(w.ctx, 'sub1'); w.lock(1000, 999); w.state.tip = 1100
    w.rgb.sentConsignment.mockRejectedValue(new Error('no consignment'))
    expect((await step(w, 'sub1'))[1].lastError).toBe('no consignment')
    expect(w.state.calls).toEqual([]); expect(w.state.broadcast).toEqual([])
  })
  test('completes when the maker took the lock before a refund got in', async () => {
    const w = world(); await submarine(w, 'BTC'); await fundSubmarine(w.ctx, 'sub1'); w.lock(101_000, 999)
    w.state.status = 'invoice.failedToPay'; w.state.broadcastFails = true
    await step(w, 'sub1')
    w.state.spends[`${LOCK}:0`] = { txid: OTHER, confirmed: true }
    expect((await step(w, 'sub1'))[0]).toBe('paid')
  })
})

describe('Lightning → on-chain', () => {
  test.each([['BTC', 99_000, 'claim:script'], ['USDT-RGB', 1000, 'rgb-claim']] as const)('%s: claims after three confirmations and completes', async (asset, value, call) => {
    const w = world(); await reverse(w, asset)
    expect((await step(w, 'rev1'))[0]).toBe('unpaid')
    await updateSwap(1, 'rev1', { paidAt: 1 })
    expect((await step(w, 'rev1'))[0]).toBe('waiting')
    w.state.reverseTx = LOCK; w.lock(value, 999)
    expect((await step(w, 'rev1'))[0]).toBe('confirming')
    expect(w.state.calls).toEqual([])
    w.state.tip = 1001
    expect((await step(w, 'rev1'))[0]).toBe('claiming')
    expect(w.state.calls).toEqual([call])
    if (asset === 'USDT-RGB') expect(w.rgb.acceptHtlcLock).toHaveBeenCalledWith(expect.objectContaining({ consignment: 'maker-consignment', txid: LOCK, vout: 0, assetSchema: 'BFA' }))
    w.confirm()
    expect((await step(w, 'rev1'))[0]).toBe('received')
  })
  test('refuses a lock that holds less than agreed', async () => {
    const w = world(); await reverse(w, 'BTC'); w.state.reverseTx = LOCK; w.lock(98_999, 990)
    expect((await step(w, 'rev1'))[1].lastError).toMatch('agreed amount')
    expect(w.state.calls).toEqual([])
  })
  test('never shows the preimage close to the timeout', async () => {
    const w = world(); await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(1000, 990); w.state.tip = 1094
    expect((await step(w, 'rev1'))[1].lastError).toMatch('too late')
    expect(w.state.calls).toEqual([])
  })
  test('does not send a claim saved but never sent once it is too late', async () => {
    const w = world(); await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(1000, 990); w.state.broadcastFails = true
    expect((await step(w, 'rev1'))[1].lastError).toBe('offline')
    w.state.broadcastFails = false; w.state.tip = 1094
    expect((await step(w, 'rev1'))[1].lastError).toMatch('too late')
    expect(w.state.broadcast).toEqual([])
  })
  test('a claim the network has seen is sent again however late it is', async () => {
    const w = world(); await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(1000, 990)
    w.esplora.broadcast.mockRejectedValueOnce(new RefusedTransaction('mempool full'))
    expect((await step(w, 'rev1'))[1].lastError).toBe('mempool full')
    w.state.tip = 1094
    expect((await step(w, 'rev1'))[0]).toBe('claiming')
    expect(w.state.broadcast).toEqual([w.spend.hex()])
  })
  test('after a restart sends the same claim, not a new one', async () => {
    const w = world(); await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(1000, 990); w.state.broadcastFails = true
    await step(w, 'rev1')
    w.state.broadcastFails = false
    expect((await step(w, 'rev1'))[0]).toBe('claiming')
    expect(w.state.calls).toEqual(['rgb-claim'])
    expect(w.state.broadcast).toEqual([w.spend.hex()])
  })
  test('finds the lock on chain when the maker calls the swap closed', async () => {
    const w = world(); await reverse(w, 'BTC'); w.lock(99_000, 990); w.state.status = 'swap.expired'
    expect((await step(w, 'rev1'))[0]).toBe('claiming')
  })
  test('closes when nothing was locked, or the maker took its lock back', async () => {
    const w = world(); await reverse(w, 'BTC'); w.state.status = 'invoice.expired'
    expect((await step(w, 'rev1'))[0]).toBe('closed')
    await AsyncStorage.clear()
    const x = world(); await reverse(x, 'BTC'); x.lock(99_000, 990); x.state.spends[`${LOCK}:0`] = { txid: OTHER, confirmed: true }
    expect((await step(x, 'rev1'))[0]).toBe('closed')
  })
})

describe('on-chain → on-chain', () => {
  const pair = (w: ReturnType<typeof world>, from: 'BTC' | 'USDT-RGB', to: 'BTC' | 'USDT-RGB') => createPair(w.ctx, { makerUrl: MAKER, from, to, sats: 100_000 })
  test.each([['BTC', 'USDT-RGB'], ['USDT-RGB', 'BTC']] as const)('%s → %s: pays the invoice that releases the other asset', async (from, to) => {
    const w = world(); const { into, out } = await pair(w, from, to)
    expect([into.asset, into.invoice, into.preimageHash, into.pairedWith]).toEqual([from, out.invoice, out.preimageHash, 'rev1'])
    expect([out.asset, out.pairedWith, out.paidAt]).toEqual([to, 'sub1', undefined])
    // Two taps are one payment.
    expect(await Promise.all([payPair(w.ctx, 'sub1'), payPair(w.ctx, 'sub1')])).toEqual(['sent', 'sent'])
    expect(w.rgb.sendTransaction.mock.calls.length + w.rgb.lockHtlc.mock.calls.length).toBe(1)
    expect(swapPhase(await getSwap(1, 'rev1'))).toBe('waiting')
    await expect(payPair(w.ctx, 'sub1')).rejects.toThrow('already paid')
  })
  test('without funds nothing is marked paid, and it can be tried again', async () => {
    const w = world(); await pair(w, 'BTC', 'USDT-RGB')
    w.rgb.sendTransaction.mockRejectedValueOnce(new Error('InsufficientBitcoins: needed: 52214, available: 51620'))
    await expect(payPair(w.ctx, 'sub1')).rejects.toThrow('this needs 52,214 sats with the network fee, and you have 51,620. Nothing was paid.')
    expect(swapPhase(await getSwap(1, 'rev1'))).toBe('unpaid')
    expect(await payPair(w.ctx, 'sub1')).toBe('sent')
  })
  test('an unclear send keeps both halves followed', async () => {
    const w = world(); await pair(w, 'BTC', 'USDT-RGB')
    w.rgb.sendTransaction.mockRejectedValue(new Error('timeout'))
    expect(await payPair(w.ctx, 'sub1')).toBe('unconfirmed')
    expect([swapPhase(await getSwap(1, 'sub1')), swapPhase(await getSwap(1, 'rev1'))]).toEqual(['checking', 'waiting'])
  })
  test('pays nothing once the maker closed the half that delivers', async () => {
    const w = world(); await pair(w, 'BTC', 'USDT-RGB'); w.state.status = 'swap.expired'
    await expect(payPair(w.ctx, 'sub1')).rejects.toThrow('Nothing was paid')
    expect(w.rgb.sendTransaction).not.toHaveBeenCalled()
  })
})

describe('refund fees', () => {
  test('a USDT refund pays what its lock can fund when the network asks for more', async () => {
    const w = world(); await submarine(w, 'USDT-RGB'); await fundSubmarine(w.ctx, 'sub1')
    w.lock(1000, 990); w.state.tip = 1100; w.state.feeRate = 50
    expect((await step(w, 'sub1'))[0]).toBe('refunding')
    expect(w.state.claimFunding.feeRateSatVb).toBe(2n)
  })
  test('refuses a lock that could not pay for its own refund', async () => {
    const w = world(); w.state.htlcSat = 900n
    await expect(submarine(w, 'USDT-RGB')).rejects.toThrow('too little bitcoin to refund')
  })
})

describe('claim fees', () => {
  test('bitcoin: shows what arrives, estimated first and then as signed', async () => {
    const w = world(); w.state.feeRate = 10
    expect(swapReceives(await reverse(w, 'BTC'))).toBe(99_000 - 1_120)
    w.state.reverseTx = LOCK; w.lock(99_000, 990)
    expect(swapReceives((await step(w, 'rev1'))[1])).toBe(900) // the claim's only output
    await AsyncStorage.clear()
    const x = world()
    expect(swapReceives(await reverse(x, 'USDT-RGB'))).toBe(48_750_000)
  })
  test('pays the network’s rate when the lock can fund it, not the maker’s lower one', async () => {
    const w = world(); w.state.htlcSat = 3000n; w.state.claimFeeRate = 1n
    await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(3000, 990); w.state.feeRate = 9
    await step(w, 'rev1')
    expect(JSON.stringify(w.state.claimFunding, (_, v) => (typeof v === 'bigint' ? Number(v) : v))).toContain('"feeRateSatVb":9')
  })
  test('refuses a lock too small to pay for its own claim', async () => {
    const w = world(); w.state.feeRate = 9
    await expect(reverse(w, 'USDT-RGB')).rejects.toThrow('too little bitcoin')
  })
  test('keeps the preimage while the lock cannot pay the network’s rate', async () => {
    const w = world(); await reverse(w, 'USDT-RGB'); w.state.reverseTx = LOCK; w.lock(1000, 990); w.state.feeRate = 9
    expect((await step(w, 'rev1'))[1].lastError).toMatch('too high')
    expect(w.state.broadcast).toEqual([])
    w.state.feeRate = 2
    expect((await step(w, 'rev1'))[0]).toBe('claiming')
  })
  test.each([0n, -1n])('refuses a claim rate of %s', async (rate) => {
    const w = world(); w.state.claimFeeRate = rate
    await expect(reverse(w, 'USDT-RGB')).rejects.toThrow('unusable USDT terms')
  })
})

describe('sending through the indexer', () => {
  const answer = (status: number, body: string) => {
    global.fetch = jest.fn(async (url: string) => (String(url).endsWith('/tx')
      ? { ok: false, status, text: async () => body } : { ok: false, status: 404 })) as any
    return new Esplora('https://esplora.example').broadcast('00', LOCK)
  }
  const realFetch = global.fetch
  afterEach(() => { global.fetch = realFetch })
  test('a claim’s fee floor is never guessed', async () => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as any
    const esplora = new Esplora('https://esplora.example')
    await expect(esplora.claimFloor(10)).rejects.toThrow('no fee estimate')
    expect(await esplora.feeRate()).toBe(2)
  })
  test('a claim is held back, not sent cheap, while fees are above what this wallet pays', async () => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ 3: 450, 10: 299.2 }) })) as any
    const esplora = new Esplora('https://esplora.example')
    await expect(esplora.claimFloor(10)).rejects.toThrow('too high')
    expect(await esplora.claimFloor(100)).toBe(300)
    expect(await esplora.feeRate()).toBe(300)
  })
  test('an address the indexer cannot look up is not one without payments', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 404 })) as any
    await expect(new Esplora('https://esplora.example').addressTxs('lockaddr')).rejects.toThrow('does not know')
  })
  test('only a node’s own refusal is final', async () => {
    await expect(answer(400, 'sendrawtransaction RPC error: {"code":-26,"message":"min relay fee not met"}')).rejects.toBeInstanceOf(RefusedTransaction)
    for (const [status, body] of [[429, 'slow down'], [502, 'bad gateway'], [400, 'bad request']] as const) {
      await expect(answer(status, body)).rejects.not.toBeInstanceOf(RefusedTransaction)
    }
  })
})

test('a busy maker is said in words, not as an HTTP answer', () => {
  const { swapErrorText } = jest.requireActual('./sdk')
  const error = { inner: { message: 'HTTP Status Not Success: 503 Service Unavailable, {"error":"rgb_wallet_busy"}' } }
  expect(swapErrorText(error)).toBe('KaleidoSwap is busy with another swap. Try again in a minute.')
  expect(swapErrorText(new Error('No route'))).toBe('No route')
})
