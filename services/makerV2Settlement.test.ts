import AsyncStorage from '@react-native-async-storage/async-storage';
import * as btc from '@scure/btc-signer';
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { deriveReversePreimage, deriveSwapPublicKey, loadMakerV2Swaps, saveMakerV2Swap, type MakerV2ReverseQuote, type MakerV2SubmarineQuote } from './makerV2';
import { makerSwapTree, TEST_NETWORK } from './makerV2Settle';
import { canSettle, CLAIM_MARGIN_BLOCKS, LOCKUP_CONFIRMATIONS, needsSettlement, runMakerV2Settlement, settleMakerV2Swap } from './makerV2Settlement';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('light-bolt11-decoder', () => ({ decode: (invoice: string) => ({ sections: [{ name: 'payment_hash', value: invoice.replace(/^lntbs1/, '') }] }) }));

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MAKER_PUB = bytesToHex(secp256k1.getPublicKey(hexToBytes('07'.repeat(32)), true));
const DESTINATION = 'tb1pne6asdh0ur7emwtk0zyj60nadtk6ghnctxmdqf2zdzlja85j3j7qwed8wm';
const TIMEOUT = 3_718_000;

function reverseRecord(over: Partial<MakerV2ReverseQuote> = {}): MakerV2ReverseQuote {
  const claimPublicKey = deriveSwapPublicKey(MNEMONIC, 1);
  const preimage = deriveReversePreimage(MNEMONIC, 1, 'aa'.repeat(16));
  const tree = makerSwapTree({ kind: 'reverse', makerPublicKey: MAKER_PUB, ourPublicKey: claimPublicKey, paymentHash: preimage.hashHex, timeoutBlockHeight: TIMEOUT, network: TEST_NETWORK });
  return {
    id: 'rev-1', kind: 'reverse', makerUrl: 'https://maker.example/v2', from: 'BTC', to: 'BTC', invoice: `lntbs1${preimage.hashHex}`, invoiceAmount: 10_000,
    lockupAddress: tree.address, onchainAmount: 7_300, timeoutBlockHeight: TIMEOUT, claimPublicKey, preimageHash: preimage.hashHex, keyIndex: 1,
    status: 'transaction.confirmed', createdAt: 1, makerPublicKey: MAKER_PUB, network: 'mutinynet', preimageNonce: 'aa'.repeat(16), ...over,
  };
}
function submarineRecord(over: Partial<MakerV2SubmarineQuote> = {}): MakerV2SubmarineQuote {
  const refundPublicKey = deriveSwapPublicKey(MNEMONIC, 2);
  const paymentHash = 'cd'.repeat(32);
  const tree = makerSwapTree({ kind: 'submarine', makerPublicKey: MAKER_PUB, ourPublicKey: refundPublicKey, paymentHash, timeoutBlockHeight: TIMEOUT, network: TEST_NETWORK });
  return {
    id: 'sub-1', kind: 'submarine', makerUrl: 'https://maker.example/v2', from: 'BTC', to: 'BTC', invoice: `lntbs1${paymentHash}`, address: tree.address,
    expectedAmount: 81_325, timeoutBlockHeight: TIMEOUT, refundPublicKey, keyIndex: 2, status: 'swap.expired', createdAt: 1, txid: 'fund',
    makerPublicKey: MAKER_PUB, network: 'mutinynet', ...over,
  };
}

