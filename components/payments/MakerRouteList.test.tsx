import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { MakerRouteList } from './MakerRouteList';
import type { MakerCatalog } from '../../services/makerRoutes';
const catalog: MakerCatalog = { url: 'https://maker.test', network: 'mutinynet', checkedAt: 1, halted: false, routes: [
  { id: 'ark', kind: 'submarine', from: 'Bitcoin · Arkade', to: 'Bitcoin · Lightning', rawFrom: 'ARK', rawTo: 'BTC', pairId: 'ark', pairHash: 'h-ark', rate: 1, min: 10000, max: 100000, feePercent: 0.5, minerFee: 0, action: 'send-arkade' },
  { id: 'rgb', kind: 'reverse', from: 'Bitcoin · Lightning', to: 'USDT · RGB', rawFrom: 'BTC', rawTo: 'USDT', pairId: 'rgb', pairHash: 'h-rgb', rate: 1, min: 10000, max: 100000, feePercent: 1, minerFee: 0, reason: 'Native signing unavailable' },
] };
test('only executable routes have actions; other routes expand with a reason', () => {
  const choose = jest.fn(); const v = render(<MakerRouteList catalog={catalog} connected onChoose={choose} />);
  expect(v.queryByText('Native signing unavailable')).toBeNull();
  fireEvent.press(v.getByText('Show other routes (1)'));
  expect(v.getByText('Native signing unavailable')).toBeTruthy();
  fireEvent.press(v.getByText('Pay a Lightning invoice'));
  expect(choose).toHaveBeenCalledWith(catalog.routes[0]);
});
test('a disconnected wallet cannot enter execution', () => {
  const choose = jest.fn(); const v = render(<MakerRouteList catalog={catalog} connected={false} onChoose={choose} />);
  fireEvent.press(v.getByText('Connect Arkade on mutinynet'));
  expect(choose).not.toHaveBeenCalled();
});
