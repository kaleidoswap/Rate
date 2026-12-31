import { renderHook } from '@testing-library/react-native';
import { useUsdValueFormat } from './useUsdValueFormat';

let mockCurrency: string | undefined;
let mockRates: Record<string, number>;
const mockUseFiatRates = jest.fn((_: readonly string[]) => mockRates);
jest.mock('react-redux', () => ({ useSelector: (f: any) => f({ settings: { currency: mockCurrency } }) }));
jest.mock('./useFiatRates', () => ({ useFiatRates: (c: readonly string[]) => mockUseFiatRates(c) }));

const format = (usd: number) => renderHook(() => useUsdValueFormat()).result.current(usd);

beforeEach(() => { mockCurrency = 'EUR'; mockRates = { usd: 100_000, eur: 90_000, jpy: 15_000_000, chf: 80_000 }; mockUseFiatRates.mockClear(); });

test('converts dollars into the chosen currency', () => {
  expect(format(20)).toBe('€18.00');
  mockCurrency = 'JPY';
  expect(format(20)).toBe('¥3,000');
  mockCurrency = 'CHF';
  expect(format(20)).toBe('CHF 16.00');
});

test('dollars need no rate', () => {
  mockCurrency = 'USD';
  mockRates = {};
  expect(format(20)).toBe('$20.00');
  expect(mockUseFiatRates).toHaveBeenCalledWith([]);
});

test.each([{}, { usd: 100_000 }, { eur: 90_000 }, { usd: 0, eur: 90_000 }])('stays in dollars without both rates: %p', (rates) => {
  mockRates = rates as Record<string, number>;
  expect(format(20)).toBe('$20.00');
});