/** An Esplora with one lockup. */
function chain(opts: { address: string; amount?: number; lockHeight?: number; tip?: number; spent?: boolean; funded?: boolean; confirmedTxs?: string[]; knownTxs?: string[]; utxos?: { txid: string; vout: number; value: number; status: { confirmed: boolean } }[]; refuses?: boolean }) {
  const sent: string[] = [];
  const tip = opts.tip ?? 3_717_900;
  const fetcher = jest.fn(async (url: string, init?: any) => {
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => String(body) });
    if (init?.method === 'POST') { sent.push(init.body); return opts.refuses ? { ok: false, status: 400, json: async () => ({}), text: async () => 'refused' } : ok('txid'); }
    if (url.endsWith(`/address/${opts.address}/utxo`)) return ok(opts.utxos ?? (opts.funded === false || opts.spent ? [] : [{ txid: 'ee'.repeat(32), vout: 1, value: opts.amount ?? 7_300, status: { confirmed: true } }]));
    if (url.endsWith('/blocks/tip/height')) return ok(tip);
    if (url.includes(`/address/${opts.address}/txs`)) {
      return ok(opts.funded === false ? [] : [{ txid: 'ee'.repeat(32), status: opts.lockHeight ? { confirmed: true, block_height: opts.lockHeight } : { confirmed: false }, vout: [{ scriptpubkey_address: 'tb1qchange', value: 5 }, { scriptpubkey_address: opts.address, value: opts.amount ?? 7_300 }] }]);
    }
    if (url.includes('/outspend/')) return ok({ spent: !!opts.spent });
    if (url.endsWith('/fee-estimates')) return ok({ 2: 1.2 });
    const status = url.match(/\/tx\/([0-9a-f]+)\/status$/);
    if (status) return ok({ confirmed: (opts.confirmedTxs ?? []).includes(status[1]) });
    if ([...(opts.knownTxs ?? []), ...(opts.confirmedTxs ?? [])].some(id => url.endsWith(`/tx/${id}`))) return ok({});
    return { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' };
  });
  return { fetcher: fetcher as unknown as typeof fetch, sent };
}
const deps = (fetcher: typeof fetch, over: Record<string, unknown> = {}) => ({ fetcher, mnemonic: async () => MNEMONIC as string | null, destination: async () => DESTINATION as string | null, ...over });

beforeEach(async () => { await AsyncStorage.clear(); });

