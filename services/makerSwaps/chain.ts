/** Reads of the wallet's own Esplora. The maker's word is never enough to move funds. */
import { RawTx } from '@scure/btc-signer'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

export interface EsploraTx {
  txid: string
  status?: { confirmed?: boolean; block_height?: number }
  vout?: { scriptpubkey_address?: string; value?: number }[]
}

const TIMEOUT_MS = 12_000
/** The most this wallet pays, in sat/vB. */
const MAX_FEE_RATE = 300

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function get(url: string): Promise<Response | null> {
  const res = await request(url)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`The Bitcoin indexer answered ${res.status}.`)
  return res
}

/** Bitcoin's node read the transaction and said no, so what it holds is no longer private. */
export class RefusedTransaction extends Error {}

export class Esplora {
  constructor(readonly url: string) {}

  async tip(): Promise<number> {
    const height = Number((await (await get(`${this.url}/blocks/tip/height`))?.text())?.trim() || NaN)
    if (!Number.isSafeInteger(height) || height <= 0) throw new Error('The Bitcoin indexer returned no block height.')
    return height
  }

  async tx(txid: string): Promise<EsploraTx | null> {
    return (await (await get(`${this.url}/tx/${txid}`))?.json()) ?? null
  }

  async txHex(txid: string): Promise<string> {
    const hex = (await (await get(`${this.url}/tx/${txid}/hex`))?.text())?.trim()
    if (!hex) throw new Error('The swap lock is not on the Bitcoin indexer yet.')
    return hex
  }

  async addressTxs(address: string): Promise<EsploraTx[]> {
    const res = await get(`${this.url}/address/${address}/txs`)
    if (!res) throw new Error('The Bitcoin indexer does not know this address.') // an unused one is an empty list
    return res.json()
  }

  /** The transaction spending an output, or null while it is unspent. */
  async spender(txid: string, vout: number): Promise<{ txid: string; confirmed: boolean } | null> {
    const spend = (await (await get(`${this.url}/tx/${txid}/outspend/${vout}`))?.json()) as
      { spent?: unknown; txid?: string; status?: { confirmed?: boolean } } | undefined
    if (spend?.spent === false) return null
    if (spend?.spent !== true || !spend.txid) throw new Error('Could not check whether the swap lock is still unspent.')
    return { txid: spend.txid, confirmed: spend.status?.confirmed === true }
  }

  /** Whole sat/vB for the next half hour or so. */
  async feeRate(): Promise<number> {
    return Math.min((await this.estimate('3').catch(() => null)) ?? 2, MAX_FEE_RATE)
  }

  /** The least a claim must pay to confirm with `blocksLeft` to go. Fails rather than guess: a claim that can't confirm gives the secret away. */
  async claimFloor(blocksLeft: number): Promise<number> {
    const rate = await this.estimate(blocksLeft > 20 ? '10' : '3')
    if (!rate) throw new Error('The Bitcoin indexer returned no fee estimate.')
    if (rate > MAX_FEE_RATE) throw new Error('Network fees are too high to collect this swap right now.')
    return rate
  }

  private async estimate(blocks: '3' | '10'): Promise<number | null> {
    const rate = Number((await (await get(`${this.url}/fee-estimates`))?.json())?.[blocks])
    return Number.isFinite(rate) && rate > 0 ? Math.max(Math.ceil(rate), 2) : null
  }

  /** Sends a transaction; fine to repeat for one the network already has. */
  async broadcast(hex: string, txid: string): Promise<void> {
    const res = await request(`${this.url}/tx`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: hex })
    if (res.ok) return
    const reason = (await res.text().catch(() => '')).slice(0, 200)
    if (await this.tx(txid).catch(() => null)) return
    // Only a node's own answer counts: a busy indexer or a proxy may never have passed it on.
    if (res.status === 400 && /sendrawtransaction|"code"\s*:\s*-\d+/.test(reason)) {
      throw new RefusedTransaction(`The Bitcoin network refused the transaction: ${reason}`)
    }
    throw new Error(`The Bitcoin indexer did not take the transaction (${res.status}).`)
  }
}

/** What a raw transaction pays out, in sats. */
export function paidOut(hex: string): number {
  return Number(RawTx.decode(hexToBytes(hex)).outputs.reduce((sum, { amount }) => sum + amount, 0n))
}

/** The outpoints a raw transaction spends, as `txid:vout`. */
export function spentOutpoints(hex: string): string[] {
  return RawTx.decode(hexToBytes(hex)).inputs.map(({ txid, index }) => `${bytesToHex(txid)}:${index}`)
}
