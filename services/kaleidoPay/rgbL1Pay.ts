/**
 * RGB on this phone as a way to pay: the engine's RGB_L1 adapter (rgb-lib through
 * modules/kaleido-rgb) seen through the same RgbPayAdapter shape the RGB node uses,
 * so Send's on-chain and RGB-asset accounts (./rgbPay.ts) work unchanged.
 *
 * No Lightning: only the on-chain bitcoin and RGB invoice accounts are registered.
 */
import { PaymentNotSentError, PaymentUncertainError } from './errors';
import type { Network, PaymentResult } from './index';
import { connectRgbPayAccounts, type RgbPayAdapter } from './rgbPay';
import { createRgbUtxos, DEFAULT_RGB_FEE_RATES, rgbFeeRates, type RgbFeeRates } from '../rgbWallet';
import { createUtxosEstimate } from '../../utils/rgb-wallet';
import { describeRgbError, recordRgbDiagnostic } from '../protocols/rgbDiagnostics';
import { RGB_ONCHAIN_VBYTES } from './rgbPay';

const FEE_RATE_MAX_AGE_MS = 10 * 60_000;

export type RgbFeeSpeed = 'slow' | 'normal' | 'fast';
export const RGB_FEE_SPEEDS: RgbFeeSpeed[] = ['slow', 'normal', 'fast'];

/**
 * The network's fee rates for the wallet, read in the background at most every
 * 10 minutes; undefined until known, so callers fall back to the defaults.
 */
export function networkFeeRates(l1: any, now: () => number = Date.now): () => RgbFeeRates | undefined {
  let rates: RgbFeeRates | undefined;
  let at = -Infinity;
  return () => {
    if (now() - at > FEE_RATE_MAX_AGE_MS) {
      at = now();
      void rgbFeeRates(l1).then((r) => { if (r.live) rates = r; });
    }
    return rates;
  };
}

// The speed Send pays RGB on this phone at; Normal unless the review picks another.
let speed: RgbFeeSpeed = 'normal';
let connected: { rates: () => RgbFeeRates | undefined } | null = null;

export function setRgbL1FeeSpeed(next: RgbFeeSpeed): void { speed = next; }
export function rgbL1FeeSpeed(): RgbFeeSpeed { return speed; }

export interface RgbFeeOption { speed: RgbFeeSpeed; rate: number; feeSat: number; live: boolean }

/**
 * A taproot payment with change is about 155 vB. 300 vB was a node-sized upper
 * bound, and on Mutinynet it quoted 300 sats for a send that paid 155.
 */
export const RGB_L1_ONCHAIN_VBYTES = 160;

/**
 * Slow, Normal and Fast with their estimated fee, while RGB on this phone is Send's RGB wallet; else null.
 * An asset transfer usually spends two inputs (about 255 vB), so it takes the larger size its quote uses.
 */
export function rgbL1FeeOptions(kind: 'bitcoin' | 'asset' = 'bitcoin'): RgbFeeOption[] | null {
  if (!connected) return null;
  const vbytes = kind === 'asset' ? RGB_ONCHAIN_VBYTES : RGB_L1_ONCHAIN_VBYTES;
  const rates = connected.rates() ?? DEFAULT_RGB_FEE_RATES;
  return RGB_FEE_SPEEDS.map((s) => ({ speed: s, rate: rates[s], feeSat: Math.ceil(rates[s] * vbytes), live: rates.live }));
}

export interface RgbSlotPlan { num: number; size: number; feeSat: number; feeRate: number }

const SLOT_SATS = 1000;
let approveSlots: ((plan: RgbSlotPlan) => Promise<boolean>) | null = null;

/** Who asks the user before a send creates the slots it is missing; without one, the send just refuses. */
export function setRgbSlotApproval(ask: ((plan: RgbSlotPlan) => Promise<boolean>) | null): void { approveSlots = ask; }

const hasCode = (error: any, tag: string) =>
  String(error?.code ?? error?.cause?.code ?? '') === tag || String(error?.message ?? '').includes(tag);

/**
 * Sends, and when rgb-lib refuses for want of a slot for the asset change (nothing
 * was sent), offers to create some and sends once more.
 */
