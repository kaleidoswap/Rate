/**
 * Finishing a Bitcoin swap with the KaleidoSwap maker: claiming what the maker
 * locked on-chain (a swap out of Lightning) and taking back what the wallet
 * locked when the maker did not pay (a swap into Lightning).
 *
 * The lockup is a taproot output whose key path is the MuSig2 aggregate of the
 * maker's key and the wallet's, and whose script tree has two leaves: claim
 * (the preimage and the claimer's signature) and refund (the refunder's
 * signature after the timeout block). Both spends here go through the script
 * path, so neither needs the maker's cooperation and a claim never shows the
 * maker the preimage before the transaction that uses it.
 *
 * Everything in this file is pure: no network, no storage. It builds and signs;
 * the caller checks the chain, broadcasts and keeps the record.
 */
import * as btc from '@scure/btc-signer';
import { keyAggExport, keyAggregate } from '@scure/btc-signer/musig2';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { secp256k1 } from '@noble/curves/secp256k1';

export type MakerSwapKind = 'reverse' | 'submarine';
export type BtcNetwork = typeof btc.NETWORK;

/** Bitcoin test networks (signet, Mutinynet, testnet) share one address format. */
export const TEST_NETWORK: BtcNetwork = { bech32: 'tb', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef };
export const REGTEST_NETWORK: BtcNetwork = { ...TEST_NETWORK, bech32: 'bcrt' };
export function btcNetworkOf(network: string): BtcNetwork {
  if (network === 'mainnet' || network === 'bitcoin') return btc.NETWORK;
  return network === 'regtest' ? REGTEST_NETWORK : TEST_NETWORK;
}

const OP = { SIZE: 0x82, EQUALVERIFY: 0x88, HASH160: 0xa9, CHECKSIG: 0xac, CHECKSIGVERIFY: 0xad, CLTV: 0xb1 };
const concat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const push = (data: Uint8Array) => concat(Uint8Array.of(data.length), data);
const xOnly = (pubkey: Uint8Array) => (pubkey.length === 33 ? pubkey.slice(1) : pubkey);
/** A block height as a minimal script number push. */
function pushHeight(height: number): Uint8Array {
  if (!Number.isSafeInteger(height) || height <= 16 || height >= 500_000_000) throw new Error('The swap has an invalid timeout block.');
  const bytes: number[] = [];
  for (let n = height; n > 0; n = Math.floor(n / 256)) bytes.push(n % 256);
  if (bytes[bytes.length - 1] & 0x80) bytes.push(0);
  return push(Uint8Array.from(bytes));
}

export interface MakerSwapTreeInput {
  kind: MakerSwapKind;
  /** The maker's key (33-byte compressed, hex): it refunds a reverse swap and claims a submarine one. */
  makerPublicKey: string;
  /** The wallet's key for this swap (33-byte compressed, hex). */
  ourPublicKey: string;
  /** SHA-256 of the preimage: the invoice's payment hash, hex. */
  paymentHash: string;
  timeoutBlockHeight: number;
  network: BtcNetwork;
}

export interface MakerSwapTree {
  address: string;
  script: Uint8Array;
  claimScript: Uint8Array;
  refundScript: Uint8Array;
  payment: ReturnType<typeof btc.p2tr>;
}

/** The lockup this swap's keys, hash and timeout define. Its address must be the one the maker gave. */
export function makerSwapTree(input: MakerSwapTreeInput): MakerSwapTree {
  const maker = hexToBytes(input.makerPublicKey);
  const ours = hexToBytes(input.ourPublicKey);
  if (maker.length !== 33 || ours.length !== 33) throw new Error('The swap keys must be compressed public keys.');
  const hash = ripemd160(hexToBytes(input.paymentHash));
  const claimer = input.kind === 'reverse' ? ours : maker;
  const refunder = input.kind === 'reverse' ? maker : ours;
  const claimScript = input.kind === 'reverse'
    ? concat(Uint8Array.of(OP.SIZE, 0x01, 0x20, OP.EQUALVERIFY, OP.HASH160), push(hash), Uint8Array.of(OP.EQUALVERIFY), push(xOnly(claimer)), Uint8Array.of(OP.CHECKSIG))
    : concat(Uint8Array.of(OP.HASH160), push(hash), Uint8Array.of(OP.EQUALVERIFY), push(xOnly(claimer)), Uint8Array.of(OP.CHECKSIG));
  const refundScript = concat(push(xOnly(refunder)), Uint8Array.of(OP.CHECKSIGVERIFY), pushHeight(input.timeoutBlockHeight), Uint8Array.of(OP.CLTV));
  // The key path: the maker's key first, then the wallet's, unsorted.
  const internalKey = keyAggExport(keyAggregate([maker, ours]));
  const payment = btc.p2tr(internalKey, [{ script: claimScript }, { script: refundScript }], input.network, true);
  if (!payment.address) throw new Error('Could not derive the swap address.');
  return { address: payment.address, script: payment.script, claimScript, refundScript, payment };
}

