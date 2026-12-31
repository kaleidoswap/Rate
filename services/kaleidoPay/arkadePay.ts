import { recoverArkadePending } from '../protocols/arkadePending';
import { arkadeFailureCode, arkadeSendFailure, recordArkadeSendFailure } from './arkadeSendFailure';
/**
 * Arkade as KaleidoPay accounts:
 *  - `arkade`: pays an Ark address on this wallet's own Ark server directly, and pays
 *    Lightning invoices through Arkade Intents solvers (see ./arkadeIntents.ts);
 *  - `arkade-onchain`: pays a bitcoin address by a collaborative exit (offboard).
 *
 * Fees come from the Ark server's own fee table (`getInfo().fees`). A fee the server
 * does not state is unknown, and an unknown fee is never shown as 0: the option is
 * then unavailable instead.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Address, NETWORK, OutScript, TEST_NETWORK } from '@scure/btc-signer';
import { registerKaleidoPayAccount } from './index';
import type { AccountQuoteOption, Network, PayAccount, PaymentResult, Preview, Quote, Route } from './index';
import { PaymentNotSentError } from './errors';
import { ARKADE_INTENTS_SWAP_ID, createArkadeIntentsSwap } from './arkadeIntents';
import type { ArkadeSwapStore } from 'kaleidoswap/arkade';
import { arkadeServerUrlOf, arkadeWalletOf } from '../protocols/arkadeWallet';
import type { Wallet } from '@arkade-os/sdk';

/** The ArkadeWdkAdapter surface used here. `arkInfo` and `arkSdk` are adapter internals. */
export interface ArkadePayAdapter {
  sendPayment(request: { invoice: string; amount?: number }): Promise<any>;
  getPaymentStatus?(reference: string): Promise<{ status?: string; amount?: number }>;
  offboard?(address: string, amount?: number): Promise<{ txid: string }>;
  getBtcBalance(): Promise<{ confirmed: number }>;
  isConnected?(): boolean;
}
interface ArkadeInternals {
  arkInfo?: { signerPubkey?: string; deprecatedSigners?: { pubkey: string; cutoffDate: bigint }[]; network?: string; dust?: bigint | number | string; fees?: { txFeeRate?: string; intentFee?: Record<string, string | undefined> } } | null;
  arkSdk?: { classifyContractSigner?: (key: string, info: any) => { status: string }; ArkAddress?: { decode(address: string): { serverPubKey: Uint8Array } }; Estimator?: new (config: Record<string, unknown>) => {
    evalOnchainOutput(o: { amount: bigint; script: string }): { satoshis: number };
    evalOffchainInput(i: { amount: bigint; type: 'recoverable' | 'vtxo'; weight: number; birth?: Date; expiry?: Date }): { satoshis: number };
  } } | null;
}

