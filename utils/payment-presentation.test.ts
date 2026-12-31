import { STATUS_POLL_LIMIT_MS, paymentPollingRemaining, paymentPresentation, paymentRecordRemovable } from './payment-presentation';
test('reopening an old attempt cannot restart automatic confirmation', () => {
  expect(paymentPollingRemaining(1000, 1000 + 26 * 60_000, 10 * 60_000)).toBe(0);
  expect(paymentPollingRemaining(1000, 1000 + 4 * 60_000, 10 * 60_000)).toBe(6 * 60_000);
});
test('unknown is not presented as confirmed or actively confirming', () => {
  expect(paymentPresentation({ status: 'unknown', sourceId: 'arkade' } as any).title).toBe('Still checking');
});

test('RGB receipt explains the recipient handshake and preserves the current phase', () => {
  const pending = { status: 'pending', sourceId: 'rgb-asset', reference: 'rgb-tx' } as any;
  expect(paymentPresentation(pending)).toMatchObject({ title: 'RGB transfer in progress', detail: expect.stringContaining('recipient') });
  expect(paymentPresentation({ ...pending, detail: 'Waiting for Bitcoin confirmations.' }).detail).toBe('Waiting for Bitcoin confirmations.');
});

test('only a payment that never left reads as not sent', () => {
  const failed = { status: 'failed', sourceId: 'arkade' } as any;
  expect(paymentPresentation({ ...failed, notSent: true }).title).toBe('Not sent');
  expect(paymentPresentation({ ...failed, detail: 'No route. Nothing was sent.' }).title).toBe('Not sent');
  expect(paymentPresentation({ ...failed, sourceId: 'rgb-asset' })).toEqual({ title: 'Not sent', detail: 'Nothing left your wallet. You can try again.' });
  expect(paymentPresentation(failed).title).toBe('Payment failed');
  expect(paymentPresentation({ ...failed, notSent: true, resolution: 'refunded' }).title).toBe('Swap refunded');
  expect(paymentPresentation({ status: 'unknown', sourceId: 'rgb-asset' } as any).title).toBe('Still checking');
});

test('an RGB transfer waits for its recipient until they accept it', () => {
  const pending = { status: 'pending', sourceId: 'rgb-asset', reference: 'rgb-tx' } as any;
  expect(paymentPresentation({ ...pending, awaitingRecipient: true }).title).toBe('Waiting for recipient');
  expect(paymentPresentation({ ...pending, awaitingRecipient: false }).title).toBe('RGB transfer in progress');
});

test('a payment record can be cleared only once automatic checks have stopped', () => {
  expect(paymentRecordRemovable(1000, 1000 + STATUS_POLL_LIMIT_MS - 1)).toBe(false);
  expect(paymentRecordRemovable(1000, 1000 + STATUS_POLL_LIMIT_MS)).toBe(true);
});