export interface MakerSpendInput {
  tree: MakerSwapTree;
  lockup: { txid: string; vout: number; amountSat: number };
  /** The wallet's private key for this swap, hex. */
  privateKey: string;
  /** Where the bitcoin goes: an address of this wallet. */
  destination: string;
  feeSat: number;
  network: BtcNetwork;
}

/** Virtual size of a one-input, one-output script-path spend of the lockup, for fee estimates. */
export const CLAIM_VSIZE = 140;
export const REFUND_VSIZE = 125;
const DUST_SAT = 330;

function spend(input: MakerSpendInput, leaf: 'claim' | 'refund', extraWitness: Uint8Array[], lockTime: number): { hex: string; txid: string; outputSat: number } {
  const script = leaf === 'claim' ? input.tree.claimScript : input.tree.refundScript;
  const outputSat = input.lockup.amountSat - input.feeSat;
  if (!Number.isSafeInteger(input.feeSat) || input.feeSat <= 0) throw new Error('The network fee is not valid.');
  if (outputSat < DUST_SAT) throw new Error('The swap is too small to move after the network fee.');
  const key = hexToBytes(input.privateKey);
  const signer = bytesToHex(xOnly(secp256k1.getPublicKey(key, true)));
  if (!bytesToHex(script).includes(signer)) throw new Error('This wallet does not hold the key for this swap.');
  const entry = (input.tree.payment.tapLeafScript ?? []).find(([, scriptWithVersion]) => bytesToHex(scriptWithVersion.slice(0, -1)) === bytesToHex(script));
  if (!entry) throw new Error('The swap script is missing from its own tree.');
  const tx = new btc.Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, lockTime });
  tx.addInput({
    txid: input.lockup.txid, index: input.lockup.vout,
    witnessUtxo: { script: input.tree.script, amount: BigInt(input.lockup.amountSat) },
    tapInternalKey: input.tree.payment.tapInternalKey, tapMerkleRoot: input.tree.payment.tapMerkleRoot, tapLeafScript: [entry],
    // A refund is only valid from its timeout block on, which needs a non-final sequence.
    sequence: 0xfffffffd,
  });
  tx.addOutputAddress(input.destination, BigInt(outputSat), input.network);
  tx.signIdx(key, 0);
  const signature = tx.getInput(0).tapScriptSig?.[0]?.[1];
  if (!signature) throw new Error('Could not sign the swap transaction.');
  tx.updateInput(0, { finalScriptWitness: [signature, ...extraWitness, script, btc.TaprootControlBlock.encode(entry[0])] }, true);
  return { hex: bytesToHex(tx.extract()), txid: tx.id, outputSat };
}

/** Claim a reverse swap's lockup with the preimage. Broadcasting it settles the Lightning payment. */
export function buildReverseClaim(input: MakerSpendInput & { preimage: string }): { hex: string; txid: string; outputSat: number } {
  const preimage = hexToBytes(input.preimage);
  if (preimage.length !== 32) throw new Error('The swap preimage must be 32 bytes.');
  if (!bytesToHex(input.tree.claimScript).includes(bytesToHex(ripemd160(sha256(preimage))))) throw new Error('The preimage does not open this swap.');
  return spend(input, 'claim', [preimage], 0);
}

/** Take back a submarine swap's lockup. Valid from the timeout block on. */
export function buildSubmarineRefund(input: MakerSpendInput & { timeoutBlockHeight: number }): { hex: string; txid: string; outputSat: number } {
  return spend(input, 'refund', [], input.timeoutBlockHeight);
}
