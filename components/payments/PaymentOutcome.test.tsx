import React from 'react';
import { render } from '@testing-library/react-native';
import { PaymentOutcome } from './PaymentOutcome';
import type { PaymentAttempt } from '../../services/kaleidoPay/attempts';
const attempt: PaymentAttempt = { id: 'example', sourceId: 'arkade', provider: 'Arkade', status: 'unknown', recipient: '500 sats', total: '500 sats', recipientName: 'Alice', feeDisplay: '0 sats', createdAt: 1791900000000 };
it('keeps unknown results explicit and shows key info without a toggle', () => {
  const ui = render(<PaymentOutcome attempt={attempt} />);
  expect(ui.getByText('Still checking')).toBeTruthy();
  expect(ui.queryByLabelText('Checking payment')).toBeNull();
  // Key rows are always visible, no toggle needed.
  expect(ui.getByText('To')).toBeTruthy();
  expect(ui.getAllByText('Alice').length).toBeGreaterThan(0);
  expect(ui.getByText('Fee')).toBeTruthy();
});
it('does not present a broadcast as a confirmed on-chain payment', () => {
  const ui = render(<PaymentOutcome attempt={{ ...attempt, sourceId: 'rgb-btc', status: 'completed' }} />);
  expect(ui.getByText('Sent to the network')).toBeTruthy();
  ui.rerender(<PaymentOutcome attempt={{ ...attempt, sourceId: 'rgb-btc', status: 'completed', onchainConfirmed: true }} />);
  expect(ui.getByText('Confirmed on-chain')).toBeTruthy();
});
it('distinguishes a verified refund from an unpaid failure', () => {
  const ui = render(<PaymentOutcome attempt={{ ...attempt, status: 'failed', resolution: 'refunded' }} />);
  expect(ui.getByText('Swap refunded')).toBeTruthy();
  expect(ui.getByText('Funds were returned to your wallet. The recipient was not paid.')).toBeTruthy();
  expect(ui.queryByText('Payment failed')).toBeNull();
});
it('says what the last check found and when the next one runs', () => {
  const now = Date.now();
  const ui = render(<PaymentOutcome attempt={{ ...attempt, lastCheckedAt: now }} nextCheckAt={now + 9_500} />);
  expect(ui.getByText('Checked just now')).toBeTruthy();
  expect(ui.getByText(/^No confirmation found yet\. Next check in (9|10)s\.$/)).toBeTruthy();
  ui.rerender(<PaymentOutcome attempt={{ ...attempt, sourceId: 'rgb-asset', lastCheckedAt: now }} statusTimedOut />);
  expect(ui.getByText('Not confirmed yet')).toBeTruthy();
  expect(ui.getByText(/Automatic checks have stopped/)).toBeTruthy();
});

it('calls a quoted RGB fee an estimate, as the review does', () => {
  const ui = render(<PaymentOutcome attempt={{ ...attempt, sourceId: 'rgb-asset', feeDisplay: '~300 sats' }} />);
  expect(ui.getByText('Estimated network fee')).toBeTruthy();
  expect(ui.getByText('~300 sats')).toBeTruthy();
  expect(ui.queryByText('Fee')).toBeNull();
});
