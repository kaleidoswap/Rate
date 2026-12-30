import { BTC_ASSET_PUBKEY, USDB_TOKEN_ADDRESS } from '../../utils/flashnet';
import * as orchestra from './client';
import { createOrchestraSparkClientManager, ORCHESTRA_SPARK_POOL_ID } from './sparkSwap';
import { flashnetSwapNeedsVerification } from '../../utils/swap-errors';

jest.mock('./client', () => ({
  isOrchestraConfigured: jest.fn(() => true),
  getRoutes: jest.fn(),
  getEstimate: jest.fn(),
  createQuote: jest.fn(),
  submitOrder: jest.fn(),
}));

describe('orchestra sparkSwap client manager', () => {
  const mockSparkAdapter = {
    isConnected: jest.fn(() => true),
    getReceiveAddress: jest.fn(async () => ({ address: 'sp1user_address' })),
    sendPayment: jest.fn(async () => ({ txid: 'spark_tx_1' })),
    sendAsset: jest.fn(async () => ({ txid: 'spark_token_tx_2' })),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (orchestra.isOrchestraConfigured as jest.Mock).mockReturnValue(true);
    mockSparkAdapter.isConnected.mockReturnValue(true);
  });

  it('exposes the Orchestra BTC <-> USDB pool when routes include Spark', async () => {
    (orchestra.getRoutes as jest.Mock).mockResolvedValue([
      { sourceChain: 'spark', sourceAsset: 'BTC', destinationChain: 'spark', destinationAsset: 'USDB' },
    ]);
    const mgr = createOrchestraSparkClientManager({ getSparkAdapter: () => mockSparkAdapter });
    expect(mgr.isInitialized()).toBe(true);
    expect(mgr.getPoolId()).toBe(ORCHESTRA_SPARK_POOL_ID);
    const { pools } = await mgr.getClient().listPools();
    expect(pools).toHaveLength(1);
    expect(pools[0].lpPublicKey).toBe(ORCHESTRA_SPARK_POOL_ID);
  });

  it('quotes via Orchestra /estimate and executes BTC -> USDB via Spark transfer + submitOrder', async () => {
    (orchestra.getEstimate as jest.Mock).mockResolvedValue({
      estimatedOut: '99500000',
      totalFeeAmount: '500',
      feeAmount: '500',
      feeBps: 50,
      feeAsset: 'BTC',
      route: ['BTC', 'USDB'],
    });
    (orchestra.createQuote as jest.Mock).mockResolvedValue({
      quoteId: 'q-123',
      depositAddress: 'sp1orchestra_deposit',
      amountIn: '100000',
      estimatedOut: '99500000',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    (orchestra.submitOrder as jest.Mock).mockResolvedValue({ id: 'ord-999' });

    const mgr = createOrchestraSparkClientManager({ getSparkAdapter: () => mockSparkAdapter });
    const sim = await mgr.getClient().simulateSwap({
      poolId: ORCHESTRA_SPARK_POOL_ID,
      assetInAddress: BTC_ASSET_PUBKEY,
      assetOutAddress: USDB_TOKEN_ADDRESS.mainnet,
      amountIn: '100000',
    });
    expect(sim).toEqual({ amountOut: '99500000', feePaidAssetIn: '500' });

    const exec = await mgr.getClient().executeSwap({
      poolId: ORCHESTRA_SPARK_POOL_ID,
      assetInAddress: BTC_ASSET_PUBKEY,
      assetOutAddress: USDB_TOKEN_ADDRESS.mainnet,
      amountIn: '100000',
    });
    expect(mockSparkAdapter.sendPayment).toHaveBeenCalledWith({
      invoice: 'sp1orchestra_deposit',
      amount: 100000,
    });
    expect(orchestra.submitOrder).toHaveBeenCalledWith({ quoteId: 'q-123', sparkTxHash: 'spark_tx_1' });
    expect(exec.outboundTransferId).toBe('ord-999');
  });

  it('converts fee to source asset units when Orchestra quotes feeAsset in USDB', async () => {
    (orchestra.getEstimate as jest.Mock).mockResolvedValue({
      estimatedOut: '2880000',
      totalFeeAmount: '10000',
      feeAmount: '10000',
      feeBps: 30,
      feeAsset: 'USDB',
      route: ['BTC', 'USDB'],
    });
    const mgr = createOrchestraSparkClientManager({ getSparkAdapter: () => mockSparkAdapter });
    const sim = await mgr.getClient().simulateSwap({
      poolId: ORCHESTRA_SPARK_POOL_ID,
      assetInAddress: BTC_ASSET_PUBKEY,
      assetOutAddress: USDB_TOKEN_ADDRESS.mainnet,
      amountIn: '6000',
    });
    expect(sim).toEqual({ amountOut: '2880000', feePaidAssetIn: '18' });
  });

  describe('what a failed swap leaves behind', () => {
    const swap = () => createOrchestraSparkClientManager({ getSparkAdapter: () => mockSparkAdapter }).getClient().executeSwap({
      poolId: ORCHESTRA_SPARK_POOL_ID, assetInAddress: BTC_ASSET_PUBKEY, assetOutAddress: USDB_TOKEN_ADDRESS.mainnet, amountIn: '100000',
    });
    const quote = { quoteId: 'q-1', depositAddress: 'sp1deposit', amountIn: '100000', estimatedOut: '99', expiresAt: '' };

    it('a failure before the deposit is a swap that never started', async () => {
      (orchestra.createQuote as jest.Mock).mockRejectedValue(new Error('quote unavailable'));
      await expect(swap()).rejects.toMatchObject({ message: 'quote unavailable', depositSent: false });
      expect(mockSparkAdapter.sendPayment).not.toHaveBeenCalled();
      expect(flashnetSwapNeedsVerification(await swap().catch(e => e))).toBe(false);
    });

    it('a failed deposit keeps the quote, so the provider can be asked whether anything arrived', async () => {
      (orchestra.createQuote as jest.Mock).mockResolvedValue(quote);
      mockSparkAdapter.sendPayment.mockRejectedValueOnce(new Error('request timed out'));
      const error = await swap().catch(e => e);
      expect(error).toMatchObject({ message: 'request timed out', providerOrder: { quoteId: 'q-1' } });
      expect(error.depositSent).toBeUndefined();
      expect(orchestra.submitOrder).not.toHaveBeenCalled();
      expect(flashnetSwapNeedsVerification(error)).toBe(true);
    });

    it('a deposit whose order was not registered keeps the quote and the deposit id', async () => {
      (orchestra.createQuote as jest.Mock).mockResolvedValue(quote);
      (orchestra.submitOrder as jest.Mock).mockRejectedValue(new Error('network down'));
      const error = await swap().catch(e => e);
      expect(error).toMatchObject({ depositSent: true, providerOrder: { quoteId: 'q-1', depositTxid: 'spark_tx_1' } });
      expect(flashnetSwapNeedsVerification(error)).toBe(true);
    });

    it('a registered swap returns its references for the history record', async () => {
      (orchestra.createQuote as jest.Mock).mockResolvedValue(quote);
      (orchestra.submitOrder as jest.Mock).mockResolvedValue({ orderId: 'ord-1', status: 'processing', readToken: 'rt' });
      await expect(swap()).resolves.toMatchObject({ accepted: true, providerOrder: { quoteId: 'q-1', depositTxid: 'spark_tx_1', orderId: 'ord-1', readToken: 'rt' } });
    });

    it('retries submitOrder when Orchestra has not seen the Spark deposit yet', async () => {
      (orchestra.createQuote as jest.Mock).mockResolvedValue(quote);
      (orchestra.submitOrder as jest.Mock)
        .mockRejectedValueOnce(new Error('Orchestra POST /v1/orchestration/submit failed (400): deposit not found'))
        .mockResolvedValueOnce({ orderId: 'ord-2', status: 'processing', readToken: 'rt2' });
      const fastSwap = () => createOrchestraSparkClientManager({
        getSparkAdapter: () => mockSparkAdapter,
        submitRetryDelaysMs: [0, 0],
      }).getClient().executeSwap({
        poolId: ORCHESTRA_SPARK_POOL_ID, assetInAddress: BTC_ASSET_PUBKEY, assetOutAddress: USDB_TOKEN_ADDRESS.mainnet, amountIn: '100000',
      });
      await expect(fastSwap()).resolves.toMatchObject({ accepted: true, outboundTransferId: 'ord-2' });
      expect(orchestra.submitOrder).toHaveBeenCalledTimes(2);
    });
  });
});
