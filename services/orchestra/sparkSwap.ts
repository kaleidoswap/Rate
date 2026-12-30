/**
 * Flashnet Orchestra Spark Swap adapter (BTC <-> USDB on Spark).
 *
 * Replaces the retired Flashnet AMM pools (removed in wallet-engine@beta.116 /
 * rate-extension 1.0.2) while preserving the pool/quote/execute interface that
 * SwapScreen and swapQuotes expect.
 */
import {
  BTC_ASSET_PUBKEY,
  DEFAULT_SLIPPAGE_BPS,
  USDB_TOKEN_ADDRESS,
  isUsdbTokenAddress,
} from '../../utils/flashnet';
import * as orchestra from './client';

export const ORCHESTRA_SPARK_POOL_ID = 'orchestra-spark-btc-usdb';

export type SparkSwapSymbol = 'BTC' | 'USDB';

export function sparkSymbolForAddress(address: string): SparkSwapSymbol {
  if (address === BTC_ASSET_PUBKEY) return 'BTC';
  if (isUsdbTokenAddress(address)) return 'USDB';
  throw new Error(`Unsupported Spark swap asset: ${address}`);
}

export function isOrchestraSparkSwapRoute(route: orchestra.OrchestraRoute): boolean {
  return (
    route.sourceChain === 'spark' &&
    route.destinationChain === 'spark' &&
    ((route.sourceAsset === 'BTC' && route.destinationAsset === 'USDB') ||
      (route.sourceAsset === 'USDB' && route.destinationAsset === 'BTC'))
  );
}

export interface OrchestraSparkSwapDeps {
  getSparkAdapter: () => any;
  /** Backoff delays (ms) when Orchestra hasn't indexed the Spark deposit yet. */
  submitRetryDelaysMs?: number[];
}

const DEFAULT_SUBMIT_RETRY_DELAYS_MS = [1200, 1500, 2000, 2500, 3000];

function isRetryableSubmitError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (/\((401|403)\)/.test(msg) || /ORCHESTRA_AUTH_FAILED/i.test(msg)) return false;
  return /\((400|404|409|425|429|5\d\d)\)|deposit|not found|not funded|unfunded|pending|timed out/i.test(msg);
}

