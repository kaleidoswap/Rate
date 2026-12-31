import React from 'react';
import { render } from '@testing-library/react-native';
import type { MakerSwapRow } from '../../utils/maker-swap-progress';
import { SwapStatus } from './SwapStatus';

jest.mock('../AssetCoin', () => ({ AssetCoin: () => null }));

const swap = {
  id: 's', label: 'Completed', tone: 'done', completed: true, summary: '100 sats → 1 USDT',
  pay: { ticker: 'BTC', network: 'On-chain', text: '100 sats' }, receive: { ticker: 'USDT', network: 'RGB', text: '1 USDT' },
} as unknown as MakerSwapRow;
const show = (over: Partial<MakerSwapRow>) => render(<SwapStatus swap={{ ...swap, ...over }} onDone={jest.fn()} onLeave={jest.fn()} />);

test('a completed swap says what was paid and received', () => {
  const view = show({});
  expect(view.getByText('You paid')).toBeTruthy();
  expect(view.getByText('You received')).toBeTruthy();
  expect(view.queryByText('Not received')).toBeNull();
});

test('a refunded swap says nothing was received', () => {
  const view = show({ label: 'Refunded', completed: false });
  expect(view.getByText('You paid, now returned')).toBeTruthy();
  expect(view.getByText('Not received')).toBeTruthy();
  expect(view.queryByText('You received')).toBeNull();
});

test('a swap that needs attention claims neither', () => {
  const view = show({ label: 'Not completed', tone: 'attention', completed: false });
  expect(view.getByText('You pay')).toBeTruthy();
  expect(view.queryByText('You received')).toBeNull();
  expect(view.queryByText('You paid, now returned')).toBeNull();
});
