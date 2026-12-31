import { useCallback } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '../store';
import { formatFiat } from '../utils/portfolio';
import { useFiatRates } from './useFiatRates';

const NONE: readonly string[] = [];

/** Formats a dollar value in the user's local currency; in dollars until a rate is known. */
export function useUsdValueFormat(): (usd: number) => string {
  const currency = useSelector((s: RootState) => s.settings?.currency) ?? 'USD';
  const rates = useFiatRates(currency === 'USD' ? NONE : ['USD', currency]);
  // Bitcoin's price in each currency gives the exchange rate between them.
  const rate = rates[currency.toLowerCase()] / rates.usd;
  return useCallback(
    (usd: number) => (currency !== 'USD' && rate > 0 && Number.isFinite(rate) ? formatFiat(usd * rate, currency) : formatFiat(usd, 'USD')),
    [currency, rate],
  );
}
