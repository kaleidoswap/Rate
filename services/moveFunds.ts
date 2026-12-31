/**
 * Moves bitcoin between this wallet's own accounts. A move is a payment to an address or invoice
 * another account makes, sent by Send's engine at most once and followed until the money is there.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Wallet } from '@arkade-os/sdk';
import DatabaseService from './DatabaseService';
import {
  checkPaymentStatus, confirmPaymentOffer, executePaymentOffer, PaymentNotSentError, prepareKaleidoPay, previewInput, quotePaymentOffers,
  type Network, type PaymentOffer, type PaymentResult, type Preview,
} from './kaleidoPay';
import { claimArkadeLightningReceive, createArkadeLightningReceive, estimateArkadeLightningReceive } from './kaleidoPay/arkadeIntents';
import { arkadeExitFee } from './kaleidoPay/arkadePay';
import { arkadeReceiveOptions, receiveAccountChain } from './kaleidoPay/connect';
import { lightningInvoice } from './makerV2';
import { hasOnchainWallet, makerWalletFees, onchainBitcoin } from './makerSwapRun';
import { swapContext } from './makerSwaps';
import { protocolManager, rgbAccountAdapter } from './protocols';
import { arkadeWalletOf } from './protocols/arkadeWallet';

export type MoveAccount = 'onchain' | 'arkade' | 'spark';
export const MOVE_ACCOUNT_NAME: Record<MoveAccount, string> = { onchain: 'On-chain', arkade: 'Arkade', spark: 'Spark' };

export interface MoveRoute {
  via: string;
  icon: 'lightning' | 'onchain' | 'arkade' | 'spark';
  /** Seconds over Lightning, else it waits for the Bitcoin network. */
  instant: boolean;
  /** A cost only known once the money arrives. */
  later?: string;
}

const LIGHTNING: MoveRoute = { via: 'Lightning', icon: 'lightning', instant: true };
const ROUTES: Record<string, MoveRoute> = {
  'arkade>spark': LIGHTNING,
  'spark>arkade': LIGHTNING,
  'onchain>arkade': { via: 'Arkade deposit', icon: 'arkade', instant: false },
  'arkade>onchain': { via: 'Arkade exit', icon: 'arkade', instant: false },
  'onchain>spark': { via: 'Spark deposit', icon: 'spark', instant: false, later: 'Spark takes a small network fee when it collects the deposit.' },
  'spark>onchain': { via: 'Spark withdrawal', icon: 'spark', instant: false },
};
export const moveRoute = (from: MoveAccount, to: MoveAccount): MoveRoute | undefined => ROUTES[`${from}>${to}`];

export interface MoveBalance { account: MoveAccount; network: Network; sats: number | null }

const adapterOf = (account: 'ARKADE' | 'SPARK'): any => protocolManager.getAdapterIfAvailable(account);
const whole = (n: unknown): number | null => (n !== undefined && n !== null && Number.isFinite(Number(n)) ? Math.max(0, Math.floor(Number(n))) : null);

/** The connected accounts money can be moved between, with what each can spend now. */
export async function moveAccounts(): Promise<MoveBalance[]> {
  const [arkade, spark, onchain] = [receiveAccountChain('ARKADE'), receiveAccountChain('SPARK'), receiveAccountChain('RGB')];
  const confirmed = (account: 'ARKADE' | 'SPARK') => Promise.resolve(adapterOf(account).getBtcBalance()).then(b => whole(b?.confirmed)).catch(() => null);
  const all = await Promise.all([
    onchain && hasOnchainWallet(onchain) ? onchainBitcoin().then(b => ({ account: 'onchain' as const, network: onchain, sats: whole(b?.total) })) : null,
    arkade ? confirmed('ARKADE').then(sats => ({ account: 'arkade' as const, network: arkade, sats })) : null,
    spark ? confirmed('SPARK').then(sats => ({ account: 'spark' as const, network: spark, sats })) : null,
  ]);
  return all.filter(a => a !== null);
}

/** Where money in `from` can go: accounts on the same network. */
export const moveTargets = (accounts: MoveBalance[], from: MoveAccount): MoveBalance[] => {
  const source = accounts.find(a => a.account === from);
  return accounts.filter(a => a.account !== from && a.network === source?.network && !!moveRoute(from, a.account));
};

