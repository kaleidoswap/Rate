/**
 * Brings a bitcoin swap with the KaleidoSwap maker to its end on-chain.
 *
 * - A swap out of Lightning: once the maker's lockup is confirmed, claim it
 *   with the preimage. The claim settles the Lightning payment.
 * - A swap into Lightning the maker did not pay: once the timeout block is
 *   reached, take the lockup back.
 *
 * The chain is read from the wallet's own Esplora, never from what the maker
 * reports. A signed transaction is saved before it is broadcast, so a restart
 * sends the same one again instead of signing another.
 */
import {
  classifyMakerV2Status, deriveSwapPrivateKey, deriveSwapPublicKey, ESPLORA_BY_NETWORK, networkOfAddress, patchMakerV2Swap, recoverReversePreimage,
  resumePendingMakerV2Swaps,
  type MakerV2ReverseQuote, type MakerV2SubmarineQuote, type MakerV2SwapRecord,
} from './makerV2';
import { btcNetworkOf, buildReverseClaim, buildSubmarineRefund, CLAIM_VSIZE, makerSwapTree, REFUND_VSIZE, type MakerSwapTree } from './makerV2Settle';
import { decode as decodeBolt11 } from 'light-bolt11-decoder';
import type { Network } from './kaleidoPay';

/** Confirmations the maker's lockup needs before the preimage is shown to the network. */
export const LOCKUP_CONFIRMATIONS = 3;
/** Blocks that must be left before the timeout when the preimage is first shown. */
export const CLAIM_MARGIN_BLOCKS = 3;
const MAX_FEE_RATE = 100;
/** A fee may take at most this share of what is being moved. */
const MAX_FEE_SHARE = 0.25;

export interface SettleDeps {
  /** The wallet's recovery phrase, or null while it is locked. */
  mnemonic: () => Promise<string | null>;
  /** An on-chain address of this wallet for the swap's network. */
  destination: (network: Network) => Promise<string | null>;
  fetcher?: typeof fetch;
}

export type SettleOutcome =
  | { state: 'idle' }
  | { state: 'waiting'; detail: string }
  | { state: 'claimed' | 'refunded'; txid: string; broadcast: boolean }
  /** The maker took its lockup: the swap is over, by the chain and not by the maker's word. */
  | { state: 'settled' }
  | { state: 'blocked'; detail: string };

/** Routes this file can finish: bitcoin on-chain on one side, Lightning on the other. */
export function canSettle(record: MakerV2SwapRecord): boolean {
  return record.kind === 'reverse' ? record.to === 'BTC' : record.from === 'BTC';
}

interface Chain {
  tip: () => Promise<number>;
  lockup: (address: string) => Promise<{ txid: string; vout: number; amountSat: number; confirmations: number; spent: boolean } | null>;
  /** Every output still unspent at an address, the largest first. */
  unspent: (address: string) => Promise<{ txid: string; vout: number; amountSat: number; confirmed: boolean }[]>;
  confirmed: (txid: string) => Promise<boolean>;
  /** In a block or waiting for one. */
  known: (txid: string) => Promise<boolean>;
  feeRate: () => Promise<number>;
  broadcast: (hex: string) => Promise<void>;
}