describe('claiming a swap out of Lightning', () => {
  test('waits for the maker\'s lockup, then for its confirmations, and shows no preimage before', async () => {
    const record = reverseRecord();
    await saveMakerV2Swap(record);
    const none = chain({ address: record.lockupAddress, funded: false });
    expect(await settleMakerV2Swap(record, deps(none.fetcher))).toMatchObject({ state: 'waiting', detail: 'Waiting for the maker to lock the bitcoin.' });
    const fresh = chain({ address: record.lockupAddress, lockHeight: 3_717_899, tip: 3_717_900 }); // 2 confirmations
    expect(await settleMakerV2Swap(record, deps(fresh.fetcher))).toEqual({ state: 'waiting', detail: `Waiting for confirmations (2 of ${LOCKUP_CONFIRMATIONS}).` });
    expect([...none.sent, ...fresh.sent]).toEqual([]);
  });

  test('claims a confirmed lockup to the wallet, saving the signed transaction before it is broadcast', async () => {
    const record = reverseRecord();
    await saveMakerV2Swap(record);
    const net = chain({ address: record.lockupAddress, lockHeight: 3_717_890 });
    const outcome = await settleMakerV2Swap(record, deps(net.fetcher));
    expect(outcome).toMatchObject({ state: 'claimed', broadcast: true });
    expect(net.sent).toHaveLength(1);
    const tx = btc.Transaction.fromRaw(hexToBytes(net.sent[0]), { allowUnknownOutputs: true, allowUnknownInputs: true });
    expect(btc.Address(TEST_NETWORK).encode(btc.OutScript.decode(tx.getOutput(0).script!))).toBe(DESTINATION);
    expect(Number(tx.getOutput(0).amount)).toBe(7_300 - Math.ceil(3 * 140)); // 1.2 sat/vB rounded up, plus one
    const saved = (await loadMakerV2Swaps())[0] as MakerV2ReverseQuote;
    expect(saved.claimHex).toBe(net.sent[0]);
    expect(saved.claimTxid).toBe((outcome as { txid: string }).txid);
  });

  test('a second pass sends the same transaction again and never signs another; a confirmed claim is left alone', async () => {
    const record = reverseRecord({ claimTxid: 'ab'.repeat(32), claimHex: '0200aa' });
    const net = chain({ address: record.lockupAddress, lockHeight: 3_717_890, spent: true });
    expect(await settleMakerV2Swap(record, deps(net.fetcher))).toEqual({ state: 'claimed', txid: 'ab'.repeat(32), broadcast: true });
    expect(net.sent).toEqual(['0200aa']);
    const done = chain({ address: record.lockupAddress, confirmedTxs: ['ab'.repeat(32)] });
    expect(await settleMakerV2Swap(record, deps(done.fetcher))).toEqual({ state: 'claimed', txid: 'ab'.repeat(32), broadcast: false });
    expect(done.sent).toEqual([]);
  });

  test.each([
    ['less than promised', { amount: 7_000 }, {}, 'locked less than this swap promised'],
    ['already spent', { spent: true }, {}, 'already spent'],
    ['another wallet\'s swap', {}, { mnemonic: async () => 'legal winner thank year wave sausage worth useful legal winner thank yellow' }, 'belongs to another wallet'],
  ])('refuses a lockup that is %s', async (_name, net, over, message) => {
    const record = reverseRecord();
    const c = chain({ address: record.lockupAddress, lockHeight: 3_717_890, ...net });
    const outcome = await settleMakerV2Swap(record, deps(c.fetcher, over));
    expect(outcome).toMatchObject({ state: 'blocked', detail: expect.stringContaining(message) });
    expect(c.sent).toEqual([]);
  });

  test('shows no preimage when the timeout is too close', async () => {
    const record = reverseRecord();
    const late = chain({ address: record.lockupAddress, lockHeight: 3_717_890, tip: TIMEOUT - CLAIM_MARGIN_BLOCKS + 1 });
    expect(await settleMakerV2Swap(record, deps(late.fetcher))).toMatchObject({ state: 'blocked', detail: expect.stringContaining('not enough time') });
    expect(late.sent).toEqual([]);
    const inTime = chain({ address: record.lockupAddress, lockHeight: 3_717_890, tip: TIMEOUT - CLAIM_MARGIN_BLOCKS });
    expect(await settleMakerV2Swap(record, deps(inTime.fetcher))).toMatchObject({ state: 'claimed' });
  });

  test('a saved claim that was never sent is not sent too close to the timeout; one already public is', async () => {
    const claimTxid = 'ab'.repeat(32);
    const late = { lockHeight: 3_717_890, tip: TIMEOUT - 1 };
    const unsent = reverseRecord({ claimTxid, claimHex: '0200aa'});
    const c = chain({ address: unsent.lockupAddress, ...late });
    expect(await settleMakerV2Swap(unsent, deps(c.fetcher))).toMatchObject({ state: 'blocked' });
    expect(c.sent).toEqual([]);
    const seen = chain({ address: unsent.lockupAddress, ...late, knownTxs: [claimTxid] });
    expect(await settleMakerV2Swap(unsent, deps(seen.fetcher))).toMatchObject({ state: 'claimed' });
    const again = chain({ address: unsent.lockupAddress, ...late });
    expect(await settleMakerV2Swap({ ...unsent, claimBroadcastAt: 1 }, deps(again.fetcher))).toMatchObject({ state: 'claimed' });
    expect([seen.sent, again.sent]).toEqual([['0200aa'], ['0200aa']]);
  });

  test('a claim counts as public only once the network has it', async () => {
    const record = reverseRecord();
    await saveMakerV2Swap(record);
    const refused = chain({ address: record.lockupAddress, lockHeight: 3_717_890, refuses: true });
    expect(await settleMakerV2Swap(record, deps(refused.fetcher))).toMatchObject({ state: 'blocked' });
    const saved = (await loadMakerV2Swaps())[0] as MakerV2ReverseQuote;
    expect(saved.claimTxid).toEqual(expect.any(String));
    expect(saved.claimBroadcastAt).toBeUndefined();
    const taken = chain({ address: record.lockupAddress, lockHeight: 3_717_890 });
    expect(await settleMakerV2Swap(saved, deps(taken.fetcher))).toMatchObject({ state: 'claimed' });
    expect(taken.sent).toEqual([saved.claimHex]);
    expect((await loadMakerV2Swaps())[0]).toMatchObject({ claimBroadcastAt: expect.any(Number) });
  });

  test('a locked wallet or a missing on-chain wallet waits instead of failing', async () => {
    const record = reverseRecord();
    const c = chain({ address: record.lockupAddress, lockHeight: 3_717_890 });
    expect(await settleMakerV2Swap(record, deps(c.fetcher, { mnemonic: async () => null }))).toMatchObject({ state: 'waiting', detail: 'Unlock the wallet to claim this swap.' });
    expect(await settleMakerV2Swap(record, deps(c.fetcher, { destination: async () => null }))).toMatchObject({ state: 'waiting', detail: 'Connect the on-chain wallet to claim this swap.' });
    expect(c.sent).toEqual([]);
  });

  test('a record whose saved keys do not give its lockup address is not signed for', async () => {
    const record = reverseRecord({ timeoutBlockHeight: TIMEOUT + 1 });
    const c = chain({ address: record.lockupAddress, lockHeight: 3_717_890 });
    await saveMakerV2Swap(record);
    expect(await settleMakerV2Swap(record, deps(c.fetcher))).toMatchObject({ state: 'blocked', detail: expect.stringContaining('do not produce its lockup address') });
    expect(c.sent).toEqual([]);
    expect((await loadMakerV2Swaps())[0].settleError).toContain('do not produce its lockup address');
  });
});