const QUOTE_TTL_S = 120;
/** Standard P2TR dust limit on Arkade when the server does not report a custom dust threshold. */
export const ARKADE_DEFAULT_DUST_SAT = 330;
const FEE_UNAVAILABLE = 'Arkade did not report its fee for this payment, so a complete quote is not available.';
const internals = (adapter: ArkadePayAdapter) => adapter as unknown as ArkadeInternals;
const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** Minimum sendable amount on Arkade (server dust limit, defaulting to 330 sats). */
export function arkadeMinAmountSat(adapter: ArkadePayAdapter): number {
  const raw = internals(adapter).arkInfo?.dust;
  if (typeof raw === 'bigint' && raw > 0n && raw <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(raw);
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.ceil(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return ARKADE_DEFAULT_DUST_SAT;
}

/** A fee number the server states (sats, or sat/vB); '' / missing / malformed is unknown. */
function statedNumber(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '' || !/^\d+(\.\d+)?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Fee of an out-of-round Ark transaction: the adapter's 150 vB at the server's txFeeRate. */
export function arkadeOffchainFee(adapter: ArkadePayAdapter): number | null {
  const rate = statedNumber(internals(adapter).arkInfo?.fees?.txFeeRate);
  return rate === null ? null : Math.ceil(150 * rate);
}

export interface ArkadeExitFee {
  /** Taken from the exit's on-chain output. Ramps.offboard deducts it from the amount it is given. */
  output: number;
  /** Taken from the coins the exit spends. */
  inputs: number;
  /** What stays in Arkade; undefined when the coins were not read. */
  change?: number;
}

/**
 * Fees of a collaborative exit delivering `amountSat`. The SDK spends every coin in an exit and
 * the server may charge each one by its age, so that part is read from the wallet's own coins.
 */
export async function arkadeExitFee(adapter: ArkadePayAdapter, amountSat: number, outputScriptHex?: string): Promise<ArkadeExitFee | null> {
  const output = exitOutputFee(adapter, amountSat, outputScriptHex);
  const intentFee = internals(adapter).arkInfo?.fees?.intentFee;
  if (output === null || !intentFee) return null;
  const free = (fee?: string) => !fee?.trim() || statedNumber(fee) === 0;
  if (!free(intentFee.offchainOutput)) return null; // the change would be charged too
  if (free(intentFee.offchainInput)) return { output, inputs: 0 };
  const Estimator = internals(adapter).arkSdk?.Estimator;
  const wallet: Wallet | null = arkadeWalletOf(adapter);
  if (!Estimator || !wallet?.getSpendableVtxos) return null;
  try {
    const estimator = new Estimator(intentFee);
    let inputs = 0;
    let left = -(amountSat + output);
    for (const coin of await wallet.getSpendableVtxos({ withRecoverable: true, withUnrolled: false, genericallySpendableOnly: true })) {
      const fee = Number(estimator.evalOffchainInput({
        amount: BigInt(coin.value), type: coin.isSwept ? 'recoverable' : 'vtxo', weight: 0, birth: coin.createdAt, expiry: coin.expiresAt,
      }).satoshis);
      if (!Number.isSafeInteger(fee) || fee < 0) return null;
      if (fee >= coin.value) continue; // the SDK leaves these out
      inputs += fee;
      left += coin.value - fee;
    }
    return { output, inputs, change: left };
  } catch { return null; }
}

function exitOutputFee(adapter: ArkadePayAdapter, amountSat: number, outputScriptHex?: string): number | null {
  const fees = internals(adapter).arkInfo?.fees;
  if (!fees?.intentFee) return null;
  const output = fees.intentFee.onchainOutput ?? '';
  const flat = output.trim() === '' ? 0 : statedNumber(output);
  let fee: number | null = flat === null ? null : Math.ceil(flat);
  // A fee program (not a plain number) is evaluated with the SDK's own estimator.
  const Estimator = internals(adapter).arkSdk?.Estimator;
  if (fee === null && Estimator && outputScriptHex) {
    try {
      const estimator = new Estimator(fees.intentFee);
      const at = (amount: number) => Number(estimator.evalOnchainOutput({ amount: BigInt(amount), script: outputScriptHex }).satoshis);
      const first = at(amountSat);
      const second = at(amountSat + first);
      fee = Number.isSafeInteger(second) && second >= 0 && at(amountSat + second) === second ? second : null;
    } catch { fee = null; }
  }
  return fee;
}

const REGTEST_NETWORK = { ...TEST_NETWORK, bech32: 'bcrt' };
/** The output script of a bitcoin address, for the server's fee program. */
export function outputScriptHex(address: string, network: Network): string | undefined {
  const net = network === 'mainnet' ? NETWORK : network === 'regtest' ? REGTEST_NETWORK : TEST_NETWORK;
  try { return toHex(OutScript.encode(Address(net).decode(address))); } catch { return undefined; }
}

async function spendableSats(adapter: ArkadePayAdapter): Promise<number | null> {
  try {
    const confirmed = Number((await adapter.getBtcBalance())?.confirmed);
    return Number.isSafeInteger(confirmed) && confirmed >= 0 ? confirmed : null;
  } catch { return null; }
}


/**
 * Whether `address` is an Ark address of this wallet's Ark server. Throws a message saying
 * why not, so a Bark (or other server's) address is left to the account that can pay it.
 */
export function assertOwnArkServer(adapter: ArkadePayAdapter, address: string): void {
  const { arkInfo, arkSdk } = internals(adapter);
  const signer = arkInfo?.signerPubkey?.trim().toLowerCase();
  if (!arkSdk?.ArkAddress || !signer) throw new Error('Arkade could not check which Ark server this address belongs to.');
  let server: string;
  try { server = toHex(arkSdk.ArkAddress.decode(address).serverPubKey).toLowerCase(); }
  catch { throw new Error('This is not a valid Ark address.'); }
  const signerXOnly = /^0[23][0-9a-f]{64}$/.test(signer) ? signer.slice(2) : signer;
  // The SDK accepts the operator's previous signer until its rotation cutoff.
  // Comparing only today's key incorrectly rejects still-valid recipient addresses.
  const classification = arkSdk.classifyContractSigner?.(server, arkInfo);
  if (classification?.status === 'EXPIRED') {
    throw new Error('This Arkade address has expired after an operator key rotation. Ask the recipient for a new receive address.');
  }
  if (classification ? !['CURRENT', 'MIGRATABLE', 'DUE_NOW'].includes(classification.status) : server !== signerXOnly) {
    throw new Error('This address uses an Arkade operator key this wallet does not recognize. Ask the recipient for a fresh Arkade address or use Lightning.');
  }
}

async function persist(key: string, result: PaymentResult): Promise<PaymentResult> {
  await AsyncStorage.setItem(key, JSON.stringify(result));
  return result;
}
async function saved(key: string): Promise<PaymentResult> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return { status: 'unknown' };
  try { return JSON.parse(raw) as PaymentResult; } catch { return { status: 'unknown' }; }
}
const txidOf = (r: any): string | undefined => {
  const ref = r?.txid || r?.txId || r?.paymentHash || r?.hash;
  return typeof ref === 'string' && ref.trim() ? ref : undefined;
};

export interface ArkadePayOptions {
  /** KaleidoSwap maker /v2 base URL (RGB network config), for the maker's Intents corridor. */
  makerUrl?: string | null;
  /** Ark server URL; defaults to the connected wallet's own. */
  arkServerUrl?: string;
  /** Override the Intents swap store (tests). */
  store?: ArkadeSwapStore;
  fetchImpl?: typeof fetch;
  registryUrl?: string;
}

/** Ark addresses on this server directly, and Lightning invoices through Arkade Intents. */
export function createArkadeAccount(adapter: ArkadePayAdapter, network: Network, options: ArkadePayOptions = {}): PayAccount & { recover: () => Promise<unknown> } {
  const source = { id: 'arkade', rail: 'ark', network };
  const quotes = new WeakMap<Quote, string>();
  const ref = (attemptId: string) => `kaleidopay-arkade-ark-${attemptId}`;
  const name = 'To their Ark address';
  const intents = createArkadeIntentsSwap({
    sourceId: source.id, rail: source.rail, network,
    wallet: () => arkadeWalletOf(adapter),
    arkServerUrl: () => options.arkServerUrl ?? arkadeServerUrlOf(adapter),
    arkNetwork: () => internals(adapter).arkInfo?.network,
    fundingFee: () => arkadeOffchainFee(adapter),
    balance: () => spendableSats(adapter),
    makerUrl: options.makerUrl, store: options.store, fetchImpl: options.fetchImpl, registryUrl: options.registryUrl,
  });

  async function directQuote(preview: Preview, route: Route): Promise<Quote> {
    const address = preview.addresses?.ark ?? preview.code.arkAddress;
    if (route.kind !== 'direct' || route.to !== `ark:${network}` || !address) throw new Error('The request has no Ark address.');
    assertOwnArkServer(adapter, address);
    const minSat = arkadeMinAmountSat(adapter);
    if (preview.request.amountSat < minSat) {
      throw new Error(`Below Arkade's minimum amount of ${minSat.toLocaleString('en-US')} sats.`);
    }
    const fee = arkadeOffchainFee(adapter);
    if (fee === null) throw new Error(FEE_UNAVAILABLE);
    const total = preview.request.amountSat + fee;
    const balance = await spendableSats(adapter);
    if (balance === null) throw new Error('Could not read your Arkade balance. Please try again.');
    if (total > balance) throw new Error(`Insufficient Arkade balance (${total.toLocaleString('en-US')} sats needed).`);
    const quote: Quote = { recipientSat: preview.request.amountSat, feeSat: fee, totalSat: total,
      expiresAt: Math.floor(Date.now() / 1000) + QUOTE_TTL_S, estimatedSeconds: 5 };
    quotes.set(quote, address);
    return quote;
  }

  return {
    source,
    name: 'Arkade',
    swaps: intents.swaps,
    providerNames: intents.providerNames,
    recover: intents.recover,
    async quoteOptions(preview, route): Promise<AccountQuoteOption[]> {
      if (route.kind === 'swap') return intents.quoteOptions(preview, route);
      try { return [{ id: 'arkade-ark', name, quote: await directQuote(preview, route) }]; }
      catch (e) { return [{ id: 'arkade-ark', name, unavailable: e instanceof Error ? e.message : FEE_UNAVAILABLE }]; }
    },
    async quote(preview, route) {
      if (route.kind === 'direct') return directQuote(preview, route);
      const options = await intents.quoteOptions(preview, route);
      const best = options.flatMap(o => o.quote ? [o.quote] : []).sort((a, b) => a.totalSat! - b.totalSat!)[0];
      if (!best) throw new Error(options.find(o => o.unavailable)?.unavailable ?? 'No Arkade swap provider can pay this.');
      return best;
    },
    async confirm(preview, route, accepted) {
      return route.kind === 'swap' ? intents.confirm(preview, route, accepted) : accepted.totalSat!;
    },
    async execute(preview, route, accepted, attemptId) {
      if (route.kind === 'swap') {
        if (route.providerId !== ARKADE_INTENTS_SWAP_ID) throw new PaymentNotSentError('Unknown swap provider.');
        return intents.execute(preview, route, accepted, attemptId);
      }
      const address = quotes.get(accepted);
      if (!address || address !== (preview.addresses?.ark ?? preview.code.arkAddress) || accepted.expiresAt <= Math.floor(Date.now() / 1000)) {
        throw new PaymentNotSentError('Review the payment again to get a fresh quote.');
      }
      const fee = arkadeOffchainFee(adapter);
      const balance = await spendableSats(adapter);
      if (fee === null || fee > accepted.feeSat!) throw new PaymentNotSentError('The Arkade fee changed. Review the payment again.');
      if (balance === null || accepted.totalSat! > balance) throw new PaymentNotSentError('Insufficient Arkade balance. Nothing was sent.');
      quotes.delete(accepted);
      // Keep an explicit direct-send record even if the SDK throws or the response
      // is lost. An absent txid cannot be recovered by querying the Intents swap store.
      await persist(ref(attemptId), { status: 'unknown', detail: 'Arkade has not returned a payment receipt. Check Activity before trying again.' });
      let sent: any;
      try { sent = await adapter.sendPayment({ invoice: address, amount: accepted.recipientSat }); }
      catch (error) {
        await recordArkadeSendFailure(attemptId, error).catch(() => undefined);
        if (arkadeFailureCode(error) === 'amount') {
          throw new PaymentNotSentError(`${arkadeSendFailure(error)} Nothing was sent.`);
        }
        return persist(ref(attemptId), { status: 'unknown', detail: `${arkadeSendFailure(error)} The payment outcome is unverified; check Activity before trying again.` });
      }
      // An out-of-round Ark payment is final once the server cosigns it, which is when the call returns.
      const txid = txidOf(sent);
      const result: PaymentResult = sent?.status === 'failed' ? { status: 'failed' }
        : sent?.status === 'pending' ? { status: 'pending', reference: txid }
        : txid && (['confirmed', 'completed', 'settled', 'success'].includes(sent?.status) || (sent?.status == null && Number(sent?.amount) === accepted.recipientSat)) ? { status: 'completed', reference: txid } : { status: 'unknown', reference: txid };
      return persist(ref(attemptId), result);
    },
    async status(attemptId) {
      const direct = await saved(ref(attemptId));
      if (direct.status === 'completed' || direct.status === 'failed') return direct;
      if (direct.reference && adapter.getPaymentStatus) {
        const current = await adapter.getPaymentStatus(direct.reference);
        const status = ['confirmed', 'completed', 'settled', 'success'].includes(current.status ?? '') ? 'completed'
          : current.status === 'failed' ? 'failed' : current.status === 'pending' ? 'pending' : 'unknown';
        return persist(ref(attemptId), { status, reference: direct.reference });
      }
      return direct.reference || direct.detail ? direct : intents.status(attemptId);
    },
  };
}

/** Pays a bitcoin address from the Arkade balance by a collaborative exit (offboard). */
export function createArkadeOnchainAccount(adapter: ArkadePayAdapter, network: Network): PayAccount {
  const quotes = new WeakMap<Quote, { address: string; output: number; fee: number }>();
  const ref = (attemptId: string) => `kaleidopay-arkade-onchain-${attemptId}`;
  const name = 'On-chain send (Arkade exit)';

  async function quote(preview: Preview, route: Route): Promise<Quote> {
    const address = preview.code.address;
    if (route.kind !== 'direct' || route.to !== `btc:${network}` || !address) throw new Error('The request has no bitcoin address.');
    if (typeof adapter.offboard !== 'function') throw new Error('This Arkade wallet version cannot send on-chain.');
    const minSat = arkadeMinAmountSat(adapter);
    if (preview.request.amountSat < minSat) {
      throw new Error(`Below Arkade's minimum amount of ${minSat.toLocaleString('en-US')} sats.`);
    }
    const exit = await arkadeExitFee(adapter, preview.request.amountSat, outputScriptHex(address, network));
    if (exit === null) throw new Error(FEE_UNAVAILABLE);
    const fee = exit.output + exit.inputs;
    const total = preview.request.amountSat + fee;
    const balance = await spendableSats(adapter);
    if (balance === null) throw new Error('Could not read your Arkade balance. Please try again.');
    if (total > balance) throw new Error(`Insufficient Arkade balance (${total.toLocaleString('en-US')} sats needed).`);
    if (exit.change !== undefined && exit.change < 0) throw new Error(`Insufficient Arkade balance (${total.toLocaleString('en-US')} sats needed).`);
    if (exit.change && exit.change < minSat) {
      throw new Error(`This would leave ${exit.change.toLocaleString('en-US')} sats in Arkade, too few to keep there. Send everything, or leave at least ${minSat.toLocaleString('en-US')} sats.`);
    }
    const result: Quote = { recipientSat: preview.request.amountSat, feeSat: fee, totalSat: total,
      expiresAt: Math.floor(Date.now() / 1000) + QUOTE_TTL_S };
    quotes.set(result, { address, output: exit.output, fee });
    return result;
  }

  return {
    source: { id: 'arkade-onchain', rail: 'btc', network },
    name: 'Arkade',
    swaps: [],
    quote,
    async quoteOptions(preview, route) {
      try { return [{ id: 'arkade-onchain', name, quote: await quote(preview, route) }]; }
      catch (e) { return [{ id: 'arkade-onchain', name, unavailable: e instanceof Error ? e.message : FEE_UNAVAILABLE }]; }
    },
    async execute(preview, route, accepted, attemptId) {
      const approval = quotes.get(accepted);
      if (!approval || approval.address !== preview.code.address || accepted.expiresAt <= Math.floor(Date.now() / 1000)) {
        throw new PaymentNotSentError('Review the payment again to get a fresh quote.');
      }
      const exit = await arkadeExitFee(adapter, accepted.recipientSat, outputScriptHex(approval.address, network));
      // The fee on a coin only falls as it ages.
      if (exit === null || exit.output !== approval.output || exit.output + exit.inputs > approval.fee) throw new PaymentNotSentError('The Arkade exit fee changed. Review the payment again.');
      const balance = await spendableSats(adapter);
      if (balance === null || accepted.totalSat! > balance) throw new PaymentNotSentError('Insufficient Arkade balance. Nothing was sent.');
      quotes.delete(accepted);
      let sent: { txid: string };
      try {
        // Ramps deducts the output fee from what it is given, so the receiver gets exactly recipientSat.
        sent = await adapter.offboard!(approval.address, accepted.recipientSat + exit.output);
      } catch (error) {
        // These are raised while selecting coins, before anything is submitted.
        const message = error instanceof Error ? error.message : String(error);
        if (/Amount is greater than total|No vtxos available|DustChange|dust|can't deduct fees|Destination address required|Invalid offboard amount/i.test(message)) {
          throw new PaymentNotSentError(`Arkade could not send this on-chain: ${message}`);
        }
        throw error;
      }
      // The commitment transaction carrying the output is the receipt.
      const result: PaymentResult = sent?.txid ? { status: 'completed', reference: sent.txid } : { status: 'unknown' };
      return persist(ref(attemptId), result);
    },
    status: attemptId => saved(ref(attemptId)),
  };
}

/**
 * Registers the Arkade accounts with KaleidoPay and runs one recovery pass over Arkade
 * Intents swaps a restart interrupted. Returns the unregister function.
 */
export function connectArkadePayAccounts(adapter: ArkadePayAdapter, network: Network, options: ArkadePayOptions = {}): () => void {
  const account = createArkadeAccount(adapter, network, options);
  const unregister = [registerKaleidoPayAccount(account), registerKaleidoPayAccount(createArkadeOnchainAccount(adapter, network))];
  void account.recover().catch(() => undefined);
  const wallet = arkadeWalletOf(adapter);
  if (wallet?.finalizePendingTxs) void recoverArkadePending(wallet).catch(() => undefined);
  return () => unregister.forEach(u => u());
}