function chainOf(network: Network, fetcher: typeof fetch): Chain {
  const base = ESPLORA_BY_NETWORK[network];
  const get = async (path: string) => {
    const res = await fetcher(`${base}${path}`);
    if (!res.ok) throw new Error(`The block explorer answered ${res.status}.`);
    return res;
  };
  const tip = async () => {
    const height = Number(await (await get('/blocks/tip/height')).text());
    if (!Number.isSafeInteger(height) || height <= 0) throw new Error('The block explorer returned no block height.');
    return height;
  };
  return {
    tip,
    async lockup(address) {
      const txs: any[] = await (await get(`/address/${address}/txs`)).json();
      // The funding transaction is the one with an output to the address.
      for (const tx of [...txs].reverse()) {
        const vout = (tx.vout ?? []).findIndex((o: any) => o?.scriptpubkey_address === address);
        if (vout < 0) continue;
        const height = tx.status?.confirmed ? Number(tx.status.block_height) : 0;
        const spend: any = await (await get(`/tx/${tx.txid}/outspend/${vout}`)).json();
        return { txid: String(tx.txid), vout, amountSat: Number(tx.vout[vout].value), confirmations: height ? (await tip()) - height + 1 : 0, spent: !!spend?.spent };
      }
      return null;
    },
    async unspent(address) {
      const outputs: any[] = await (await get(`/address/${address}/utxo`)).json();
      return outputs.map(o => ({ txid: String(o.txid), vout: Number(o.vout), amountSat: Number(o.value), confirmed: !!o.status?.confirmed })).sort((a, b) => b.amountSat - a.amountSat);
    },
    async confirmed(txid) {
      const res = await fetcher(`${base}/tx/${txid}/status`);
      return res.ok ? !!(await res.json())?.confirmed : false;
    },
    async known(txid) {
      const res = await fetcher(`${base}/tx/${txid}`); // `/status` also answers for unknown ones
      if (!res.ok && res.status !== 404) throw new Error(`The block explorer answered ${res.status}.`);
      return res.ok;
    },
    async feeRate() {
      try {
        const estimates: Record<string, number> = await (await get('/fee-estimates')).json();
        const rate = Number(estimates['2'] ?? estimates['3'] ?? estimates['6']);
        return Number.isFinite(rate) && rate > 0 ? Math.min(Math.ceil(rate) + 1, MAX_FEE_RATE) : 2;
      } catch { return 2; }
    },
    async broadcast(hex) {
      const res = await fetcher(`${base}/tx`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: hex });
      if (!res.ok) throw new Error(`Broadcast failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    },
  };
}

const feeFor = (rate: number, vsize: number, amountSat: number) => Math.min(Math.ceil(rate * vsize), Math.floor(amountSat * MAX_FEE_SHARE));

/** The swap's lockup script, from the keys and hash of its own record. */
function treeOf(record: MakerV2SwapRecord, ourPublicKey: string, paymentHash: string, network: Network): MakerSwapTree {
  if (!record.makerPublicKey) throw new Error('This swap was saved without the maker\'s key and cannot be rebuilt here.');
  const tree = makerSwapTree({
    kind: record.kind, makerPublicKey: record.makerPublicKey, ourPublicKey, paymentHash,
    timeoutBlockHeight: record.timeoutBlockHeight, network: btcNetworkOf(network),
  });
  const address = record.kind === 'reverse' ? record.lockupAddress : record.address;
  if (tree.address !== address) throw new Error('This swap\'s saved keys do not produce its lockup address.');
  return tree;
}

async function rebroadcast(chain: Chain, txid: string, hex: string | undefined): Promise<boolean> {
  if (await chain.confirmed(txid)) return false;
  if (hex) await chain.broadcast(hex).catch(() => undefined); // already known to the network is fine
  return true;
}

/** Sends a claim, and notes it as public only once the network has it. */
async function sendClaim(chain: Chain, id: string, txid: string, hex: string): Promise<void> {
  try {
    await chain.broadcast(hex);
  } catch (error) {
    if (!(await chain.known(txid))) throw error;
  }
  await patchMakerV2Swap(id, { claimBroadcastAt: Date.now() });
}

const TOO_LATE = 'There was not enough time left to claim this swap. Your Lightning payment comes back by itself.';

async function claimReverse(record: MakerV2ReverseQuote, network: Network, deps: SettleDeps, chain: Chain): Promise<SettleOutcome> {
  const tooLate = async () => record.timeoutBlockHeight - (await chain.tip()) < CLAIM_MARGIN_BLOCKS;
  if (record.claimTxid) {
    // Only a claim the network has seen is past the time limit: until then its preimage is secret.
    const known = !!record.claimBroadcastAt || await chain.known(record.claimTxid);
    if (known && !record.claimBroadcastAt) await patchMakerV2Swap(record.id, { claimBroadcastAt: Date.now() });
    if (!known && record.claimHex) {
      if (await tooLate()) return { state: 'blocked', detail: TOO_LATE };
      await sendClaim(chain, record.id, record.claimTxid, record.claimHex);
      return { state: 'claimed', txid: record.claimTxid, broadcast: true };
    }
    return { state: 'claimed', txid: record.claimTxid, broadcast: await rebroadcast(chain, record.claimTxid, record.claimHex) };
  }
  const lockup = await chain.lockup(record.lockupAddress);
  if (!lockup) return { state: 'waiting', detail: 'Waiting for the maker to lock the bitcoin.' };
  if (lockup.spent) return { state: 'blocked', detail: 'The lockup was already spent.' };
  if (lockup.amountSat < record.onchainAmount) return { state: 'blocked', detail: 'The maker locked less than this swap promised. Nothing was claimed.' };
  if (lockup.confirmations < LOCKUP_CONFIRMATIONS) {
    return { state: 'waiting', detail: `Waiting for confirmations (${lockup.confirmations} of ${LOCKUP_CONFIRMATIONS}).` };
  }
  // Past the timeout the maker can take the bitcoin back too: a claim now could lose both sides.
  if (await tooLate()) return { state: 'blocked', detail: TOO_LATE };
  const mnemonic = await deps.mnemonic();
  if (!mnemonic) return { state: 'waiting', detail: 'Unlock the wallet to claim this swap.' };
  if (deriveSwapPublicKey(mnemonic, record.keyIndex) !== record.claimPublicKey) return { state: 'blocked', detail: 'This swap belongs to another wallet.' };
  const destination = await deps.destination(network);
  if (!destination) return { state: 'waiting', detail: 'Connect the on-chain wallet to claim this swap.' };
  const tree = treeOf(record, record.claimPublicKey, record.preimageHash, network);
  const claim = buildReverseClaim({
    tree, lockup, privateKey: deriveSwapPrivateKey(mnemonic, record.keyIndex), preimage: recoverReversePreimage(mnemonic, record),
    destination, feeSat: feeFor(await chain.feeRate(), CLAIM_VSIZE, lockup.amountSat), network: btcNetworkOf(network),
  });
  // Saved first: after this point the same transaction is sent again, never a second one.
  await patchMakerV2Swap(record.id, { claimTxid: claim.txid, claimHex: claim.hex, settleError: undefined });
  await sendClaim(chain, record.id, claim.txid, claim.hex);
  return { state: 'claimed', txid: claim.txid, broadcast: true };
}

async function refundSubmarine(record: MakerV2SubmarineQuote, network: Network, deps: SettleDeps, chain: Chain): Promise<SettleOutcome> {
  if (record.refundTxid) {
    const pending = await rebroadcast(chain, record.refundTxid, record.refundHex);
    // The address may have been paid more than once: go on until nothing is left there.
    if (pending || !(await chain.unspent(record.address)).length) return { state: 'refunded', txid: record.refundTxid, broadcast: pending };
  }
  const phase = classifyMakerV2Status('submarine', record.status);
  const outputs = await chain.unspent(record.address);
  // An unconfirmed output can be replaced, and a refund of it would then block the rest.
  // Someone else's small change must not go before the real amount while that one is still confirming.
  const allConfirmed = outputs.every(o => o.confirmed);
  const lockup = outputs.find(o => o.confirmed && (allConfirmed || o.amountSat >= record.expectedAmount));
  if (!lockup && outputs.length) return phase === 'refundable' ? { state: 'waiting', detail: 'Waiting for your payment to confirm.' } : { state: 'idle' };
  if (!lockup) {
    // Never funded, or this wallet's own payment is not on the explorer yet: nothing to conclude.
    if (!(await chain.lockup(record.address)) || (record.txid && !(await chain.known(record.txid)))) return { state: 'idle' };
    return phase === 'settled' ? { state: 'settled' } : { state: 'blocked', detail: 'The lockup was already spent.' };
  }
  const tip = await chain.tip();
  if (tip < record.timeoutBlockHeight) {
    // The maker may still pay. From the timeout on, unspent bitcoin comes back whatever the maker says.
    if (phase !== 'refundable') return { state: 'idle' };
    const blocks = record.timeoutBlockHeight - tip;
    return { state: 'waiting', detail: `Your bitcoin can be taken back in ${blocks} block${blocks === 1 ? '' : 's'}.` };
  }
  const mnemonic = await deps.mnemonic();
  if (!mnemonic) return { state: 'waiting', detail: 'Unlock the wallet to take back this swap.' };
  if (deriveSwapPublicKey(mnemonic, record.keyIndex) !== record.refundPublicKey) return { state: 'blocked', detail: 'This swap belongs to another wallet.' };
  const destination = await deps.destination(network);
  if (!destination) return { state: 'waiting', detail: 'Connect the on-chain wallet to take back this swap.' };
  const paymentHash = String((decodeBolt11(record.invoice) as any).sections?.find((x: any) => x.name === 'payment_hash')?.value ?? '');
  const tree = treeOf(record, record.refundPublicKey, paymentHash, network);
  const refund = buildSubmarineRefund({
    tree, lockup, privateKey: deriveSwapPrivateKey(mnemonic, record.keyIndex), timeoutBlockHeight: record.timeoutBlockHeight,
    destination, feeSat: feeFor(await chain.feeRate(), REFUND_VSIZE, lockup.amountSat), network: btcNetworkOf(network),
  });
  await patchMakerV2Swap(record.id, { refundTxid: refund.txid, refundHex: refund.hex, settleError: undefined });
  await chain.broadcast(refund.hex);
  return { state: 'refunded', txid: refund.txid, broadcast: true };
}

/** One pass over one swap. Safe to repeat: it never signs a second transaction for the same lockup. */
export async function settleMakerV2Swap(record: MakerV2SwapRecord, deps: SettleDeps): Promise<SettleOutcome> {
  if (!canSettle(record)) return { state: 'idle' };
  const network = record.network ?? networkOfAddress(record.kind === 'reverse' ? record.lockupAddress : record.address);
  if (!network) return { state: 'blocked', detail: 'This swap\'s network is unknown.' };
  const chain = chainOf(network, deps.fetcher ?? fetch);
  try {
    return record.kind === 'reverse' ? await claimReverse(record, network, deps, chain) : await refundSubmarine(record, network, deps, chain);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The swap could not be finished.';
    await patchMakerV2Swap(record.id, { settleError: detail }).catch(() => undefined);
    return { state: 'blocked', detail };
  }
}

let running: Promise<void> | null = null;
/**
 * One pass over every saved swap that still has something to do on-chain: refresh what the
 * maker says, then claim or refund where the chain allows it. Passes never overlap.
 */
export function runMakerV2Settlement(deps: SettleDeps): Promise<void> {
  running ??= (async () => {
    const swaps = await resumePendingMakerV2Swaps(deps.fetcher ?? fetch);
    for (const swap of swaps) {
      if (!canSettle(swap) || swap.settledAt) continue;
      // A reverse swap the maker reports as failed, expired or refunded has nothing left to claim.
      if (swap.kind === 'reverse' && !swap.claimTxid && classifyMakerV2Status('reverse', swap.status) === 'failed') continue;
      // Agreed and never paid: there is nothing on-chain to look for.
      if (swap.kind === 'submarine' && !swap.startedAt && !swap.txid && classifyMakerV2Status('submarine', swap.status) !== 'refundable') continue;
      const outcome = await settleMakerV2Swap(swap, deps);
      if (outcome.state === 'settled' || ((outcome.state === 'claimed' || outcome.state === 'refunded') && !outcome.broadcast)) {
        await patchMakerV2Swap(swap.id, { settledAt: Date.now() }).catch(() => undefined);
      }
    }
  })().catch(() => undefined).finally(() => { running = null; });
  return running;
}

/** True while a saved swap may still need a claim or a refund from this wallet. */
export function needsSettlement(swap: MakerV2SwapRecord): boolean {
  if (!canSettle(swap) || swap.settledAt) return false;
  if (swap.kind === 'reverse') return !!swap.claimTxid || classifyMakerV2Status('reverse', swap.status) !== 'failed';
  return !!swap.refundTxid || !!swap.txid || !!swap.startedAt || classifyMakerV2Status('submarine', swap.status) === 'refundable';
}
