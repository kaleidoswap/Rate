jest.mock('./client', () => ({ getStatus: jest.fn(), submitOrder: jest.fn() }));
import { getStatus, submitOrder } from './client';
import { canCheckFlashnetSwap, checkFlashnetSwap } from './flashnetSwapStatus';

beforeEach(() => jest.clearAllMocks());

test('a record can be asked about with an order id, or with the quote and its deposit', () => {
  expect(canCheckFlashnetSwap(undefined)).toBe(false);
  expect(canCheckFlashnetSwap({})).toBe(false);
  expect(canCheckFlashnetSwap({ quoteId: 'q' })).toBe(true);
  expect(canCheckFlashnetSwap({ quoteId: 'q', depositTxid: 't' })).toBe(true);
  expect(canCheckFlashnetSwap({ orderId: 'o' })).toBe(true);
});

test('a lost registration is repeated with the same quote and deposit, then the order is read', async () => {
  (submitOrder as jest.Mock).mockResolvedValue({ orderId: 'o1', status: 'processing', readToken: 'r1' });
  (getStatus as jest.Mock).mockResolvedValue({ id: 'o1', quoteId: 'q', status: 'completed', amountOut: '1200' });
  await expect(checkFlashnetSwap({ quoteId: 'q', depositTxid: 't' })).resolves.toEqual({
    status: 'completed', amountOut: '1200', order: { quoteId: 'q', depositTxid: 't', orderId: 'o1', readToken: 'r1' },
  });
  expect(submitOrder).toHaveBeenCalledWith({ quoteId: 'q', sparkTxHash: 't' });
  expect(getStatus).toHaveBeenCalledWith({ id: 'o1', readToken: 'r1' });
});

test('a known order is only read, never registered again', async () => {
  (getStatus as jest.Mock).mockResolvedValue({ id: 'o1', quoteId: 'q', status: 'swapping' });
  await expect(checkFlashnetSwap({ orderId: 'o1', readToken: 'r1' })).resolves.toMatchObject({ status: 'pending' });
  expect(submitOrder).not.toHaveBeenCalled();
});

test.each([
  ['refunded', 'failed', /returned the funds/],
  ['failed', 'failed', /could not complete/],
  ['refunding', 'pending', /is returning the funds/],
])('an order that is %s reads as %s', async (provider, status, message) => {
  (getStatus as jest.Mock).mockResolvedValue({ id: 'o1', quoteId: 'q', status: provider });
  const result = await checkFlashnetSwap({ orderId: 'o1' });
  expect(result.status).toBe(status);
  expect(result.message).toMatch(message);
});

test('with only the quote, the provider is asked whether a deposit arrived for it', async () => {
  (getStatus as jest.Mock).mockResolvedValueOnce({ quote: { quoteId: 'q' }, order: null });
  const none = await checkFlashnetSwap({ quoteId: 'q' });
  expect(none).toMatchObject({ status: 'pending', order: { quoteId: 'q' } });
  expect(none.message).toMatch(/has not received a deposit/);
  expect(getStatus).toHaveBeenCalledWith({ quoteId: 'q' });
  expect(submitOrder).not.toHaveBeenCalled();

  (getStatus as jest.Mock).mockResolvedValueOnce({ id: 'o9', quoteId: 'q', status: 'completed', readToken: 'r9' });
  await expect(checkFlashnetSwap({ quoteId: 'q' })).resolves.toMatchObject({ status: 'completed', order: { quoteId: 'q', orderId: 'o9', readToken: 'r9' } });
});