export interface MoveQuote {
  from: MoveAccount;
  to: MoveAccount;
  network: Network;
  /** What arrives. */
  sats: number;
  feeSat: number;
  totalSat: number;
  /** Seconds since the epoch. */
  expiresAt: number;
  preview: Preview;
  offer: PaymentOffer;
  address?: string;
  /** The Arkade receive this move pays. */
  rfqId?: string;
  /** Of the Lightning invoice it pays. */
  paymentHash?: string;
}

interface Destination { request: string; address?: string; rfqId?: string }

const text = (made: any): string => String(typeof made === 'string' ? made : made?.address ?? made?.invoice ?? made?.paymentRequest ?? '').trim();

async function destination(from: MoveAccount, to: MoveAccount, sats: number, onchainAddress?: string): Promise<Destination> {
  if (from === 'spark' && to === 'arkade') {
    const options = arkadeReceiveOptions();
    if (!options) throw new Error('Arkade is not connected.');
    const receive = await createArkadeLightningReceive({ ...options, providerId: 'kaleidoswap' }, sats).catch(() => createArkadeLightningReceive(options, sats));
    return { request: receive.invoice, rfqId: receive.rfqId };
  }
  if (from === 'arkade' && to === 'spark') {
    // Without the BTC_LN layer Spark returns a Spark invoice, which Arkade cannot pay.
    return { request: text(await adapterOf('SPARK').createInvoice({ layer: 'BTC_LN', amount: sats, description: 'Move funds' })) };
  }
  const address = to === 'arkade' ? text(await adapterOf('ARKADE').getBoardingAddress())
    : to === 'spark' ? text(await adapterOf('SPARK').getReceiveAddress())
    : onchainAddress ?? text(await (rgbAccountAdapter() as any).getReceiveAddress());
  return { request: address, address };
}

const paysFrom = (from: MoveAccount, sourceId: string): boolean =>
  (from === 'onchain' ? sourceId === 'rgb-btc' : from === 'arkade' ? sourceId === 'arkade' || sourceId === 'arkade-onchain' : sourceId.startsWith('spark'));

/**
 * What moving `sats` costs. With `binding`, a Lightning provider is also asked for the price it
 * will really pay at, so a refusal shows before the user confirms. Nothing is sent.
 */
export async function quoteMove({ from, to, sats, onchainAddress, binding }: {
  from: MoveAccount; to: MoveAccount; sats: number; onchainAddress?: string; binding?: boolean;
}): Promise<MoveQuote> {
  const network = receiveAccountChain(from === 'onchain' ? 'RGB' : from === 'arkade' ? 'ARKADE' : 'SPARK');
  if (!network || !moveRoute(from, to)) throw new Error('This move is not available.');
  const target = await destination(from, to, sats, onchainAddress);
  if (!target.request) throw new Error(`${MOVE_ACCOUNT_NAME[to]} gave no address to receive on. Try again.`);
  await prepareKaleidoPay();
  const preview = await previewInput(target.request, sats, `move-${Date.now()}`, { networks: [network] });
  const offers = (await quotePaymentOffers(preview)).filter(o => paysFrom(from, o.route.sourceId));
  const priced = offers.filter(o => o.quote && !o.unavailable).sort((a, b) => a.quote!.totalSat! - b.quote!.totalSat!);
  let refused = offers.find(o => o.unavailable)?.unavailable;
  for (const offer of priced) {
    const quote = offer.quote!;
    if (quote.recipientSat !== sats || !Number.isSafeInteger(quote.totalSat)) continue;
    try {
      const totalSat = binding ? await confirmPaymentOffer(preview, offer) : quote.totalSat!;
      return { from, to, network, sats, feeSat: totalSat - sats, totalSat, expiresAt: quote.expiresAt, preview, offer, address: target.address, rfqId: target.rfqId,
        paymentHash: target.address ? undefined : lightningInvoice(target.request).hash };
    } catch (error) { refused = error instanceof Error ? error.message : undefined; }
  }
  throw new Error(refused ?? `${MOVE_ACCOUNT_NAME[from]} cannot pay this move right now.`);
}

/** The cost shown while typing. Spark to Arkade is an estimate: asking for the real price opens a swap. */
export async function estimateMove(params: { from: MoveAccount; to: MoveAccount; sats: number; onchainAddress?: string }): Promise<{ feeSat: number; estimated: boolean }> {
  if (params.from !== 'spark' || params.to !== 'arkade') return { feeSat: (await quoteMove(params)).feeSat, estimated: false };
  const options = arkadeReceiveOptions();
  if (!options) throw new Error('Arkade is not connected.');
  return { feeSat: await estimateArkadeLightningReceive(options, params.sats) - params.sats, estimated: true };
}

