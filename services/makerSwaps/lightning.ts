/** The Lightning side of a swap, on this app's Spark wallet. */
import { protocolManager } from '../protocols'
import { swapErrorText } from './sdk'
import { getSwap, updateSwap } from './store'
import { swapPhase } from './settle'

interface SparkAdapter {
  isConnected(): boolean
  createInvoice?(params: { layer: string; amount: number; description: string }): Promise<string | { invoice?: string; paymentRequest?: string }>
  payInvoice?(params: { invoice: string }): Promise<unknown>
}

const spark = () => protocolManager.getAdapterIfAvailable('SPARK') as unknown as SparkAdapter | null

/** An invoice for the maker to pay. */
export async function receiveInvoice(sats: number, description: string): Promise<string> {
  const wallet = spark()
  if (!wallet?.isConnected() || !wallet.createInvoice) throw new Error('Connect Spark to receive the Lightning side of this swap.')
  // Without the BTC_LN layer Spark returns a Spark invoice, which the maker can't pay.
  const result = await wallet.createInvoice({ layer: 'BTC_LN', amount: sats, description })
  const invoice = (typeof result === 'string' ? result : result?.invoice ?? result?.paymentRequest ?? '').trim()
  if (!/^ln(bc|tb)/i.test(invoice)) throw new Error('Spark did not return a Lightning invoice for this swap.')
  return invoice
}

/**
 * Pays a reverse swap's invoice from Spark. The payment stays pending until this
 * wallet claims the on-chain side, so callers must not wait for it to go on.
 */
export async function payReverse(walletId: number, id: string): Promise<void> {
  const swap = await getSwap(walletId, id)
  if (swap.kind !== 'reverse' || swapPhase(swap) !== 'unpaid') throw new Error('This swap was already paid.')
  const wallet = spark()
  if (!wallet?.isConnected() || !wallet.payInvoice) throw new Error('Spark is not connected. Pay the invoice from any Lightning wallet.')
  await updateSwap(walletId, id, { paidAt: Date.now() })
  try {
    await wallet.payInvoice({ invoice: swap.invoice })
  } catch (error) {
    // Any other failure may still be in flight, so the swap stays marked as paid.
    if (/insufficient|not enough/i.test(swapErrorText(error))) await updateSwap(walletId, id, { paidAt: undefined })
    throw error
  }
}