export function createOrchestraSparkClientManager(deps: OrchestraSparkSwapDeps) {
  const isSparkReady = () => {
    const adapter = deps.getSparkAdapter();
    return Boolean(adapter?.isConnected?.()) && orchestra.isOrchestraConfigured();
  };

  const client = {
    encodeTokenAddress(address: string): string {
      return address;
    },

    async listPools(_opts?: unknown) {
      if (!isSparkReady()) return { pools: [] };
      const routes = await orchestra.getRoutes();
      const hasSparkRoute = routes.some(isOrchestraSparkSwapRoute);
      if (!hasSparkRoute) return { pools: [] };
      return {
        pools: [
          {
            lpPublicKey: ORCHESTRA_SPARK_POOL_ID,
            assetAAddress: BTC_ASSET_PUBKEY,
            assetBAddress: USDB_TOKEN_ADDRESS.mainnet,
            assetAReserve: '1',
            assetBReserve: '1',
          },
        ],
      };
    },

    async simulateSwap(params: {
      poolId: string;
      assetInAddress: string;
      assetOutAddress: string;
      amountIn: string;
      maxSlippageBps?: number;
    }) {
      const sourceAsset = sparkSymbolForAddress(params.assetInAddress);
      const destinationAsset = sparkSymbolForAddress(params.assetOutAddress);
      const est = await orchestra.getEstimate({
        sourceChain: 'spark',
        sourceAsset,
        destinationChain: 'spark',
        destinationAsset,
        amount: String(params.amountIn),
        amountMode: 'exact_in',
      });
      const rawFee = Number(est.totalFeeAmount || est.feeAmount || '0');
      const feeAsset = (est.feeAsset || '').toUpperCase();
      let feePaidAssetIn = '0';
      if (Number.isFinite(rawFee) && rawFee > 0 && (!feeAsset || feeAsset === sourceAsset)) {
        feePaidAssetIn = String(Math.round(rawFee));
      } else if (typeof est.feeBps === 'number' && Number.isFinite(est.feeBps) && est.feeBps > 0) {
        feePaidAssetIn = String(Math.max(1, Math.round((Number(params.amountIn) * est.feeBps) / 10_000)));
      } else if (Number.isFinite(rawFee) && rawFee > 0 && Number(est.estimatedOut) > 0) {
        feePaidAssetIn = String(Math.max(1, Math.round((rawFee / Number(est.estimatedOut)) * Number(params.amountIn))));
      }
      return {
        amountOut: est.estimatedOut,
        feePaidAssetIn,
      };
    },

    async executeSwap(params: {
      poolId: string;
      assetInAddress: string;
      assetOutAddress: string;
      amountIn: string;
      minAmountOut?: string;
      maxSlippageBps?: number;
    }) {
      // Until the deposit is sent nothing has left the wallet: a failure here
      // is a swap that did not start, not one to verify.
      const notStarted = (error: unknown) =>
        Object.assign(error instanceof Error ? error : new Error(String(error)), { depositSent: false });
      const adapter = deps.getSparkAdapter();
      if (!adapter?.isConnected?.()) {
        throw notStarted(new Error('Connect Spark before swapping BTC and USDB.'));
      }
      let sourceAsset: SparkSwapSymbol;
      let quote: orchestra.OrchestraQuote;
      try {
        sourceAsset = sparkSymbolForAddress(params.assetInAddress);
        const destinationAsset = sparkSymbolForAddress(params.assetOutAddress);
        const receive = await adapter.getReceiveAddress('SPARK');
        const recipientAddress = typeof receive === 'string' ? receive : receive?.address;
        if (!recipientAddress) {
          throw new Error('Could not read your Spark receive address.');
        }
        quote = await orchestra.createQuote({
          sourceChain: 'spark',
          sourceAsset,
          destinationChain: 'spark',
          destinationAsset,
          amount: String(params.amountIn),
          amountMode: 'exact_in',
          recipientAddress,
          slippageBps: params.maxSlippageBps ?? DEFAULT_SLIPPAGE_BPS,
        });
      } catch (error) {
        throw notStarted(error);
      }

      // The deposit. If this call fails the transfer may or may not have left
      // (a timeout after it was accepted), so the quote is kept for a later look.
      let txHash: string | undefined;
      try {
        if (sourceAsset === 'BTC') {
          const res = await adapter.sendPayment({
            invoice: quote.depositAddress,
            amount: Number(params.amountIn),
          });
          txHash = typeof res === 'string' ? res : (res?.txid ?? res?.id ?? res?.paymentHash);
        } else {
          const res = await adapter.sendAsset({
            assetId: USDB_TOKEN_ADDRESS.mainnet,
            recipientId: quote.depositAddress,
            amount: Number(params.amountIn),
          });
          txHash = typeof res === 'string' ? res : (res?.txid ?? res?.id);
        }
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { providerOrder: { quoteId: quote.quoteId } });
      }

      // From here the funds are with the provider. Spark transfers can take 1–4s
      // to become visible to Orchestra's node, so retry transient "not funded yet"
      // responses briefly before surfacing an unconfirmed state.
      const providerOrder = { quoteId: quote.quoteId, ...(txHash ? { depositTxid: txHash } : {}) };
      const retryDelays = deps.submitRetryDelaysMs ?? DEFAULT_SUBMIT_RETRY_DELAYS_MS;
      let submitted: any;
      let lastSubmitError: unknown;
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          submitted = await orchestra.submitOrder({
            quoteId: quote.quoteId,
            ...(txHash ? { sparkTxHash: txHash } : {}),
          });
          lastSubmitError = undefined;
          break;
        } catch (error) {
          lastSubmitError = error;
          if (attempt >= retryDelays.length || !isRetryableSubmitError(error)) break;
          await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
        }
      }
      if (lastSubmitError) {
        throw Object.assign(
          lastSubmitError instanceof Error ? lastSubmitError : new Error(String(lastSubmitError)),
          { providerOrder, depositSent: true },
        );
      }

      return {
        accepted: true,
        outboundTransferId: submitted?.orderId ?? submitted?.id ?? txHash ?? quote.quoteId,
        quoteId: quote.quoteId,
        providerOrder: {
          ...providerOrder,
          ...(submitted?.orderId ? { orderId: String(submitted.orderId) } : {}),
          ...(submitted?.readToken ? { readToken: String(submitted.readToken) } : {}),
        },
        amountOut: submitted?.amountOut ?? quote.estimatedOut,
        error: submitted?.error as string | undefined,
        refundTransferId: submitted?.refundTransferId as string | undefined,
        refundedAssetAddress: submitted?.refundedAssetAddress as string | undefined,
        refundedAmount: submitted?.refundedAmount as string | undefined,
      };
    },
  };

  return {
    isInitialized: isSparkReady,
    getPoolId: (): string | undefined => (isSparkReady() ? ORCHESTRA_SPARK_POOL_ID : undefined),
    getClient: () => client,
  };
}