/** The most that can arrive when everything in `from` is moved. */
export async function maxMove(from: MoveAccount, to: MoveAccount, balance: number, onchainAddress?: string): Promise<number> {
  const network = receiveAccountChain('RGB');
  if (from === 'onchain') return network ? Math.max(0, balance - (await makerWalletFees(network)).send) : 0;
  if (from === 'arkade' && to === 'onchain') {
    const fee = await arkadeExitFee(adapterOf('ARKADE'), 0);
    if (fee) return Math.max(0, fee.change ?? balance - fee.output - fee.inputs);
  }
  // A percentage and a flat part: twice the cost of half covers both.
  const half = Math.floor(balance / 2);
  if (half < 1) return 0;
  return Math.max(0, balance - 2 * (await estimateMove({ from, to, sats: half, onchainAddress })).feeSat);
}

/** sending: handed to the account, no answer yet. returned: it did not go through and the money is in `from`. */
export type MoveState = 'sending' | 'sent' | 'arrived' | 'returned';

export interface Move {
  id: string;
  from: MoveAccount;
  to: MoveAccount;
  network: Network;
  sats: number;
  feeSat: number;
  totalSat: number;
  sourceId: string;
  state: MoveState;
  createdAt: number;
  doneAt?: number;
  /** The transaction or payment id the paying account gave. */
  reference?: string;
  address?: string;
  rfqId?: string;
  paymentHash?: string;
  /** The transaction the receiving account lists, when it is not `reference`. */
  arrivalTxid?: string;
  detail?: string;
  /** Balances just before, for the summary. */
  before?: { from: number; to: number };
}

export const isMoveOpen = (move: Move): boolean => move.state === 'sending' || move.state === 'sent';

const storeKey = (walletId: number) => `rate-moves:v1:${walletId}`;
const KEPT = 50;
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work);
  turn = run.catch(() => undefined);
  return run;
}

async function read(walletId: number): Promise<Move[]> {
  const saved: unknown = JSON.parse(await AsyncStorage.getItem(storeKey(walletId)) ?? '[]');
  if (!Array.isArray(saved)) throw new Error('The saved moves could not be read.');
  return saved as Move[];
}

/** The oldest finished moves are dropped past `KEPT`; an open one never is. */
const write = (walletId: number, moves: Move[]) =>
  AsyncStorage.setItem(storeKey(walletId), JSON.stringify(moves.filter((move, i) => i < KEPT || isMoveOpen(move))));

const patchMove = (walletId: number, id: string, patch: Partial<Move>): Promise<Move> => inTurn(async () => {
  const moves = await read(walletId);
  const at = moves.findIndex(m => m.id === id);
  if (at < 0) throw new Error('This move is not in the active wallet.');
  moves[at] = { ...moves[at], ...patch };
  await write(walletId, moves);
  return moves[at];
});

const activeWalletId = async (): Promise<number | null> => (await DatabaseService.getInstance().getActiveWallet().catch(() => null))?.id ?? null;

/** The active wallet's moves, newest first. Throws when they can't be read: that is not the same as having none. */
export async function loadMoves(): Promise<Move[]> {
  const wallet = await DatabaseService.getInstance().getActiveWallet();
  return wallet?.id == null ? [] : inTurn(() => read(wallet.id!));
}

function afterPayment(move: Move, result: PaymentResult): Partial<Move> {
  const reference = result.reference ?? move.reference;
  if (result.status === 'failed') {
    return { state: 'returned', doneAt: Date.now(), reference, detail: result.detail ?? `Your bitcoin is still in ${MOVE_ACCOUNT_NAME[move.from]}.` };
  }
  // Arkade pays a Lightning invoice only against the secret Spark reveals when it is paid.
  if (result.status === 'completed' && move.from === 'arkade' && move.to === 'spark') return { state: 'arrived', doneAt: Date.now(), reference, detail: undefined };
  return { state: result.status === 'unknown' && !reference ? move.state : 'sent', reference, detail: result.detail };
}