export async function sendPreparingSlots<T>(l1: any, send: () => Promise<T>, rate: number): Promise<T> {
  const account = l1.account;
  try { return await send(); } catch (error) {
    if (!approveSlots || !hasCode(error, 'ERR_RGB_INSUFFICIENT_ALLOCATION_SLOTS')) throw error;
  }
  const balance = await l1.getBtcBalance().catch(() => null);
  const spendable = Number(balance?.total ?? balance?.confirmed ?? 0) - Math.ceil(rate * RGB_L1_ONCHAIN_VBYTES);
  // Every send uses one up, so set a few aside when the bitcoin allows it.
  const num = [3, 1].find((n) => createUtxosEstimate({ num: n, size: SLOT_SATS, feeRate: rate, bitcoinSats: spendable }).enough);
  if (!num) throw new PaymentNotSentError('Your RGB wallet needs a little more bitcoin to set aside a slot for the asset change. Add bitcoin to this RGB wallet and try again.');
  const { feeSats } = createUtxosEstimate({ num, size: SLOT_SATS, feeRate: rate });
  if (!await approveSlots({ num, size: SLOT_SATS, feeSat: feeSats, feeRate: rate })) {
    throw new PaymentNotSentError('The wallet was not prepared, so the transfer did not start.');
  }
  // The user may have switched wallet or network while the question was open.
  const unchanged = () => { if (l1.account !== account) throw new PaymentNotSentError('The wallet changed before the transfer started. Review it again.'); };
  unchanged();
  try { await createRgbUtxos(l1, { num, size: SLOT_SATS, feeRate: rate }); }
  catch (error) {
    recordRgbDiagnostic('slots_failed', describeRgbError(error));
    throw new PaymentNotSentError('Your wallet could not be prepared. Check your connection and try again.');
  }
  recordRgbDiagnostic('slots_ok', `num=${num}`);
  unchanged();
  try { return await send(); } catch (error) {
    if (hasCode(error, 'ERR_RGB_INSUFFICIENT_ALLOCATION_SLOTS') || hasCode(error, 'ERR_RGB_INSUFFICIENT_BITCOINS')) {
      throw new PaymentNotSentError('Your wallet is ready, but the preparation still has to confirm. Try again in a few minutes.');
    }
    throw error;
  }
}

/** The node-shaped view of the RGB_L1 adapter. */
export function rgbL1PayAdapter(l1: any, feeRate: () => number | undefined = () => undefined): RgbPayAdapter {
  return {
    isConnected: () => !!l1?.isConnected?.(),
    // The native adapter's total is spendable vanilla BTC; settled may include
    // inputs already committed to a pending transaction.
    getBtcBalance: async () => {
      const balance = await l1.getBtcBalance();
      return { confirmed: Number(balance.total ?? balance.confirmed) };
    },
    sendPayment: async () => { throw new Error('RGB on this phone has no Lightning.'); },
    getPaymentStatus: async () => ({ status: 'failed' }),
    sendBtcOnchain: (params) => l1.sendBtcOnchain(params),
    // rgb-lib decodes on the device; the answer is shaped like the node's.
    decodeRgbInvoice: ({ invoice }) => l1.account.decodeRgbInvoice(invoice),
    sendAsset: async ({ asset_id, recipientId, amount, feeRate: chosen }) => {
      const rate = chosen ?? feeRate();
      recordRgbDiagnostic('send_start', `amount=${amount} feeRate=${rate ?? 'default'}`);
      try {
        const res = await sendPreparingSlots<any>(l1,
          () => l1.sendAsset({ token: asset_id, recipient: recipientId, amount, ...(rate ? { feeRate: rate } : {}) }),
          rate ?? DEFAULT_RGB_FEE_RATES.normal);
        recordRgbDiagnostic('send_ok', `txid=${res?.txid ? 'present' : 'none'}`);
        return res;
      } catch (error: any) {
        recordRgbDiagnostic('send_failed', describeRgbError(error));
        // Only definite validation/preparation failures are safe to call unpaid.
        // Transport errors and timeouts must remain unknown: never auto-resend.
        if (error instanceof PaymentNotSentError) throw error;
        const code = String(error?.code ?? error?.cause?.code ?? '');
        const has = (tag: string) => hasCode(error, tag);
        if (code === 'RGB_INVOICE_INVALID') throw new PaymentNotSentError(error.message);
        if (has('ERR_RGB_INSUFFICIENT_ALLOCATION_SLOTS')) {
          throw new PaymentNotSentError('Your RGB wallet needs a free receive slot for asset change. Open RGB wallet tools → slots, create some and wait for confirmation.');
        }
        if (has('ERR_RGB_INSUFFICIENT_BITCOINS')) {
          throw new PaymentNotSentError('Not enough bitcoin for the RGB transfer and network fee. Add bitcoin to this RGB wallet on the selected network.');
        }
        if (has('ERR_RGB_INSUFFICIENT_ASSIGNMENTS')) {
          throw new PaymentNotSentError('Not enough spendable RGB assets. Some assets may be reserved by a pending transfer. Sync your wallet and check Activity.');
        }
        if (has('ERR_RGB_INVALID_TRANSPORT_ENDPOINT') || has('ERR_RGB_UNSUPPORTED_TRANSPORT_TYPE')) {
          throw new PaymentNotSentError('The invoice’s RGB delivery service could not be reached or is unsupported. Ask the recipient for a fresh invoice.');
        }
        if (has('ERR_RGB_INVALID_PUBKEY') || has('ERR_RGB_INVALID_RECIPIENT_DATA') || has('ERR_RGB_INVALID_RECIPIENT_ID') || has('ERR_RGB_INVALID_INVOICE')) {
          throw new PaymentNotSentError('This RGB invoice could not be validated. Ask the recipient for a fresh invoice.');
        }
        if (has('ERR_RGB_ASSET_NOT_FOUND')) {
          throw new PaymentNotSentError('This RGB asset was not found in your local wallet. Sync your RGB wallet and try again.');
        }
        if (has('ERR_RGB_RECIPIENT_ID_ALREADY_USED') || has('ERR_RGB_RECIPIENT_ID_DUPLICATED')) {
          throw new PaymentNotSentError('This RGB invoice has already been used. Ask the recipient for a fresh invoice.');
        }
        if (has('ERR_RGB_INVALID_FEE_RATE')) {
          throw new PaymentNotSentError('The fee rate is too low for the network right now. Choose a faster fee speed and try again.');
        }
        if (has('ERR_RGB_INVALID_AMOUNT_ZERO')) {
          throw new PaymentNotSentError('Enter an amount greater than 0.');
        }
        if (has('ERR_RGB_MIN_CONFIRMATIONS')) {
          throw new PaymentNotSentError('This invoice’s confirmation requirement is invalid. Ask the recipient for a fresh invoice.');
        }
        if (has('ERR_RGB_INCOMPLETE_SEND')) {
          throw new PaymentNotSentError('A previous RGB transfer is still finishing. Sync your wallet and check Activity before sending again.');
        }
        if (has('ERR_RGB_PROXY') || has('ERR_RGB_INDEXER')) {
          throw new PaymentUncertainError('The RGB delivery service could not confirm submission. Check your connection and verify this payment in Activity before trying again.');
        }
        // The ERR_RGB_* code belongs to the diagnostics report, not to the user.
        throw new PaymentUncertainError(`The RGB wallet could not confirm submission. Check your connection and verify this payment in Activity. Don’t pay this twice until its status is known.`);
      }
    },
    listAssets: () => l1.listAssets(),
    getAssetBalance: (assetId) => l1.getAssetBalance(assetId),
    getAsset: (assetId) => l1.getAsset(assetId),
    getRgbTransferStatus: (txId) => rgbL1TransferStatus(l1, txId),
    getTransaction: (txId) => l1.getTransaction(txId),
  };
}

