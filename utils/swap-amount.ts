/** An on-chain swap amount in its smallest unit, for display. USDT on RGB has 6 decimals. */
export function formatSwapAmount(asset: 'BTC' | 'USDT-RGB', amount: number): string {
  if (asset === 'BTC') return `${amount.toLocaleString('en-US')} sats`
  return `${(amount / 1_000_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDT`
}