/** Sends a reviewed move, once. Throws PaymentNotSentError when nothing left the account. */
export async function startMove(quote: MoveQuote, before?: Move['before']): Promise<Move> {
  const walletId = await activeWalletId();
  if (walletId === null) throw new PaymentNotSentError('Unlock your wallet first.');
  const now = Date.now();
  const move: Move = {
    id: `move-${now}-${Math.random().toString(36).slice(2, 8)}`, from: quote.from, to: quote.to, network: quote.network, sats: quote.sats, feeSat: quote.feeSat,
    totalSat: quote.totalSat, sourceId: quote.offer.route.sourceId, state: 'sending', createdAt: now, address: quote.address, rfqId: quote.rfqId, paymentHash: quote.paymentHash, before,
  };
  // Saved first: whatever happens after this, the move can be followed.
  await inTurn(async () => write(walletId, [move, ...await read(walletId)]));
  try {
    return await patchMove(walletId, move.id, afterPayment(move, await executePaymentOffer(quote.preview, quote.offer, move.id)));
  } catch (error) {
    if (error instanceof PaymentNotSentError) await inTurn(async () => write(walletId, (await read(walletId)).filter(m => m.id !== move.id)));
    throw error;
  }
}

/** Set once the money is in the receiving account, by that account's own reading. */
async function arrival(move: Move): Promise<Pick<Move, 'arrivalTxid'> | null> {
  if (move.to === 'onchain') {
    if (!move.address) return null;
    const txs = await (await swapContext()).esplora.addressTxs(move.address);
    const found = txs.find(tx => tx.status?.confirmed && tx.vout?.some(o => o.scriptpubkey_address === move.address && Number(o.value) >= move.sats));
    return found ? { arrivalTxid: found.txid } : null;
  }
  if (move.to === 'arkade' && move.rfqId) {
    const options = arkadeReceiveOptions();
    return !!options && await claimArkadeLightningReceive(options.wallet, options.arkServerUrl, move.rfqId) === 'settled' ? {} : null;
  }
  if (move.from !== 'onchain' || !move.reference) return null;
  if (move.to === 'arkade') {
    const wallet: Wallet | null = arkadeWalletOf(adapterOf('ARKADE'));
    const entry = (await wallet?.getTransactionHistory())?.find(e => e.key.boardingTxid === move.reference && e.settled);
    // Once settled, Arkade lists the deposit under its own transaction.
    return entry ? { arrivalTxid: entry.key.arkTxid || entry.key.commitmentTxid || move.reference } : null;
  }
  const spark = adapterOf('SPARK');
  if (!move.address || !spark?.claimSparkL1Deposit) return null;
  if ((await spark.claimSparkL1Deposit({ address: move.address }))?.txids?.includes(move.reference)) return {};
  return await claimedBefore(spark, move.address, move.reference) ? {} : null;
}

/** A deposit Receive or another pass collected is listed only when claimed ones are asked for too. */
async function claimedBefore(spark: any, address: string, txid: string): Promise<boolean> {
  const wallet = spark.getUnderlyingSparkWallet?.();
  if (!wallet?.getUtxosForDepositAddress) return false;
  const listed = async (unclaimedOnly: boolean) => ((await wallet.getUtxosForDepositAddress(address, 100, 0, unclaimedOnly)) ?? []).some((u: any) => u.txid === txid);
  return await listed(false) && !await listed(true);
}

const FOLLOW_MS = 30 * 24 * 60 * 60 * 1000;

async function followMove(walletId: number, move: Move): Promise<void> {
  const arrived = await arrival(move).catch(() => null);
  if (arrived) {
    // The on-chain wallet reads the chain only when asked: its balance has to include this.
    if (move.to === 'onchain') await onchainBitcoin(true);
    await patchMove(walletId, move.id, { ...arrived, state: 'arrived', doneAt: Date.now(), detail: undefined });
    return;
  }
  const result = await checkPaymentStatus(move.sourceId, move.id);
  if (result.status !== 'unknown' || result.reference || result.detail) await patchMove(walletId, move.id, afterPayment(move, result));
}

let running: Promise<void> | null = null;
const sending = (move: Move) => move.state === 'sending' && Date.now() - move.createdAt < 60_000;

/** Follows the active wallet's open moves. No network call without one. */
export function followMoves(): Promise<void> {
  running ??= (async () => {
    const walletId = await activeWalletId();
    if (walletId === null) return;
    const open = (await inTurn(() => read(walletId))).filter(m => isMoveOpen(m) && !sending(m) && Date.now() - m.createdAt < FOLLOW_MS);
    if (!open.length) return;
    await prepareKaleidoPay();
    for (const move of open) await followMove(walletId, move).catch(() => undefined);
  })().finally(() => { running = null; });
  return running;
}