/** Registers RGB on this phone with Send: on-chain bitcoin and RGB invoices, at the network's rate for the chosen speed. */
export function connectRgbL1PayAccounts(l1: any, network: Network): () => void {
  const rates = networkFeeRates(l1);
  rates(); // start reading them now, ahead of the first send
  const rate = () => (rates() ?? DEFAULT_RGB_FEE_RATES)[speed];
  const context = { rates };
  connected = context;
  const off = connectRgbPayAccounts(rgbL1PayAdapter(l1, rate), network, { walletName: 'RGB wallet', lightning: false, feeRate: rate, onchainVbytes: RGB_L1_ONCHAIN_VBYTES });
  return () => {
    off();
    if (connected === context) connected = null;
  };
}

/** RGB send only posts the consignment. Refresh receives the ACK and broadcasts
 * the signed transaction; Bitcoin history alone cannot advance this handshake.
 * Read transfers again after refresh, including after restarting the app.
 */
export async function rgbL1TransferStatus(l1: any, txid: string): Promise<PaymentResult & { awaitingRecipient?: boolean }> {
  await l1.account.refreshTransfers();
  const assets = await l1.listAssets();
  for (const asset of assets.filter((a: { id: string }) => a.id !== 'BTC')) {
    const transfers = await l1.account.listTransfers(asset.id);
    const transfer = transfers.find((t: any) => t.txid === txid);
    if (!transfer) continue;
    const status = String(transfer.status).replace(/[_-]/g, '').toLowerCase();
    if (status === 'settled') return { status: 'completed', reference: txid, detail: 'The recipient accepted your RGB transfer and it is confirmed on-chain.' };
    if (status === 'failed') return { status: 'failed', reference: txid, detail: 'The transfer didn’t go through. Nothing left your wallet.' };
    if (status === 'waitingcounterparty') return { status: 'pending', awaitingRecipient: true, reference: txid, detail: 'Waiting for the recipient to accept the RGB transfer. Ask them to open and sync their wallet. Keep this wallet open to complete the transfer. Don’t pay this twice.' };
    if (status === 'waitingsafeheight') return { status: 'pending', awaitingRecipient: false, reference: txid, detail: 'Waiting for the Bitcoin safety height before broadcasting the RGB transfer. Keep this wallet open. Don’t pay this twice.' };
    if (status === 'waitingbroadcast') return { status: 'pending', awaitingRecipient: false, reference: txid, detail: 'RGB transfer accepted; waiting for the Bitcoin transaction to be broadcast. Keep this wallet open. Don’t pay this twice.' };
    if (status === 'waitingconfirmations') return { status: 'pending', awaitingRecipient: false, reference: txid, detail: 'The recipient accepted the RGB transfer. Waiting for Bitcoin confirmations. Don’t pay this twice.' };
  }
  return { status: 'pending', reference: txid, detail: 'RGB transfer status is not available yet. Check again later. Don’t pay this twice.' };
}