describe('taking back a swap into Lightning', () => {
  test('nothing is done before the timeout while the maker may still pay, or when nothing was locked', async () => {
    const live = submarineRecord({ status: 'transaction.mempool' });
    const c = chain({ address: live.address, lockHeight: 3_717_890, amount: 81_325, tip: TIMEOUT - 1 });
    expect(await settleMakerV2Swap(live, deps(c.fetcher))).toEqual({ state: 'idle' });
    const unfunded = submarineRecord();
    const empty = chain({ address: unfunded.address, funded: false, tip: TIMEOUT + 5 });
    expect(await settleMakerV2Swap(unfunded, deps(empty.fetcher))).toEqual({ state: 'idle' });
    expect([...c.sent, ...empty.sent]).toEqual([]);
  });

  test.each(['transaction.mempool', 'transaction.claimed'])('from the timeout, unspent bitcoin comes back even when the maker says %s', async status => {
    const record = submarineRecord({ status });
    const c = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325, tip: TIMEOUT });
    expect(await settleMakerV2Swap(record, deps(c.fetcher))).toMatchObject({ state: 'refunded' });
    expect(c.sent).toHaveLength(1);
  });

  test('a paid swap is over once the chain shows the maker took the lockup', async () => {
    const record = submarineRecord({ status: 'transaction.claimed' });
    const open = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325 });
    expect(await settleMakerV2Swap(record, deps(open.fetcher))).toEqual({ state: 'idle' });
    const unseen = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325, spent: true });
    expect(await settleMakerV2Swap(record, deps(unseen.fetcher))).toEqual({ state: 'idle' });
    const spent = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325, spent: true, knownTxs: ['fund'] });
    expect(await settleMakerV2Swap(record, deps(spent.fetcher))).toEqual({ state: 'settled' });
  });

  test('an address paid twice is taken back in full, the larger amount first', async () => {
    const dust = { txid: '11'.repeat(32), vout: 0, value: 1_000, status: { confirmed: true } };
    const ours = { txid: '22'.repeat(32), vout: 1, value: 81_325, status: { confirmed: true } };
    const replaceable = { txid: '33'.repeat(32), vout: 0, value: 900_000, status: { confirmed: false } };
    const record = submarineRecord();
    await saveMakerV2Swap(record);
    const early = chain({ address: record.address, tip: TIMEOUT, utxos: [{ ...ours, status: { confirmed: false } }, dust] });
    expect(await settleMakerV2Swap(record, deps(early.fetcher))).toMatchObject({ state: 'waiting' });
    expect(early.sent).toEqual([]);
    const both = chain({ address: record.address, tip: TIMEOUT, utxos: [replaceable, dust, ours] });
    expect(await settleMakerV2Swap(record, deps(both.fetcher))).toMatchObject({ state: 'refunded', broadcast: true });
    const first = (await loadMakerV2Swaps())[0] as MakerV2SubmarineQuote;
    expect(Number(btc.Transaction.fromRaw(hexToBytes(both.sent[0]), { allowUnknownOutputs: true, allowUnknownInputs: true }).getOutput(0).amount)).toBe(81_325 - Math.ceil(3 * 125));
    const rest = chain({ address: record.address, tip: TIMEOUT, utxos: [dust], confirmedTxs: [first.refundTxid!] });
    expect(await settleMakerV2Swap(first, deps(rest.fetcher))).toMatchObject({ state: 'refunded', broadcast: true });
    expect(rest.sent).toHaveLength(1);
    const second = (await loadMakerV2Swaps())[0] as MakerV2SubmarineQuote;
    const empty = chain({ address: record.address, tip: TIMEOUT, utxos: [], confirmedTxs: [second.refundTxid!] });
    expect(await settleMakerV2Swap(second, deps(empty.fetcher))).toMatchObject({ state: 'refunded', broadcast: false });
  });

  test('waits for the timeout block, then takes the bitcoin back with a transaction valid from that block', async () => {
    const record = submarineRecord();
    await saveMakerV2Swap(record);
    const early = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325, tip: TIMEOUT - 2 });
    expect(await settleMakerV2Swap(record, deps(early.fetcher))).toEqual({ state: 'waiting', detail: 'Your bitcoin can be taken back in 2 blocks.' });
    expect(early.sent).toEqual([]);
    const due = chain({ address: record.address, lockHeight: 3_717_890, amount: 81_325, tip: TIMEOUT });
    expect(await settleMakerV2Swap(record, deps(due.fetcher))).toMatchObject({ state: 'refunded', broadcast: true });
    const tx = btc.Transaction.fromRaw(hexToBytes(due.sent[0]), { allowUnknownOutputs: true, allowUnknownInputs: true });
    expect(tx.lockTime).toBe(TIMEOUT);
    expect(Number(tx.getOutput(0).amount)).toBe(81_325 - Math.ceil(3 * 125));
    expect(((await loadMakerV2Swaps())[0] as MakerV2SubmarineQuote).refundHex).toBe(due.sent[0]);
  });
});

