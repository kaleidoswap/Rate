/** Whether bitcoin on this chain is worth anything. An unnamed chain is taken as real. */
export function hasMarketValue(network?: string | null): boolean {
  const name = String(network ?? '').toLowerCase();
  return !name || name === 'mainnet' || name === 'bitcoin';
}
