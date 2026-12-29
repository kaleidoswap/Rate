jest.mock('./client', () => ({ getStatus: jest.fn(), submitOrder: jest.fn() }));
import { getStatus, submitOrder } from './client';
import { canCheckFlashnetSwap, checkFlashnetSwap } from './flashnetSwapStatus';

beforeEach(() => jest.clearAllMocks());

test('a record can be asked about with an order id, or with the quote and its deposit', () => {
  expect(canCheckFlashnetSwap(undefined)).toBe(false);
  expect(canCheckFlashnetSwap({ quoteId: 'q' })).toBe(false);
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

test('without a reference nothing is asked and the swap stays unconfirmed', async () => {
  await expect(checkFlashnetSwap({ quoteId: 'q' })).resolves.toEqual({ status: 'pending', order: { quoteId: 'q' } });
  expect(submitOrder).not.toHaveBeenCalled();
  expect(getStatus).not.toHaveBeenCalled();
});