test('only bitcoin swaps are finished here, and a finished or dead swap needs nothing more', () => {
  expect(canSettle(reverseRecord())).toBe(true);
  expect(canSettle(reverseRecord({ to: 'USDT-RGB' }))).toBe(false);
  expect(canSettle(submarineRecord({ from: 'USDT-RGB' }))).toBe(false);
  expect(needsSettlement(reverseRecord({ status: 'swap.created' }))).toBe(true);
  expect(needsSettlement(reverseRecord({ status: 'swap.expired' }))).toBe(false);
  expect(needsSettlement(reverseRecord({ settledAt: 5 }))).toBe(false);
  expect(needsSettlement(submarineRecord({ status: 'swap.expired', txid: undefined }))).toBe(true);
  expect(needsSettlement(submarineRecord({ status: 'invoice.set', txid: undefined }))).toBe(false);
  // Paid, but the transaction id never came back: the maker is asked for it.
  expect(needsSettlement(submarineRecord({ status: 'invoice.set', txid: undefined, startedAt: 1 }))).toBe(true);
  // The maker's word does not end a paid swap; the chain does.
  expect(needsSettlement(submarineRecord({ status: 'transaction.claimed' }))).toBe(true);
  expect(needsSettlement(submarineRecord({ status: 'transaction.claimed', settledAt: 5 }))).toBe(false);
});

test('a pass refreshes the maker\'s status, settles what it can and marks a confirmed claim as done', async () => {
  const record = reverseRecord({ claimTxid: 'ab'.repeat(32), claimHex: '0200aa' });
  await saveMakerV2Swap(record);
  const c = chain({ address: record.lockupAddress, confirmedTxs: ['ab'.repeat(32)] });
  const fetcher = jest.fn(async (url: string, init?: any) => (url.includes('maker.example')
    ? { ok: true, status: 200, json: async () => ({ status: 'transaction.confirmed' }), text: async () => '' }
    : (c.fetcher as any)(url, init)));
  await runMakerV2Settlement(deps(fetcher as unknown as typeof fetch));
  expect((await loadMakerV2Swaps())[0].settledAt).toEqual(expect.any(Number));
  expect(c.sent).toEqual([]);
});
