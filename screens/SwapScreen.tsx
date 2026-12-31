// screens/SwapScreen.tsx
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { usePolicy } from '../hooks/usePolicy';
import {
  TextInput,
  useWindowDimensions,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Image,
  Keyboard,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { RootState } from '../store';
import {
  setFromAsset,
  setToAsset,
  setFromAmount,
  swapAssets,
  setCurrentQuote,
  setQuoteLoading,
  setExecuting,
  setCurrentExecution,
  updateExecutionStatus,
  addToHistory,
  setError,
  clearError,
  resetSwap,
  SwapQuote,
  SwapExecution
} from '../store/slices/swapSlice';
import { protocolManager, rgbAccountIsOnDevice } from '../services/protocols';
import { arkadeReceiveOptions, kaleidoswapMakerUrl, receiveAccountChain } from '../services/kaleidoPay/connect';
import { createArkadeLightningReceive } from '../services/kaleidoPay/arkadeIntents';
import { getPayOptions } from '../services/kaleidoPay/payOptions';
import { setRgbSlotApproval } from '../services/kaleidoPay/rgbL1Pay';
import {
  findMakerRoute, loadMakerCatalog, makerCostSat, makerRouteAmount, makerRouteAskedFor, makerRouteEnd, makerRouteOtherSide, makerRouteOtherUnit, makerRouteRange, makerRouteSats, makerRouteSources, makerRouteTargets, makerRouteUnit,
  type MakerCatalog, type MakerRoute,
} from '../services/makerRoutes';
import { resolveDefaultMakerV2Url, type MakerV2SwapRecord } from '../services/makerV2';
import {
  hasOnchainWallet, lightningPayoutAccount, makerPairNeedsReview, makerRouteBlocked, makerRoutesInApp, makerSwapNeedsReview, makerSwapOtherSats, makerSwapTermsOld,
  makerWalletFees, onchainBitcoin, onchainWalletStarting, payMakerPair, payMakerSwap, prepareMakerPair, prepareMakerSwap,
} from '../services/makerSwapRun';
import { swapReceives, type SwapPair as MakerSwapPair } from '../services/makerSwaps';
import { preinstalledRgbUsdtContract } from '../services/protocols/utexoUsdt';
import { formatSwapAmount } from '../utils/swap-amount';
import { useMakerSwaps } from '../hooks/useMakerSwaps';
import { MakerSwapList } from '../components/payments/MakerSwapList';
import { SwapAssetSheet } from '../components/payments/SwapAssetSheet';
import { SwapCompleted, SwapSides, SwapStatus } from '../components/payments/SwapStatus';
import { AssetCoin } from '../components/AssetCoin';
import { makerMinutes, type SwapSide } from '../utils/maker-swap-progress';
import { kaleidoClientManager, flashnetClientManager } from '../services/protocols';
import { syncAssets } from '../store/slices/assetsSlice';
import { getAssetDisplayBalance, resolvePrecision } from '../utils/assetAmount';
import { useFiatRates } from '../hooks/useFiatRates';
import { useForegroundClock } from '../hooks/useForegroundClock';
import { formatUsd } from '../utils/portfolio';
import ToastService from '../services/ToastService';
import { inventoryBtc, inventoryTokens } from '../utils/asset-inventory';
import { useAssetInventory } from '../hooks/useAssetInventory';
import { snapshotWalletKey } from '../services/balanceSnapshot';
import { setBtcBalance } from '../store/slices/walletSlice';
import {
  SwapPair, SwapVenueFilter, SwapProgress,
  findPair, allTickers, tradableTickers, findPairAsset, getPairAsset,
  getAssetId, isBtcTicker, getQuoteLayers, isFlashnetPair, getAssetNetwork,
  capSwapBalance, normalizeMakerPairs, buildFlashnetPairs, validateSwapString, swapRateLabel, maxSwapSendRaw,
  QUOTE_DEBOUNCE_MS, QUOTE_REFRESH_MS, DEFAULT_FLASHNET_SLIPPAGE_BPS, MSATS_PER_SAT, RLN_HTLC_MIN_MSAT,
} from '../utils/swap-model';
import { minimumSwapOutput, quoteHasExpired, swapOutputUsdValue } from '../utils/swap-review';
import { describeSwapFailure, flashnetSwapNeedsVerification, SWAP_FAILED_COPY, SWAP_UNCONFIRMED_COPY, type SwapFailureCopy } from '../utils/swap-errors';
import { SwapRouteSummary } from '../components/payments/SwapRouteSummary';
import { FlowVisual } from '../components/FlowVisual';
import { ProviderSheet } from '../components/payments/ProviderSheet';
import {
  fetchSwapOffers, bestSwapOffer, assertSwapQuoteProvider, swapProviderName, type SwapOffer,
  loadChannelLiquidity, quoteChannelShortfall, type ChannelLiquidity,
} from '../services/swapQuotes';
import { BTC_ASSET_PUBKEY } from '../utils/flashnet';
import { formatSmallUnits } from '../utils/orchestra-ui';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, ZoomIn, FadeIn, FadeInDown } from 'react-native-reanimated';
import { motion } from '../theme';
import { useAppTheme } from '../theme/ThemeProvider';
import { feedback } from '../utils/feedback';
import { swapStatusVisual } from '../utils/paymentStatus';
import { Card, Button, Input, MainHeader, PressableScale, Sheet, AmountText, Callout } from '../components';
import { CopyButton } from '../components/CopyButton';
import { HoldToConfirm } from '../components/HoldToConfirm';
import { startWalletPerformance } from '../utils/walletPerformance';
import { adapterChain } from '../services/kaleidoPay/connect';
import { ExplainButton } from '../components/mind/ExplainSheet';
import { useFeature } from '../hooks/useFeature';

interface Props {
  navigation: any;
  route?: { params?: { fromAsset?: string; toAsset?: string; fromAmountSat?: number; fromAmountUnits?: number } };
}

interface Asset {
  asset_id: string;
  ticker: string;
  name: string;
  balance: number;
  icon?: string;
  precision?: number;
}

type SwapNetworkChoice = 'mainnet' | 'mutinynet';

function safeReceiveChain(account: 'SPARK' | 'RGB' | 'ARKADE'): string | undefined {
  try {
    return receiveAccountChain(account);
  } catch {
    return undefined;
  }
}

/** True when all the bitcoin this wallet holds is on the test network, where alone it can be swapped. */
function holdsOnlyTestBitcoin(balances: Record<string, { confirmed?: number } | undefined> | undefined, starting: SwapNetworkChoice | null = null): boolean {
  let test = 0;
  for (const account of ['RGB', 'SPARK', 'ARKADE'] as const) {
    const held = balances?.[account]?.confirmed ?? 0;
    if (held <= 0) continue;
    if ((safeReceiveChain(account) ?? (account === 'RGB' ? starting : undefined)) !== 'mutinynet') return false;
    test += held;
  }
  return test > 0;
}

function detectInitialSwapNetwork(balances?: Record<string, { confirmed?: number } | undefined>): SwapNetworkChoice {
  if (holdsOnlyTestBitcoin(balances)) return 'mutinynet';
  const sparkChain = safeReceiveChain('SPARK');
  if (sparkChain === 'mainnet') return 'mainnet';
  const rgbChain = safeReceiveChain('RGB');
  if (rgbChain === 'mainnet') return 'mainnet';
  const arkadeChain = safeReceiveChain('ARKADE');
  if (sparkChain || rgbChain || arkadeChain) return 'mutinynet';
  return 'mainnet';
}

export default function SwapScreen({ navigation, route }: Props) {
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const dispatch = useAppDispatch();
  const makerSwapsOn = useFeature('makerSwaps');
  const usdRate = useFiatRates(['usd']).usd;
  const { height: screenHeight } = useWindowDimensions();
  const swapState = useAppSelector((state: RootState) => state.swap);
  const walletState = useAppSelector((state: RootState) => state.wallet);
  // The shared asset inventory; what is tradable is decided below, from the pairs.
  const inventory = useAssetInventory();
  const tokens = useMemo(() => inventoryTokens(inventory), [inventory]);
  // The wallet is sats-first by default. The BTC-side amount field is therefore
  // entered/shown in this unit — NOT BTC. Treating the input as BTC (the old
  // behaviour) multiplied every BTC swap amount by 1e8, blowing past the maker's
  // max and silently returning no quote.
  const bitcoinUnit = useAppSelector((state: RootState) => state.settings?.bitcoinUnit || 'sats');

  // Convert a BTC-side display value (in the active unit) to integer sats, and back.
  const btcDisplayToSats = (val: number) => (bitcoinUnit === 'sats' ? Math.round(val) : Math.round(val * 1e8));
  const satsToBtcDisplay = (sats: number) => (bitcoinUnit === 'sats' ? Math.round(sats) : sats / 1e8);
  // Human label for the BTC side, e.g. "sats" or "BTC".
  const btcUnitLabel = bitcoinUnit === 'sats' ? 'sats' : 'BTC';

  // Format a display amount for a given ticker: sats render as whole integers,
  // BTC/tokens trim trailing zeros. Keeps the UI readable in either unit.
  const formatDisplayAmount = (value: number, ticker: string): string => {
    if (!Number.isFinite(value)) return '0';
    if (isBtcTicker(ticker) && bitcoinUnit === 'sats') return Math.round(value).toLocaleString('en-US');
    return parseFloat(value.toFixed(8)).toString();
  };
  // The unit shown next to a ticker (BTC side respects the active unit).
  const unitLabelFor = (ticker: string) => (isBtcTicker(ticker) ? btcUnitLabel : ticker);
  const quoteLegLabel = (amount: number, ticker: string) => `${formatDisplayAmount(amount, ticker)} ${unitLabelFor(ticker)}`;
  // Flashnet takes its fee from the asset paid in, the maker from the asset paid out.
  const formatQuoteFee = (q: SwapQuote): string => {
    const ticker = q.venue === 'flashnet' ? q.from_asset : q.to_asset;
    return `${formatDisplayAmount(q.fee_amount, ticker)} ${unitLabelFor(ticker)}`;
  };

  const [showAssetPicker, setShowAssetPicker] = useState<'from' | 'to' | null>(null);
  // A KaleidoSwap maker route, chosen in the same two selectors as any other pair.
  // Its sides are assets on a network ("Bitcoin · on-chain"), which a ticker cannot tell apart.
  const [makerPick, setMakerPick] = useState<{ from: string; to?: string } | null>(null);
  // The typed amount and its side: `other` is the one the route is not asked for, converted below.
  const [makerTyped, setMakerTyped] = useState<{ text: string; other: boolean }>({ text: '', other: false });
  const setMakerAmount = (text: string, other = false) => setMakerTyped({ text, other });
  // The number running up to the amount a preset chose; null when the field shows the amount itself.
  const [countingAmount, setCountingAmount] = useState<string | null>(null);
  const counting = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
  const stopCounting = () => {
    if (counting.current !== null) cancelAnimationFrame(counting.current);
    counting.current = null;
    setCountingAmount(null);
  };
  useEffect(() => () => { if (counting.current !== null) cancelAnimationFrame(counting.current); }, []);
  const countTo = (text: string, decimals: number, from: number, other: boolean) => {
    stopCounting();
    const to = Number(text);
    setMakerAmount(text, other);
    if (reduceMotion) return;
    const start = Date.now();
    const tick = () => {
      const part = Math.min(1, (Date.now() - start) / 450);
      if (part >= 1) { stopCounting(); return; }
      setCountingAmount((from + (to - from) * (1 - (1 - part) ** 3)).toFixed(decimals ? 2 : 0));
      counting.current = requestAnimationFrame(tick);
    };
    counting.current = requestAnimationFrame(tick);
  };
  // The paid swap whose progress the sheet is showing.
  const [trackedSwap, setTrackedSwap] = useState<string | null>(null);
  // The flip arrow turns half a revolution per tap.
  const flipTurns = useSharedValue(0);
  const flipIconStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${flipTurns.value * 180}deg` }] }));
  const [availableAssets, setAvailableAssets] = useState<Asset[]>([]);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [reviewQuote, setReviewQuote] = useState<SwapQuote | null>(null);
  const [reviewRefreshing, setReviewRefreshing] = useState(false);
  const [previousReviewQuote, setPreviousReviewQuote] = useState<SwapQuote | null>(null);
  const [providerOffers, setProviderOffers] = useState<SwapOffer[]>([]);
  const [showProviders, setShowProviders] = useState(false);
  const selectedProvider = React.useRef<string | undefined>(undefined);
  const quotePairs = React.useRef(new WeakMap<SwapQuote, SwapPair>());
  const executingRef = React.useRef(false);
  const quoteRequest = React.useRef<AbortController | null>(null);
  const lastAutoRefreshRef = React.useRef(0);
  const [pollingInterval, setPollingInterval] = useState<ReturnType<typeof setInterval> | null>(null);
  const [tradingPairs, setTradingPairs] = useState<SwapPair[]>([]);
  const [venueFilter, setVenueFilter] = useState<SwapVenueFilter>('all');
  const heldBitcoin = (walletState?.btcBalance as any)?.byProtocol as Record<string, { confirmed?: number } | undefined> | undefined;
  const [swapNetwork, showSwapNetwork] = useState<SwapNetworkChoice>(() => detectInitialSwapNetwork(heldBitcoin));
  const networkChosen = useRef(false);
  const setSwapNetwork = (network: SwapNetworkChoice) => { networkChosen.current = true; showSwapNetwork(network); };
  // Set while the on-chain wallet is still connecting, as it is when the app has just opened.
  const [startingChain, setStartingChain] = useState<SwapNetworkChoice | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = 90;
    let stopped = false;
    const check = async () => {
      const starting = left > 0 ? await onchainWalletStarting() : null;
      if (stopped) return;
      setStartingChain(starting);
      if (starting) { left -= 1; timer = setTimeout(check, 1000); }
    };
    void check();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, []);
  // The balance and the accounts can arrive after the screen opens.
  useEffect(() => {
    if (!networkChosen.current && holdsOnlyTestBitcoin(heldBitcoin, startingChain)) showSwapNetwork('mutinynet');
  }, [heldBitcoin, startingChain]);
  // Swapping part of the USDT needs a slot for the rest: asked here, created, then the swap goes on.
  useEffect(() => {
    setRgbSlotApproval(({ num, size, feeSat }) => new Promise(resolve => {
      Alert.alert(
        'One quick step first',
        `Your wallet sets aside ${(num * size).toLocaleString('en-US')} sats to hold the USDT you keep, plus about ${feeSat.toLocaleString('en-US')} sats in network fees. The sats set aside stay yours. Your swap starts right after.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Prepare and swap', onPress: () => resolve(true) },
        ],
        { cancelable: false },
      );
    }));
    return () => setRgbSlotApproval(null);
  }, []);
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [makerCatalog, setMakerCatalog] = useState<MakerCatalog | null>(null);
  const [makerReviewOpen, setMakerReviewOpen] = useState(false);
  const [makerExecuting, setMakerExecuting] = useState(false);
  const [makerExecError, setMakerExecError] = useState<string | null>(null);
  // Agreed with the maker but not paid yet: a retry pays this one instead of agreeing another.
  const [makerPrepared, setMakerPrepared] = useState<MakerV2SwapRecord | null>(null);
  const [makerCheck, setMakerCheck] = useState<'asking' | 'refused' | null>(null);
  const [makerCheckTry, setMakerCheckTry] = useState(0);
  const [makerPair, setMakerPair] = useState<MakerSwapPair | null>(null);
  const [makerDone, setMakerDone] = useState<{ title: string; subtitle: string; txid?: string; waiting?: boolean } | null>(null);
  // Lite hides the venue filter and maker configuration.
  const policy = usePolicy();
  const [swapProgress, setSwapProgress] = useState<SwapProgress>('idle');
  const [pairsLoading, setPairsLoading] = useState(true);
  // A venue whose prices failed to load, so an empty list says why.
  const [pairsFailed, setPairsFailed] = useState(false);
  // What the on-chain wallet itself pays the network: to collect bitcoin, and to send all it has.
  const [walletFees, setWalletFees] = useState({ claim: 0, send: 0 });
  const [makerApiUnavailable, setMakerApiUnavailable] = useState(false);
  // v1 /api/v1/market/pairs is gone on the live maker; v2 routes can still exist.
  const [makerV2Routes, setMakerV2Routes] = useState(false);
  // The RGB node's channels: what a maker swap can carry (channels unknown = no guard).
  const [liquidity, setLiquidity] = useState<ChannelLiquidity>({ htlcMinMsat: RLN_HTLC_MIN_MSAT });
  const liquidityRef = React.useRef(liquidity);
  const walletId = walletState?.activeWallet?.id;
  const quoteContext = useMemo(() => ({
    walletId, makerSwapsOn, bitcoinUnit, venueFilter, swapNetwork, tradingPairs,
    from: swapState.fromAsset, to: swapState.toAsset, amount: Number(swapState.fromAmount),
  }), [walletId, makerSwapsOn, bitcoinUnit, venueFilter, swapNetwork, tradingPairs, swapState.fromAsset, swapState.toAsset, swapState.fromAmount]);
  const activeQuoteContext = React.useRef(quoteContext);
  const quoteContexts = React.useRef(new WeakMap<SwapQuote, typeof quoteContext>());
  const currentQuote = swapState.currentQuote && quoteContexts.current.get(swapState.currentQuote) === quoteContext
    ? swapState.currentQuote : null;
  const hasLiveQuote = !!currentQuote && !quoteHasExpired(currentQuote.expiry_timestamp);
  const getQuoteRef = React.useRef<() => void>(() => {});
  const reviewCurrent = !!reviewQuote && quoteContexts.current.get(reviewQuote) === quoteContext;
  // Set once a swap settles so the confirm modal shows a success screen instead
  // of silently closing (the Flashnet path had no confirmation at all).
  const [swapSuccess, setSwapSuccess] = useState<
    { fromAmount: number; fromTicker: string; toAmount: number; toTicker: string; toLabel?: string; toEstimated?: boolean; txid?: string; venue?: 'kaleidoswap' | 'flashnet' } | null
  >(null);
  // Set when a swap fails or never confirms, so the sheet ends on a result either way.
  // `unconfirmed`: no final status yet, so the swap may still complete.
  const [swapFailure, setSwapFailure] = useState<(SwapFailureCopy & { unconfirmed?: boolean }) | null>(null);

  const btcBalanceRef = useRef(walletState?.btcBalance);
  btcBalanceRef.current = walletState?.btcBalance;
  const refreshOnchainBitcoin = async (sync = false) => {
    const walletKey = snapshotWalletKey(walletState?.activeWallet);
    const onchain = await onchainBitcoin(sync);
    const known: any = btcBalanceRef.current;
    if (walletKey && onchain && known) dispatch(setBtcBalance({ walletKey, balance: { ...known, byProtocol: { ...known.byProtocol, RGB: onchain } } }));
  };
  // After any swap, refresh balances everywhere: the global asset list (so a
  // freshly bought Spark token like USDB appears in Assets/Dashboard), the local
  // picker list, and the pair list. Spark inbound token transfers can settle a
  // few seconds AFTER executeSwap returns, so force a wallet sync + re-poll a
  // couple of times rather than reading a single (possibly pre-settlement) value.
  const refreshAfterSwap = () => {
    const walletId = walletState?.activeWallet?.id;
    const sync = () => {
      if (walletId) dispatch(syncAssets(walletId) as any);
      loadAvailableAssets();
      void refreshOnchainBitcoin();
    };
    const sparkAdapter: any = protocolManager.getAdapterIfAvailable('SPARK');
    Promise.resolve(sparkAdapter?.refreshBalances?.()).catch(() => {}).finally(sync);
    setTimeout(sync, 4000);
    setTimeout(sync, 12000);
    loadTradingPairs();
    void refreshLiquidity();
  };

  const refreshLiquidity = async () => {
    const next = await loadChannelLiquidity().catch(() => ({ htlcMinMsat: RLN_HTLC_MIN_MSAT }));
    liquidityRef.current = next;
    setLiquidity(next);
  };

  // Build a history entry from a settled quote so swaps (both venues) show up in
  // the History screen with real amounts.
  const recordSwapHistory = (
    q: SwapQuote,
    status: SwapExecution['status'],
    txid?: string,
    swapString?: string,
    errorMessage?: string,
    received?: { raw: string; precision: number },
    providerOrder?: SwapExecution['provider_order'],
  ) => {
    const historyAmount = (ticker: string, amount: number, raw?: number) => {
      if (!isBtcTicker(ticker)) return amount;
      return raw == null
        ? btcDisplayToSats(amount)
        : raw / (q.venue === 'flashnet' ? 1 : MSATS_PER_SAT);
    };
    const outputRaw = received ? Number(received.raw) : q.to_amount_raw;
    const output = received && !isBtcTicker(q.to_asset) ? Number(received.raw) / 10 ** received.precision : q.to_amount;
    dispatch(addToHistory({
      rfq_id: q.rfq_id,
      swap_string: swapString || '',
      status,
      created_at: Date.now(),
      updated_at: Date.now(),
      txid,
      error_message: errorMessage,
      from_asset: q.from_asset,
      to_asset: q.to_asset,
      from_amount: historyAmount(q.from_asset, q.from_amount, q.from_amount_raw),
      to_amount: historyAmount(q.to_asset, output, outputRaw),
      btc_amount_unit: 'sats',
      to_amount_estimated: q.venue === 'flashnet' && !received,
      executed_token_output: received && !isBtcTicker(q.to_asset) ? received : undefined,
      venue: q.venue,
      ...(providerOrder ? { provider_order: providerOrder } : {}),
    }));
  };

  // Load trading pairs and assets on mount and whenever the selected swap network changes
  useEffect(() => {
    loadTradingPairs(swapNetwork);
    void refreshOnchainBitcoin(true);
    loadAvailableAssets();

    if (!swapState.fromAsset) dispatch(setFromAsset('BTC'));
    // The destination comes from the loaded pairs (USDT on the RGB node, USDB on
    // Spark): presetting one here showed it for a moment, then swapped it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swapNetwork]);

  // Prefilled from KaleidoMind: the pair and amount the user asked for; quoting and review stay here.
  useEffect(() => {
    const p = route?.params;
    if (!p?.fromAsset || !p.toAsset) return;
    dispatch(setFromAsset(p.fromAsset));
    dispatch(setToAsset(p.toAsset));
    if (isBtcTicker(p.fromAsset) && Number.isSafeInteger(p.fromAmountSat) && p.fromAmountSat! > 0) {
      dispatch(setFromAmount(String(satsToBtcDisplay(p.fromAmountSat!))));
    } else if (!isBtcTicker(p.fromAsset) && Number.isFinite(p.fromAmountUnits) && p.fromAmountUnits! > 0) {
      dispatch(setFromAmount(String(p.fromAmountUnits)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.params]);

  // Clear polling interval on unmount
  useEffect(() => {
    return () => {
      if (pollingInterval) {
        clearInterval(pollingInterval);
      }
    };
  }, [pollingInterval]);

  useLayoutEffect(() => { selectedProvider.current = undefined; }, [walletId, swapState.fromAsset, swapState.toAsset, venueFilter]);

  // Invalidate old results before presenting the edited input and stop waiting on its providers.
  useLayoutEffect(() => {
    activeQuoteContext.current = quoteContext;
    setProviderOffers([]);
    setReviewRefreshing(false);
    dispatch(setCurrentQuote(null));
    dispatch(setQuoteLoading(false));
    dispatch(clearError());
    const timer = setTimeout(() => {
      if (quoteContext.tradingPairs.length && quoteContext.from && quoteContext.to && quoteContext.amount > 0) getQuoteRef.current();
    }, QUOTE_DEBOUNCE_MS);
    return () => { clearTimeout(timer); quoteRequest.current?.abort(); };
  }, [quoteContext, dispatch]);

  // Auto-refresh quotes both on the main form and inside the review sheet right
  // before expiry so users never hit a dead "Expired" state while reviewing.
  const clockQuote = showConfirmModal && reviewCurrent ? reviewQuote : currentQuote;
  const quoteNow = useForegroundClock(!!clockQuote && !swapState.isExecuting);
  const quoteSecsLeft = clockQuote ? Math.max(0, Math.ceil((clockQuote.expiry_timestamp - quoteNow) / 1000)) : null;
  useEffect(() => {
    if (swapState.isExecuting || swapState.isQuoteLoading || reviewRefreshing) return;
    if (showConfirmModal && reviewCurrent && reviewQuote) {
      if (quoteNow < reviewQuote.expiry_timestamp - 3000 || quoteNow - lastAutoRefreshRef.current < 4000) return;
      lastAutoRefreshRef.current = quoteNow;
      refreshReviewQuote();
      return;
    }
    if (!currentQuote) return;
    if (quoteNow < currentQuote.expiry_timestamp - QUOTE_REFRESH_MS || quoteNow - lastAutoRefreshRef.current < QUOTE_REFRESH_MS) return;
    lastAutoRefreshRef.current = quoteNow;
    getQuoteRef.current();
  }, [quoteNow, currentQuote, reviewQuote, swapState.isExecuting, showConfirmModal, reviewCurrent, swapState.isQuoteLoading, reviewRefreshing]);

  const loadTradingPairs = async (targetNetwork: SwapNetworkChoice = swapNetwork, keep: typeof makerPick = null) => {
    setPairsLoading(true);
    setPairsFailed(false);
    setMakerApiUnavailable(false);
    setTradingPairs([]);
    setMakerCatalog(null);
    setMakerPick(null);
    // An amount never moves to a swap the user did not choose.
    if (!keep) setMakerAmount('');
    const loadingStarted = Date.now();
    let failed = false;
    let loadedCatalog: MakerCatalog | null = null;
    try {
      let makerPairs: SwapPair[] = [];
      let flashnetPairs: SwapPair[] = [];

      // Load Kaleidoswap pairs (via RGB adapter / kaleido-sdk maker) when the RGB
      // node matches the chosen swap environment (mainnet vs mutinynet).
      try {
        const rgbAdapter = protocolManager.getAdapterIfAvailable('RGB_LN');
        const rgbNetRaw = String((rgbAdapter as any)?.network ?? safeReceiveChain('RGB') ?? '').toLowerCase();
        const rgbMatchesEnv =
          !rgbNetRaw ||
          (targetNetwork === 'mainnet'
            ? rgbNetRaw === 'mainnet' || rgbNetRaw === 'bitcoin'
            : rgbNetRaw === 'mutinynet' || rgbNetRaw === 'signet' || rgbNetRaw === 'testnet');
        if (makerSwapsOn && rgbAdapter?.isConnected() && rgbMatchesEnv) {
          const client = kaleidoClientManager.getClient();
          const rawPairs = await client.maker.listPairs();
          makerPairs = normalizeMakerPairs((rawPairs as any)?.pairs || rawPairs || []);
          console.log(`[SwapScreen] Loaded ${makerPairs.length} Kaleidoswap pairs (${targetNetwork})`);
        }
      } catch (err) {
        console.warn('[SwapScreen] Failed to load Kaleidoswap pairs:', err);
        const status = (err as any)?.response?.status ?? (err as any)?.status;
        setMakerApiUnavailable(status === 404);
        failed = true;
      }

      // Load Flashnet pools (via Spark → Flashnet Orchestra, mainnet only).
      try {
        if (targetNetwork === 'mainnet' && flashnetClientManager.isInitialized()) {
          const client = flashnetClientManager.getClient();
          const pools = await client.listPools({ sort: 'TVL_DESC' });
          const poolArray = Array.isArray(pools) ? pools : (pools as any)?.pools || [];
          // listPools returns asset addresses as HEX pubkeys, but USDB (and the
          // wallet inventory) are keyed by the bech32m btkn1… identifier. Encode
          // each side so the pair builder can recognise USDB and match holdings.
          const enriched = poolArray.map((p: any) => {
            const encode = (addr?: string) => {
              if (!addr || addr === BTC_ASSET_PUBKEY) return undefined;
              try { return client.encodeTokenAddress(addr); } catch { return undefined; }
            };
            return {
              ...p,
              assetABech32Address: p.assetABech32Address || encode(p.assetAAddress),
              assetBBech32Address: p.assetBBech32Address || encode(p.assetBAddress),
            };
          });
          // Feed held Spark assets so pool addresses resolve to real
          // ticker/name/precision (the SDK pool payload carries none).
          const sparkInventory = tokens.map((a) => ({
            asset_id: a.asset_id,
            ticker: a.ticker,
            name: a.name,
            precision: a.precision,
          }));
          flashnetPairs = buildFlashnetPairs(enriched, sparkInventory);
          console.log(`[SwapScreen] Loaded ${flashnetPairs.length} Flashnet pairs`);
        }
      } catch (err) {
        console.warn('[SwapScreen] Failed to load Flashnet pools:', err);
        failed = true;
      }

      if (makerSwapsOn) {
        try {
          const makerUrl = kaleidoswapMakerUrl(targetNetwork, getPayOptions().makerUrl) ?? resolveDefaultMakerV2Url(targetNetwork);
          if (makerUrl) {
            const [catalog, fees] = await Promise.all([loadMakerCatalog(makerUrl, targetNetwork), makerWalletFees(targetNetwork)]);
            setWalletFees(fees);
            loadedCatalog = catalog;
            setMakerCatalog(catalog);
            setMakerV2Routes(catalog.routes.some(route => !!route.action));
          } else {
            setMakerCatalog(null);
            setMakerV2Routes(false);
          }
        } catch (err) {
          console.warn('[SwapScreen] Maker v2 routes unavailable:', err);
          setMakerCatalog(null);
          setMakerV2Routes(false);
        }
      } else {
        setMakerCatalog(null);
        setMakerV2Routes(false);
      }

      const allPairs = [...makerPairs, ...flashnetPairs];
      setTradingPairs(allPairs);
      // Reconcile from/to selection (or initial maker v2 route) BEFORE clearing
      // pairsLoading so the user never sees a frame with stale/wrong assets.
      if (allPairs.length > 0) {
        if (!findPair(allPairs, swapState.fromAsset, swapState.toAsset)) {
          const preferred = allPairs.find(p => p.base.ticker === 'BTC') || allPairs[0];
          if (preferred) {
            dispatch(setFromAsset(preferred.base.ticker));
            dispatch(setToAsset(preferred.quote.ticker));
          }
        }
      } else if (loadedCatalog && !loadedCatalog.halted) {
        const execRoutes = loadedCatalog.routes.filter(r => r.action === 'reverse-v2' || r.action === 'submarine-v2');
        if (keep) setMakerPick(keep);
        else if (execRoutes.length > 0) {
          const sources = makerRouteSources(execRoutes);
          const first = sources[0]?.key;
          if (first) {
            const targets = makerRouteTargets(execRoutes, first);
            setMakerPick({ from: first, to: targets.length === 1 ? targets[0].key : undefined });
          }
        }
      }
    } catch (error) {
      console.error('[SwapScreen] Failed to load trading pairs:', error);
      failed = true;
    } finally {
      const remaining = 450 - (Date.now() - loadingStarted);
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
      setPairsFailed(failed);
      setPairsLoading(false);
    }
  };

  const loadAvailableAssets = () => {
    try {
      // Keyed by ticker so held-asset balances win over pair-derived placeholders.
      const byTicker = new Map<string, Asset>();
      const btc = inventoryBtc(inventory);
      byTicker.set(btc.ticker, {
        asset_id: btc.asset_id,
        ticker: btc.ticker,
        name: btc.name,
        // Balance is in the active BTC unit (sats by default) so the MAX
        // button and the amount field agree with how the input is parsed.
        // assetByTicker narrows it to the account the pair's venue spends from.
        balance: satsToBtcDisplay(btc.spendable ?? btc.balance),
        precision: bitcoinUnit === 'sats' ? 0 : 8,
      });
      for (const asset of tokens) {
        byTicker.set(asset.ticker, {
          asset_id: asset.asset_id,
          ticker: asset.ticker,
          name: asset.name,
          balance: getAssetDisplayBalance(asset.balance, asset.precision),
          precision: asset.precision,
          icon: asset.icon,
        });
      }
      // Surface every ticker that appears in a loaded pair (e.g. Flashnet's USDB)
      // even when the wallet holds none yet — otherwise the destination is
      // unreachable and the pair looks missing.
      for (const ticker of allTickers(tradingPairs)) {
        if (byTicker.has(ticker)) continue;
        const pairAsset = findPairAsset(tradingPairs, ticker);
        byTicker.set(ticker, {
          asset_id: pairAsset ? getAssetId(pairAsset) : ticker,
          ticker,
          name: pairAsset?.name || ticker,
          balance: 0,
          precision: pairAsset?.precision ?? 8,
        });
      }
      setAvailableAssets(Array.from(byTicker.values()));
    } catch (error) {
      console.error('Failed to load available assets:', error);
    }
  };

  // Get filtered pairs based on venue selection
  const filteredPairs = tradingPairs.filter(p => {
    if (!makerSwapsOn && (p.venue ?? 'kaleidoswap') === 'kaleidoswap') return false;
    if (venueFilter === 'all') return true;
    return p.venue === venueFilter;
  });

  // Rebuild the selectable asset list whenever the loaded pairs, held assets, or
  // BTC unit change — so a freshly loaded Flashnet USDB pair becomes selectable.
  useEffect(() => {
    loadAvailableAssets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradingPairs, inventory, bitcoinUnit]);

  // Once pairs load, make sure the from/to selection actually forms a real pair.
  // A Spark-only wallet (no RLN) has no BTC/USDT pair, so fall back to the first
  // available pair (preferring BTC as the source) — i.e. Flashnet BTC/USDB.
  useEffect(() => {
    if (!tradingPairs.length) return;
    if (findPair(filteredPairs, swapState.fromAsset, swapState.toAsset)) return;
    const preferred = filteredPairs.find(p => p.base.ticker === 'BTC') || filteredPairs[0];
    if (preferred) {
      dispatch(setFromAsset(preferred.base.ticker));
      dispatch(setToAsset(preferred.quote.ticker));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradingPairs, venueFilter]);

  const getQuote = async (onReady?: (quote?: SwapQuote) => void) => {
    const { from, to, amount } = quoteContext;
    if (!Number.isFinite(amount) || amount <= 0 || activeQuoteContext.current !== quoteContext || executingRef.current) {
      onReady?.();
      return;
    }
    quoteRequest.current?.abort();
    const request = new AbortController();
    quoteRequest.current = request;
    const active = () => !request.signal.aborted && activeQuoteContext.current === quoteContext;
    const received = new Map<string, SwapOffer>();
    const markUsableQuote = startWalletPerformance('swap-quote');
    let ready = onReady;
    let latest: SwapQuote | undefined;
    const publish = (offer: SwapOffer) => {
      if (!offer.quote || latest === offer.quote || quoteHasExpired(offer.quote.expiry_timestamp)) return;
      selectedProvider.current = offer.id;
      if (!quoteChannelShortfall(offer.quote, liquidityRef.current)) markUsableQuote();
      latest = offer.quote;
      dispatch(clearError());
      dispatch(setCurrentQuote(offer.quote));
      ready?.(offer.quote);
      ready = undefined;
    };
    dispatch(setQuoteLoading(true)); dispatch(clearError());
    setProviderOffers([]);
    try {
      const offers = await fetchSwapOffers(filteredPairs, from, to, amount, bitcoinUnit, {
        signal: request.signal,
        onOffer: offer => {
          if (!active()) return;
          received.set(offer.id, offer);
          setProviderOffers([...received.values()]);
          if (!offer.quote) return;
          quotePairs.current.set(offer.quote, offer.pair);
          quoteContexts.current.set(offer.quote, quoteContext);
          if (selectedProvider.current === offer.id || (!selectedProvider.current && !quoteChannelShortfall(offer.quote, liquidityRef.current))) {
            publish(offer);
          }
        },
      });
      if (!active()) return;
      const selected = selectedProvider.current
        ? offers.find(o => o.id === selectedProvider.current)
        : bestSwapOffer(offers) ?? offers.find(o => o.quote && !quoteHasExpired(o.quote.expiry_timestamp));
      if (selected) publish(selected);
      if ((!latest || quoteHasExpired(latest.expiry_timestamp)) && (!currentQuote || quoteHasExpired(currentQuote.expiry_timestamp))) {
        dispatch(setCurrentQuote(null));
        dispatch(setError(selected?.unavailable ?? 'No live quote from the selected provider. Compare providers or refresh.'));
      }
    } catch {
      if (active()) dispatch(setError('Could not get quotes. Refresh to try again.'));
    } finally {
      if (active()) {
        quoteRequest.current = null;
        dispatch(setQuoteLoading(false));
        ready?.();
      }
    }
  };

  // Keep the interval's handle pointing at the latest getQuote.
  getQuoteRef.current = getQuote;

  const refreshReviewQuote = () => {
    setReviewRefreshing(true);
    void getQuote(updated => {
      setReviewRefreshing(false);
      if (updated) {
        setPreviousReviewQuote(reviewQuote);
        setReviewQuote(updated);
      }
    });
  };

  const closeReview = () => {
    if (reviewRefreshing) {
      quoteRequest.current?.abort();
      setReviewRefreshing(false);
      dispatch(setQuoteLoading(false));
    }
    setShowConfirmModal(false);
  };

  const executeSwap = async () => {
    if (!reviewQuote || !reviewCurrent || activeQuoteContext.current !== quoteContext || reviewRefreshing || executingRef.current || swapState.isExecuting) return;
    const quote = reviewQuote;
    if (quoteHasExpired(quote.expiry_timestamp)) return;
    const shortfall = quoteChannelShortfall(quote, liquidityRef.current);
    if (shortfall) { dispatch(setError(shortfall)); return; }
    if (quote.to_amount <= 0 || quote.from_amount !== Number(swapState.fromAmount) ||
        quote.from_asset !== swapState.fromAsset || quote.to_asset !== swapState.toAsset) {
      dispatch(setError('The payment amount changed. Request a new quote.'));
      setShowConfirmModal(false);
      return;
    }
    executingRef.current = true;
    quoteRequest.current?.abort();
    dispatch(setQuoteLoading(false));
    // Once the provider has the swap, a failure belongs in Activity.
    let started = false;
    let swapString = '';
    // Set once our node has whitelisted the swap: from then on the maker can
    // settle it, so an error only means we don't know the outcome yet.
    let followUp: (() => void) | null = null;
    let flashnetSubmitted = false;

    try {
      dispatch(setExecuting(true));

      // Execute the exact route that produced the reviewed quote. Never infer a provider from tickers.
      const pair = quotePairs.current.get(quote);
      if (!pair) throw new Error('This quote is no longer available. Refresh and review again.');
      assertSwapQuoteProvider(quote);

      if (pair && isFlashnetPair(pair)) {
        // ── Flashnet execution (single step) ──
        setSwapProgress('execute');
        started = true;
        const client = flashnetClientManager.getClient();
        const poolId = pair.poolId || flashnetClientManager.getPoolId();
        const fromAssetId = getAssetId(pair.base.ticker === quote.from_asset ? pair.base : pair.quote);
        const toAssetId = getAssetId(pair.base.ticker === quote.to_asset ? pair.base : pair.quote);
        const fromPrecision = (pair.base.ticker === quote.from_asset ? pair.base : pair.quote).precision;
        const toPrecision = (pair.base.ticker === quote.to_asset ? pair.base : pair.quote).precision;
        const rawAmount = quote.from_amount_raw ?? (isBtcTicker(quote.from_asset)
          ? btcDisplayToSats(quote.from_amount)
          : Math.round(quote.from_amount * Math.pow(10, fromPrecision)));
        const rawToAmount = quote.to_amount_raw ?? Math.round(isBtcTicker(quote.to_asset)
          ? btcDisplayToSats(quote.to_amount)
          : quote.to_amount * Math.pow(10, toPrecision));

        // Submit the same integer minimum shown in the review.
        const minAmountOut = minimumSwapOutput(rawToAmount, DEFAULT_FLASHNET_SLIPPAGE_BPS);
        flashnetSubmitted = true;
        const result = await client.executeSwap({
          poolId: poolId || '',
          assetInAddress: fromAssetId,
          assetOutAddress: toAssetId,
          amountIn: String(rawAmount),
          minAmountOut: String(minAmountOut),
          maxSlippageBps: DEFAULT_FLASHNET_SLIPPAGE_BPS,
        });
        if (result?.accepted !== true) {
          const refunded = result?.accepted === false && result.refundTransferId &&
            result.refundedAssetAddress?.toLowerCase() === fromAssetId.toLowerCase() &&
            result.refundedAmount === String(rawAmount);
          if (!refunded) throw new Error('Flashnet did not confirm the swap or the return of its funding transfer.');
          feedback.error();
          setSwapProgress('idle');
          recordSwapHistory(quote, 'failed', undefined, undefined, result?.error || 'Flashnet declined the swap.');
          setSwapFailure({ title: 'Swap rejected', message: 'Flashnet returned the funds. Check your balance before trying again.' });
          dispatch(setExecuting(false));
          refreshAfterSwap();
          return;
        }
        const toBtc = isBtcTicker(quote.to_asset);
        const rawOutput = result?.amountOut;
        const precision = toBtc ? 0 : toPrecision;
        const received = typeof rawOutput === 'string' && /^\d{1,20}$/.test(rawOutput) &&
          Number(rawOutput) > 0 && Number.isInteger(precision) && precision >= 0 && precision <= 18 &&
          (!toBtc || Number.isSafeInteger(Number(rawOutput)))
          ? { raw: rawOutput, precision } : undefined;
        const receiptPrecision = toBtc && bitcoinUnit === 'BTC' ? 8 : precision;
        const toLabel = received ? `${formatSmallUnits(received.raw, receiptPrecision)} ${unitLabelFor(quote.to_asset)}` : undefined;

        setSwapProgress('done');
        feedback.swap();
        dispatch(updateExecutionStatus({
          rfq_id: quote.rfq_id,
          status: 'completed',
          txid: result?.outboundTransferId || '',
        }));
        // Flashnet settles instantly (no status polling), so record history here.
        recordSwapHistory(quote, 'completed', result?.outboundTransferId || '', undefined, undefined, received, result?.providerOrder);
        dispatch(setExecuting(false));
        // Keep the modal open and show a success screen (Flashnet settles
        // instantly — no status polling — so this is the only confirmation).
        setSwapSuccess({
          fromAmount: quote.from_amount,
          fromTicker: quote.from_asset,
          toAmount: quote.to_amount,
          toTicker: quote.to_asset,
          toLabel,
          toEstimated: !received,
          txid: result?.outboundTransferId || '',
          venue: 'flashnet',
        });
        refreshAfterSwap();
      } else {
        // ── Kaleidoswap execution (3-step: init → taker → execute) ──
        if (!kaleidoClientManager.isInitialized()) {
          throw new Error('KaleidoSwap needs your RGB Lightning node. Connect it in Settings.');
        }
        const client = kaleidoClientManager.getClient();
        const fromAsset = pair ? (pair.base.ticker === quote.from_asset ? pair.base : pair.quote) : null;
        const toAsset = pair ? (pair.base.ticker === quote.to_asset ? pair.base : pair.quote) : null;
        const fromPrecision = resolvePrecision(fromAsset?.precision);
        const toPrecision = resolvePrecision(toAsset?.precision);
        // Prefer the exact integers the maker quoted (stored on the quote); only
        // fall back to re-deriving from the display amount for older quotes that
        // predate the raw fields. The maker encodes these exact values into the
        // swapstring, so they MUST match for validateSwapString to pass.
        const fromAssetId = quote.from_asset_id
          ?? (fromAsset ? getAssetId(fromAsset) : quote.from_asset);
        const toAssetId = quote.to_asset_id
          ?? (toAsset ? getAssetId(toAsset) : quote.to_asset);
        const rawFromAmount = quote.from_amount_raw ?? (isBtcTicker(quote.from_asset)
          ? btcDisplayToSats(quote.from_amount) * MSATS_PER_SAT
          : Math.round(quote.from_amount * Math.pow(10, fromPrecision)));
        const rawToAmount = quote.to_amount_raw ?? (isBtcTicker(quote.to_asset)
          ? btcDisplayToSats(quote.to_amount) * MSATS_PER_SAT
          : Math.round(quote.to_amount * Math.pow(10, toPrecision)));

        // The channels may have changed since the quote: stop before the maker locks anything.
        const shortfall = quoteChannelShortfall(quote, await loadChannelLiquidity(), quoteLegLabel);
        if (shortfall) throw new Error(`Can't swap: ${shortfall}`);
        if (quoteHasExpired(quote.expiry_timestamp)) throw new Error('The quote expired while checking liquidity. Refresh and review again.');

        // Step 1: Init swap. The maker SDK's SwapRequest is a FLAT shape
        // ({ rfq_id, from_asset, from_amount, to_asset, to_amount }) — passing a
        // nested { asset_id, amount, layer } object (as the old `as any` cast
        // did) sent the asset as an object and the amounts as undefined, so the
        // swap never initialised. Mirrors rate-extension's INIT_SWAP route.
        setSwapProgress('init');
        started = true;
        const initResult = await client.maker.initSwap({
          rfq_id: quote.rfq_id,
          from_asset: fromAssetId,
          from_amount: rawFromAmount,
          to_asset: toAssetId,
          to_amount: rawToAmount,
        }) as any;

        const swapstring = initResult?.swapstring || initResult?.swap_string || '';
        const paymentHash = initResult?.payment_hash || '';
        // The maker looks a swap up by payment hash, with the token it issued at init.
        const accessToken: string | undefined = initResult?.access_token || undefined;
        swapString = swapstring;

        // Safety check: verify the maker's swapstring encodes the exact terms we
        // agreed to before whitelisting it on our node. Abort on any mismatch.
        if (!validateSwapString(swapstring, rawFromAmount, fromAssetId, rawToAmount, toAssetId, paymentHash)) {
          throw new Error('Swap verification failed — the returned terms did not match your quote. Aborted for your safety.');
        }

        const execution: SwapExecution = {
          rfq_id: quote.rfq_id,
          swap_string: swapstring,
          status: 'pending',
          created_at: Date.now(),
          updated_at: Date.now(),
        };
        dispatch(setCurrentExecution(execution));

        // Step 2: Taker whitelist
        setSwapProgress('taker');
        await client.rln.whitelistSwap(swapstring);
        dispatch(updateExecutionStatus({ rfq_id: quote.rfq_id, status: 'whitelisted' }));
        followUp = () => startStatusPolling(paymentHash, accessToken, quote, execution);

        // Step 3: Confirm swap
        setSwapProgress('execute');
        const takerPubkey = await client.rln.getTakerPubkey();
        await client.maker.executeSwap({
          swapstring,
          taker_pubkey: takerPubkey,
          payment_hash: paymentHash,
        } as any);

        dispatch(updateExecutionStatus({ rfq_id: quote.rfq_id, status: 'executing' }));
        setSwapProgress('done');

        startStatusPolling(paymentHash, accessToken, quote, execution);
      }
    } catch (error) {
      console.error('Swap execution failed:', error);
      if (followUp) {
        setSwapProgress('done');
        followUp();
        return;
      }
      const copy = describeSwapFailure(error);
      // A failure after Flashnet starts may leave a settled swap or funds to recover.
      if (flashnetSubmitted && flashnetSwapNeedsVerification(error)) {
        setSwapProgress('idle');
        // With the provider's references the app checks this swap again by itself (FlashnetSwapRecovery).
        recordSwapHistory(quote, 'pending', undefined, swapString, error instanceof Error ? error.message : copy.title, undefined,
          (error as { providerOrder?: SwapExecution['provider_order'] } | null)?.providerOrder);
        setSwapFailure({ ...SWAP_UNCONFIRMED_COPY, unconfirmed: true });
        dispatch(setExecuting(false));
        refreshAfterSwap();
        return;
      }
      feedback.error();
      setSwapProgress('idle');
      dispatch(updateExecutionStatus({ rfq_id: quote.rfq_id, status: 'failed', error_message: copy.message }));
      if (started) {
        recordSwapHistory(quote, 'failed', undefined, swapString, error instanceof Error ? error.message : copy.title);
      }
      setSwapFailure(copy);
      dispatch(setExecuting(false));
    } finally {
      executingRef.current = false;
    }
  };

  // `quote` and `execution` are passed in rather than read from swapState: the
  // interval callback would otherwise see the values captured at render time
  // (before setCurrentExecution landed), losing swap_string/txid in history.
  const startStatusPolling = (paymentHash: string, accessToken: string | undefined, quote: SwapQuote, execution: SwapExecution) => {
    const rfqId = quote.rfq_id;
    let pollCount = 0;
    const maxPolls = 20; // × 3s ≈ 1 minute
    let inFlight = false;
    let stopped = false;

    // Single exit path so every outcome clears the interval and the spinner.
    const stop = (interval: ReturnType<typeof setInterval>) => {
      stopped = true;
      clearInterval(interval);
      setPollingInterval(null);
      dispatch(setExecuting(false));
    };
    // No final status: recorded as pending, since the swap may still settle.
    const giveUp = (interval: ReturnType<typeof setInterval>, reason: string) => {
      recordSwapHistory(quote, 'pending', execution.txid, execution.swap_string, reason);
      stop(interval);
      setSwapFailure({ ...SWAP_UNCONFIRMED_COPY, unconfirmed: true });
      refreshAfterSwap();
    };

    const interval = setInterval(async () => {
      if (inFlight || stopped) return;
      inFlight = true;
      try {
        pollCount++;

        const rgbAdapter = protocolManager.getAdapterIfAvailable('RGB_LN');
        if (!rgbAdapter?.isConnected()) {
          console.warn('[SwapScreen] RGB adapter not connected, stopping poll');
          giveUp(interval, 'Lost connection to the RGB Lightning node');
          return;
        }

        let status: any;
        try {
          status = await rgbAdapter.getSwapStatus?.(paymentHash, accessToken);
        } catch {
          // Swap status not available yet
          status = undefined;
        }

        if (stopped) return;
        const swapStatus = status?.status || 'pending';

        if (swapStatus === 'confirmed' || swapStatus === 'completed' || swapStatus === 'failed') {
          const failed = swapStatus === 'failed';
          if (failed) feedback.error();
          else feedback.swap();
          dispatch(updateExecutionStatus({
            rfq_id: rfqId,
            status: failed ? 'failed' : 'completed',
            error_message: failed ? SWAP_FAILED_COPY.message : undefined,
          }));

          // Record an enriched history entry (amounts/tickers from the quote).
          recordSwapHistory(
            quote,
            failed ? 'failed' : 'completed',
            status?.txid ?? execution.txid,
            execution.swap_string,
            failed ? 'The maker reported the swap as failed' : undefined,
          );

          stop(interval);
          if (failed) {
            setSwapFailure(SWAP_FAILED_COPY);
          } else {
            setSwapSuccess({
              fromAmount: quote.from_amount,
              fromTicker: quote.from_asset,
              toAmount: quote.to_amount,
              toTicker: quote.to_asset,
              txid: status?.txid ?? execution.txid,
              venue: quote.venue ?? 'kaleidoswap',
            });
          }
          refreshAfterSwap();
          return;
        }

        // Still pending (or status unavailable): give up after maxPolls.
        if (pollCount >= maxPolls) giveUp(interval, 'Not confirmed within a minute');
      } catch (error) {
        console.warn('Failed to poll swap status:', error);
        if (pollCount >= maxPolls) giveUp(interval, 'Status unavailable');
      } finally {
        inFlight = false;
      }
    }, 3000);

    setPollingInterval(interval);
  };

  const getAssetIcon = (ticker: string, quote = currentQuote) => {
    return <AssetCoin ticker={ticker} network={networkLabelFor(ticker, quote)} size={34} ring={theme.colors.background.tertiary} />;
  };

  // Look up an available asset by ticker (swap state stores tickers, not ids).
  // A swap spends BTC from one account: Spark for Flashnet, the RGB node for
  // KaleidoSwap. The wallet-wide total would let MAX ask for more than that account
  // holds, so BTC shows the balance of the account the pair's venue uses (the larger
  // one when both venues serve it).
  const selectedPairs = filteredPairs.filter(p =>
    [swapState.fromAsset, swapState.toAsset].filter(Boolean).every(t => p.base.ticker === t || p.quote.ticker === t));
  const btcBalanceForSwap = (): number | undefined => {
    const byProtocol = (walletState?.btcBalance as any)?.byProtocol as
      Record<string, { confirmed: number; total: number }> | undefined;
    if (!byProtocol) return undefined;
    const venues = new Set(selectedPairs.map(p => p.venue ?? 'kaleidoswap'));
    // An account on the other network has nothing to spend here.
    const here = (account: 'SPARK' | 'RGB') => (safeReceiveChain(account) ?? swapNetwork) === swapNetwork;
    const sats = [
      ...((venues.size === 0 || venues.has('flashnet')) && here('SPARK') ? [byProtocol.SPARK?.confirmed ?? 0] : []),
      ...((venues.size === 0 || venues.has('kaleidoswap')) && here('RGB') ? [byProtocol.RGB?.total ?? 0] : []),
    ];
    return satsToBtcDisplay(Math.max(0, ...sats));
  };
  const assetByTicker = (ticker: string) => {
    const asset = availableAssets.find(a => a.ticker === ticker);
    const btc = asset && isBtcTicker(ticker) ? btcBalanceForSwap() : undefined;
    return asset && btc !== undefined ? { ...asset, balance: btc } : asset;
  };
  // What the node's channels can send when only the maker serves this pair (Flashnet
  // doesn't use channels), in the display unit; undefined when unknown.
  const makerSendCapacity = (): number | undefined => {
    if (!selectedPairs.length || selectedPairs.some(isFlashnetPair)) return undefined;
    const asset = getPairAsset(selectedPairs[0], swapState.fromAsset);
    if (!asset) return undefined;
    const raw = maxSwapSendRaw({ assetId: getAssetId(asset), ticker: asset.ticker }, liquidity.channels, liquidity.htlcMinMsat);
    if (raw === undefined) return undefined;
    return isBtcTicker(asset.ticker) ? satsToBtcDisplay(Math.floor(raw / MSATS_PER_SAT)) : raw / 10 ** asset.precision;
  };
  // MAX and the input clamp: the balance, capped by channel capacity when it applies.
  const maxSendable = (): number => {
    const balance = assetByTicker(swapState.fromAsset)?.balance ?? 0;
    const cap = makerSendCapacity();
    return capSwapBalance(balance, cap);
  };



  // Maker swaps count as connected only where the build ships them.
  const rgbConnected = makerSwapsOn && (protocolManager.getAdapterIfAvailable('RGB_LN')?.isConnected() ?? false);
  const sparkConnected = protocolManager.getAdapterIfAvailable('SPARK')?.isConnected() ?? false;

  useEffect(() => { void refreshLiquidity(); }, [rgbConnected]);

  // The KaleidoSwap maker URL this wallet trades against, read from its RGB (RLN)
  // network config — the same value initializeWdkProtocols feeds into the maker
  // client. Surfacing it on the create screen lets the user see which provider is
  // serving pairs (and spot a missing/misconfigured maker when a pair like
  // BTC/USD turns up empty).
  const makerProviderUrl = React.useMemo<string | null>(() => {
    const rln: any = walletState?.activeWallet?.networks?.find(
      (n: any) => n.type === 'rln' && n.enabled,
    );
    if (!rln?.config) return null;
    try {
      const cfg = typeof rln.config === 'string' ? JSON.parse(rln.config) : rln.config;
      return cfg?.makerUrl || cfg?.baseUrl || cfg?.url || null;
    } catch {
      return null;
    }
  }, [walletState?.activeWallet]);

  // If the active venue filter points at a disconnected venue, fall back to All.
  useEffect(() => {
    if (venueFilter === 'kaleidoswap' && !rgbConnected) setVenueFilter('all');
    if (venueFilter === 'flashnet' && !sparkConnected) setVenueFilter('all');
  }, [venueFilter, rgbConnected, sparkConnected]);

  const renderVenueFilter = () => {
    // Show All / KaleidoSwap / Flashnet together whenever both venues are active.
    const hasKaleido = rgbConnected || makerV2Routes;
    const hasFlashnet = swapNetwork === 'mainnet' && sparkConnected;
    const venues: Array<{ id: SwapVenueFilter; label: string }> = [
      { id: 'all', label: 'All' },
      ...(hasKaleido ? [{ id: 'kaleidoswap' as const, label: 'KaleidoSwap' }] : []),
      ...(hasFlashnet ? [{ id: 'flashnet' as const, label: 'Flashnet' }] : []),
    ];
    if (venues.length <= 2) return null;

    return (
      <View style={{ flexDirection: 'row', marginBottom: theme.spacing[3], borderRadius: theme.borderRadius.base, backgroundColor: theme.colors.surface.primary, padding: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border.light }}>
        {venues.map(venue => (
          <TouchableOpacity
            key={venue.id}
            accessibilityRole="tab"
            accessibilityLabel={venue.label}
            accessibilityState={{ selected: venueFilter === venue.id }}
            onPress={() => setVenueFilter(venue.id)}
            style={{
              flex: 1, paddingVertical: theme.spacing[2], borderRadius: theme.spacing[2], alignItems: 'center',
              backgroundColor: venueFilter === venue.id ? theme.colors.primary[500] : 'transparent',
            }}
          >
            <Text style={{
              fontSize: theme.typography.fontSize.sm, fontWeight: venueFilter === venue.id ? '600' : '400',
              // Selected tab fills with bright brand green; text.inverse (dark navy)
              // is the readable on-green colour (plain white reads as low-contrast).
              color: venueFilter === venue.id ? theme.colors.text.inverse : theme.colors.text.secondary,
            }}>
              {venue.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    );
  };

  const executableMakerRoutes = useMemo<MakerRoute[]>(
    () => (makerCatalog ? makerRoutesInApp(makerCatalog.routes, swapNetwork, makerCatalog.halted, walletFees.claim) : []),
    [makerCatalog, swapNetwork, walletFees.claim],
  );

  const makerEnds = useMemo(
    () => new Map(executableMakerRoutes.flatMap(r => [makerRouteEnd(r, 'from'), makerRouteEnd(r, 'to')]).map(end => [end.key, end])),
    [executableMakerRoutes],
  );
  const pickedRoute = makerPick ? findMakerRoute(executableMakerRoutes, makerPick.from, makerPick.to) : undefined;
  /** What the route is asked for, whichever side was typed. */
  const makerAmount = useMemo(() => {
    if (!makerTyped.other || !pickedRoute) return makerTyped.text;
    const other = makerRouteSats(makerTyped.text, makerRouteOtherUnit(pickedRoute).decimals);
    const asked = other === null ? null : makerRouteAskedFor(pickedRoute, other);
    return asked === null ? '' : plainAmount(asked, makerRouteUnit(pickedRoute).decimals);
  }, [makerTyped, pickedRoute]);
  // The maker's routes change with the network and the maker: drop a choice that is no longer offered.
  useEffect(() => {
    if (!makerPick) return;
    if (!makerEnds.has(makerPick.from)) { setMakerPick(null); setMakerAmount(''); }
    else if (makerPick.to && !findMakerRoute(executableMakerRoutes, makerPick.from, makerPick.to)) { setMakerPick({ from: makerPick.from }); setMakerAmount(''); }
  }, [makerPick, makerEnds, executableMakerRoutes]);
  /** The maker source that is the asset and network the pair form currently pays with, if any. */
  const makerSourceOfPairAsset = (): string | undefined => {
    const ticker = swapState.fromAsset;
    if (!ticker) return undefined;
    const network = networkLabelFor(ticker)?.toLowerCase();
    return makerRouteSources(executableMakerRoutes).find(end => end.ticker === ticker && end.network.toLowerCase() === network)?.key;
  };
  // With no market pair to trade, the form starts on the maker's routes for the asset already shown.
  useEffect(() => {
    if (makerPick || pairsLoading || tradingPairs.length > 0 || !executableMakerRoutes.length) return;
    const from = makerSourceOfPairAsset() ?? makerRouteSources(executableMakerRoutes)[0]?.key;
    if (!from) return;
    const targets = makerRouteTargets(executableMakerRoutes, from);
    setMakerPick({ from, to: targets.length === 1 ? targets[0].key : undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [makerPick, pairsLoading, tradingPairs.length, executableMakerRoutes, swapState.fromAsset]);

  // Mutinynet is a test network: the switch shows for wallets with an account there,
  // or while it is selected, and stays out of the way of everyone else.
  const showNetworkChoice = swapNetwork !== 'mainnet'
    || (['SPARK', 'RGB', 'ARKADE'] as const).some(account => { const chain = safeReceiveChain(account); return !!chain && chain !== 'mainnet'; });

  // Why there is nothing to swap, when the user can do something about it.
  const renderPairsNotice = () => {
    if (pairsLoading) {
      return <View style={styles.makerInfoRow}>
        <ActivityIndicator size="small" color={theme.colors.primary[500]} />
        <Text style={styles.makerInfoLabel}>Loading swap prices…</Text>
      </View>;
    }
    if (tradingPairs.length > 0 || executableMakerRoutes.length > 0) return null;
    const onPhone = makerSwapsOn && (hasOnchainWallet('mainnet') || hasOnchainWallet('mutinynet'));
    const connecting = makerSwapsOn && !rgbConnected && !sparkConnected && !onPhone && !!startingChain;
    const noAccount = !rgbConnected && !sparkConnected && !onPhone && !connecting;
    if (!connecting && !noAccount && !pairsFailed) return null;
    const message = connecting ? 'Connecting your wallet…' : noAccount
      ? (makerSwapsOn ? 'Swaps need Spark or RGB on this phone. Turn one on in Settings to see prices.' : 'Swaps need a Spark account. Turn it on in Settings to see prices.')
      : 'Swap prices could not be loaded.';
    return <View style={styles.pairsNotice}>
      <Ionicons name={noAccount ? 'link-outline' : 'cloud-offline-outline'} size={18} color={theme.colors.text.secondary} />
      <Text style={styles.pairsNoticeText}>{message}</Text>
      <TouchableOpacity accessibilityRole="button" hitSlop={8} onPress={() => (noAccount ? navigation.navigate('Settings') : void loadTradingPairs(swapNetwork))}>
        <Text style={styles.pairsNoticeAction}>{noAccount ? 'Settings' : 'Try again'}</Text>
      </TouchableOpacity>
    </View>;
  };

  const swapsUnavailable = !pairsLoading && !pairsFailed && !tradingPairs.length && !executableMakerRoutes.length;

  const liquidityShortfall = currentQuote ? quoteChannelShortfall(currentQuote, liquidity, quoteLegLabel) : null;
  const quoteProtocol = currentQuote?.venue === 'flashnet' ? 'SPARK' : 'RGB_LN';
  const outputUsd = currentQuote && swapOutputUsdValue(currentQuote, bitcoinUnit, usdRate,
    adapterChain(quoteProtocol, protocolManager.getAdapterIfAvailable(quoteProtocol)));
  const awaitingQuote = swapState.isQuoteLoading && !hasLiveQuote;
  const providerShortfall = (offer: SwapOffer) => offer.quote ? quoteChannelShortfall(offer.quote, liquidity, quoteLegLabel) : null;
  const recommendedProvider = bestSwapOffer(providerOffers.filter(offer => !providerShortfall(offer)))?.id;

  const renderSwapInterface = () => {
    if (pairsLoading) {
      return (
        <View style={styles.swapContainer}>
          <View style={styles.makerInfoRow}>
            <ActivityIndicator size="small" color={theme.colors.primary[500]} />
            <Text style={styles.makerInfoLabel}>Loading swap prices…</Text>
          </View>
          <View style={[styles.swapInputContainer, { minHeight: 118, justifyContent: 'space-between', opacity: 0.65 }]}>
            <View style={{ width: 64, height: 12, borderRadius: 6, backgroundColor: theme.colors.surface.secondary }} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ width: 120, height: 32, borderRadius: 10, backgroundColor: theme.colors.surface.secondary }} />
              <View style={{ width: 108, height: 40, borderRadius: 20, backgroundColor: theme.colors.surface.secondary }} />
            </View>
            <View style={{ width: 140, height: 12, borderRadius: 6, backgroundColor: theme.colors.surface.secondary }} />
          </View>
          <View style={[styles.swapInputContainer, { minHeight: 118, justifyContent: 'space-between', opacity: 0.65, marginTop: theme.spacing[3] }]}>
            <View style={{ width: 72, height: 12, borderRadius: 6, backgroundColor: theme.colors.surface.secondary }} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ width: 100, height: 32, borderRadius: 10, backgroundColor: theme.colors.surface.secondary }} />
              <View style={{ width: 108, height: 40, borderRadius: 20, backgroundColor: theme.colors.surface.secondary }} />
            </View>
            <View style={{ width: 120, height: 12, borderRadius: 6, backgroundColor: theme.colors.surface.secondary }} />
          </View>
        </View>
      );
    }
    return (
    <View style={styles.swapContainer}>
      {makerApiUnavailable && <Callout tone="warning" title="RGB swaps unavailable with this maker" message="This maker cannot provide RGB Lightning swaps in this version of Rate. Choose another maker in Settings, or use Send and Receive for supported payments." />}
      {renderPairsNotice()}
      {/* Unified venue filter: All · KaleidoSwap · Flashnet whenever both are available. */}
      {renderVenueFilter()}

      {/* KaleidoSwap maker provider — shows which maker is serving pairs so an
          empty pair list (e.g. "No trading pair found for BTC/USD") is debuggable. */}
      {policy.showRouteSelector && rgbConnected && venueFilter !== 'flashnet' && (
        <View style={styles.makerInfoRow}>
          <Ionicons name="server-outline" size={13} color={theme.colors.text.tertiary} />
          <Text style={styles.makerInfoLabel}>Maker</Text>
          <Text style={styles.makerInfoUrl} numberOfLines={1}>
            {makerProviderUrl || 'not configured'}
          </Text>
        </View>
      )}

      {makerPick ? renderMakerRouteForm() : <>
      {/* From Section */}
      <View style={styles.swapInputContainer}>
        <View style={styles.swapInputHeader}>
          <Text style={styles.swapLabel}>You pay</Text>
          {swapState.fromAsset && (
            <View style={styles.presetRow}>
              {([
                { label: '25%', fraction: 0.25 },
                { label: '50%', fraction: 0.5 },
                { label: 'MAX', fraction: 1 },
              ] as const).map((preset) => (
                <TouchableOpacity
                  key={preset.label}
                  accessibilityRole="button"
                  accessibilityLabel={`Set swap amount to ${preset.label}`}
                  style={styles.presetPill}
                  onPress={() => {
                    const fromMeta = assetByTicker(swapState.fromAsset);
                    if (!fromMeta) return;
                    feedback.select?.();
                    const max = maxSendable();
                    if (preset.fraction === 1) {
                      dispatch(setFromAmount(max.toString()));
                      return;
                    }
                    if (max <= 0) return;
                    const precision = isBtcTicker(swapState.fromAsset) && bitcoinUnit === 'sats'
                      ? 0
                      : Math.min(fromMeta.precision ?? 6, 6);
                    const next = Number((max * preset.fraction).toFixed(precision));
                    dispatch(setFromAmount(String(next)));
                  }}
                >
                  <Text style={styles.presetPillText}>{preset.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        <View style={styles.swapInputRow}>
          <TextInput
            value={swapState.fromAmount}
            onChangeText={(text) => {
              // Limit the quote input to the available balance for the selected
              // from-asset/network (same idea as the extension's clamp-to-max) and,
              // for maker swaps, to what the channels can send.
              // Decimal-pad uses a comma in locales such as Italian. Never
              // strip it as a thousands separator and change the spend amount.
              if (!/^\d*(?:[.,]\d*)?$/.test(text)) return;
              const normalized = text.replace(',', '.');
              const max = maxSendable();
              const n = Number(normalized);
              if (max > 0 && Number.isFinite(n) && n > max) {
                // Capped to what the account can actually send: the silent
                // rewrite would leave the user wondering why the number changed.
                dispatch(setFromAmount(String(max)));
                ToastService.getInstance().info(`Capped to your maximum of ${max.toLocaleString('en-US')} ${unitLabelFor(swapState.fromAsset)}.`);
              } else {
                dispatch(setFromAmount(normalized));
              }
            }}
            placeholder="0"
            placeholderTextColor={theme.colors.text.tertiary}
            keyboardType="decimal-pad"
            accessibilityLabel={`Amount to swap in ${unitLabelFor(swapState.fromAsset)}`}
            style={styles.amountInput}
          />
          {renderTokenButton('from')}
        </View>
        {swapState.fromAsset && (
          <Text style={styles.balanceFooter}>
            Available: {formatDisplayAmount(assetByTicker(swapState.fromAsset)?.balance || 0, swapState.fromAsset)} {unitLabelFor(swapState.fromAsset)}
          </Text>
        )}
      </View>

      {/* Direction flip — a card-colored circle sitting in the seam between the
          two cards (mirrors the extension's swap_vert button). */}
      <View style={styles.swapArrowContainer} pointerEvents="box-none">
        <PressableScale
          style={styles.swapArrowButton}
          scaleTo={0.9}
          onPress={() => {
            feedback.tap();
            flipTurns.value = withSpring(flipTurns.value + 1, motion.springSnappy);
            dispatch(swapAssets());
          }}
          accessibilityRole="button"
          accessibilityLabel="Flip swap direction"
        >
          <Animated.View style={flipIconStyle}>
            <Ionicons name="swap-vertical" size={22} color={theme.colors.primary[500]} />
          </Animated.View>
        </PressableScale>
      </View>

      {/* To Section */}
      <View style={styles.swapInputContainer}>
        <View style={styles.swapInputHeader}>
          <Text style={styles.swapLabel}>You receive</Text>
        </View>

        <View style={styles.swapInputRow}>
          {awaitingQuote ? (
            <View style={{ flex: 1, minWidth: 110, height: 48, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={theme.colors.text.secondary} accessibilityLabel="Loading quote" />
            </View>
          ) : (
            <View>
              <Text style={[
                styles.amountText,
                !currentQuote && styles.amountTextPlaceholder
              ]}>
                {currentQuote ? formatDisplayAmount(currentQuote.to_amount, currentQuote.to_asset) : '—'}
                <Text style={styles.amountUnit}> {unitLabelFor(swapState.toAsset)}</Text>
              </Text>
              {typeof outputUsd === 'number' && <Text style={styles.fiatHint}>≈ {formatUsd(outputUsd)}</Text>}
            </View>
          )}

          {renderTokenButton('to')}
        </View>
      </View>

      {hasLiveQuote && currentQuote && <SwapRouteSummary
        provider={currentQuote.venue === 'flashnet' ? 'Flashnet' : 'KaleidoSwap'}
        route={`${networkLabelFor(swapState.fromAsset)} → ${networkLabelFor(swapState.toAsset)}`}
        fee={formatQuoteFee(currentQuote)}
        rate={swapRateLabel(currentQuote, bitcoinUnit)}
        secondsLeft={quoteSecsLeft}
        offerCount={providerOffers.length}
        onCompare={() => setShowProviders(true)}
      />}
      {!hasLiveQuote && providerOffers.some(offer => offer.quote && !quoteHasExpired(offer.quote.expiry_timestamp)) &&
        <Button title="Compare providers" variant="secondary" onPress={() => setShowProviders(true)} />}
      {hasLiveQuote && swapState.isQuoteLoading && <Text style={styles.makerInfoLabel}>Checking more providers…</Text>}
      {!!currentQuote && !hasLiveQuote && !awaitingQuote && <Text style={styles.makerInfoLabel}>Quote expired. Refresh to review.</Text>}

      {!!liquidityShortfall && (
        <Callout tone="warning" title="Not enough channel liquidity" message={liquidityShortfall.charAt(0).toUpperCase() + liquidityShortfall.slice(1)} style={{ marginTop: theme.spacing[3] }} />
      )}

      {/* Main Action Button */}
      <Button
        title={swapsUnavailable ? 'Swaps unavailable' : awaitingQuote ? 'Comparing quotes…' : (hasLiveQuote ? 'Review swap' : Number(swapState.fromAmount) > 0 ? 'Refresh quotes' : 'Enter amount')}
        onPress={() => {
          if (!currentQuote || quoteHasExpired(currentQuote.expiry_timestamp)) { void getQuote(); return; }
          if (liquidityShortfall) return;
          setReviewQuote(currentQuote);
          setPreviousReviewQuote(null);
          setShowConfirmModal(true);
        }}
        disabled={swapsUnavailable || awaitingQuote || (hasLiveQuote && !!liquidityShortfall) || !Number.isFinite(Number(swapState.fromAmount)) || Number(swapState.fromAmount) <= 0}
        loading={awaitingQuote}
        variant="primary"
        fullWidth
        style={styles.getQuoteButton}
        size="lg"
      />
      </>}
    </View>
    );
  };

  /** What this wallet holds at one end of a maker route on this network, in the smallest unit; undefined when it can't say. */
  const heldAt = (end: { ticker: string; network: string }): number | undefined => {
    if (end.ticker !== 'BTC') return end.network === 'RGB' && hasOnchainWallet(swapNetwork) ? tokens.find(t => t.asset_id === preinstalledRgbUsdtContract(swapNetwork))?.balance ?? 0 : undefined;
    const byProtocol = (walletState?.btcBalance as any)?.byProtocol as Record<string, { confirmed?: number } | undefined> | undefined;
    if (end.network === 'Arkade') return safeReceiveChain('ARKADE') === swapNetwork ? byProtocol?.ARKADE?.confirmed : undefined;
    // On-chain bitcoin is the RGB wallet's on this phone; Lightning is the paired node's.
    if (end.network === 'On-chain') return hasOnchainWallet(swapNetwork) ? byProtocol?.RGB?.confirmed : undefined;
    return rgbAccountIsOnDevice() || safeReceiveChain('RGB') !== swapNetwork ? undefined : byProtocol?.RGB?.confirmed;
  };

  /** About how long a route takes to deliver, in minutes; null when there is nothing on chain to wait for. */
  const makerRouteMinutes = (route: MakerRoute): number | null => {
    const waits = route.kind === 'pair' ? 3 : route.action === 'reverse-v2' ? 2 : route.action === 'submarine-v2' ? 1 : 0;
    return waits ? makerMinutes(waits, swapNetwork) : null;
  };
  // Test bitcoin has no price.
  const costText = (sats: number) => `${sats.toLocaleString('en-US')} sats${swapNetwork === 'mainnet' && usdRate ? ` (${formatUsd(sats / 1e8 * usdRate)})` : ''}`;
  const quoteRow = (label: string, value: string, strong = true) => (
    <View style={styles.makerQuoteRow}>
      <Text style={styles.makerQuoteLabel}>{label}</Text>
      <Text style={[styles.makerQuoteValue, !strong && { fontWeight: '400' }]}>{value}</Text>
    </View>
  );

  const heldText = (end: { ticker: string }, held: number) => formatSwapAmount(end.ticker === 'USDT' ? 'USDT-RGB' : 'BTC', held);

  // A maker route in the same two cards. The amount typed is what an on-chain swap pays, or the
  // Lightning side (what a swap into Lightning delivers, one out of it costs); the other card is an estimate.
  const renderMakerRouteForm = () => {
    const route = pickedRoute;
    const asked = route ? makerRouteAmount(route) : null;
    const { unit, decimals } = route ? makerRouteUnit(route) : { unit: 'sats', decimals: 0 };
    const sats = makerRouteSats(makerAmount, decimals);
    const inRange = !!asked && sats !== null && sats >= asked.min && sats <= asked.max;
    const other = route && sats !== null ? makerRouteOtherSide(route, sats) : null;
    const back = route ? findMakerRoute(executableMakerRoutes, route.to, route.from) : undefined;
    const connecting = !!route && startingChain === swapNetwork && !hasOnchainWallet(swapNetwork);
    const blocked = route && !connecting ? makerRouteBlocked(route, swapNetwork) : null;
    const held = route ? heldAt(makerRouteEnd(route, 'from')) : undefined;
    const paying = asked?.side === 'from' ? sats : other?.amount ?? null;
    const from = route ? makerRouteEnd(route, 'from') : undefined;
    // Sending all the bitcoin still has to leave the network's fee for it.
    const sendFee = from?.ticker === 'BTC' && from.network === 'On-chain' ? walletFees.send : 0;
    const spendable = held === undefined ? undefined : Math.max(0, held - sendFee);
    const short = spendable !== undefined && inRange && paying !== null && paying > spendable;
    // The limits of what is paid, whichever side the route is asked for.
    const paid = (n: number) => (!route || asked?.side === 'from' ? n : makerRouteOtherSide(route, n).amount);
    const payLimits = asked ? { min: paid(asked.min), max: paid(asked.max) } : { min: 0, max: 0 };
    const most = spendable !== undefined ? Math.min(spendable, payLimits.max) : 0;
    // The paid amount as typed: the route's own can come to a sat less.
    const payTyped = route && makerTyped.other === (asked?.side === 'to') ? makerRouteSats(makerTyped.text, makerTyped.other ? makerRouteOtherUnit(route).decimals : decimals) : paying;
    const typedMost = most > 0 && payTyped === most;
    const cost = route && sats !== null && inRange ? makerCostSat(route, sats) : null;
    const wait = route ? makerRouteMinutes(route) : null;
    const amountText = (n: number) => `${(n / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: decimals ? 2 : 0 })} ${unit}`;
    // A limit in the amount that was typed.
    const limitText = (n: number) => {
      if (!route || !makerTyped.other) return amountText(n);
      const { amount, unit: otherUnit, decimals: places } = makerRouteOtherSide(route, n);
      return `${amount.toLocaleString('en-US', { maximumFractionDigits: places })} ${otherUnit}`;
    };
    const card = (side: 'from' | 'to') => {
      const isAsked = (asked?.side ?? 'from') === side;
      const typed = isAsked !== makerTyped.other;
      const { unit: sideUnit, decimals: sideDecimals } = route && !isAsked ? makerRouteOtherUnit(route) : { unit, decimals };
      const estimate = isAsked ? sats !== null ? (sats / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: decimals ? 2 : 0, useGrouping: false }) : ''
        : other ? other.amount.toLocaleString('en-US', { maximumFractionDigits: other.decimals, useGrouping: false }) : '';
      return (
        <View style={styles.swapInputContainer}>
          <View style={styles.swapInputHeader}>
            <Text style={styles.swapLabel}>{side === 'from' ? 'You pay' : other && !typed ? 'You receive about' : 'You receive'}{sideUnit === 'sats' ? ', in sats' : ''}</Text>
            {side === 'from' && most > 0 && most >= payLimits.min && (
              <View style={styles.presetRow}>
                {([['25%', 0.25], ['50%', 0.5], ['MAX', 1]] as const).map(([label, part]) => {
                  const amount = part === 1 ? most : Math.floor(most * part);
                  const on = payTyped === amount;
                  return (
                    <PressableScale key={label} scaleTo={0.92} hitSlop={8} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Set swap amount to ${label}`}
                      style={[styles.presetPill, on && { backgroundColor: theme.colors.primary[500], borderColor: theme.colors.primary[500] }]}
                      onPress={() => { feedback.select?.(); countTo(plainAmount(amount, sideDecimals), sideDecimals, (paying ?? 0) / 10 ** sideDecimals, !isAsked); }}>
                      <Text style={[styles.presetPillText, on && { color: theme.colors.text.inverse }]}>{label}</Text>
                    </PressableScale>
                  );
                })}
              </View>
            )}
          </View>
          <View style={styles.swapInputRow}>
            <View style={styles.amountField}>
              {!typed && !!estimate && <Text style={styles.amountUnit}>≈</Text>}
              <TextInput
                value={typed ? (side === 'from' ? countingAmount : null) ?? makerTyped.text : estimate}
                onChangeText={text => {
                  stopCounting();
                  const next = sideDecimals ? text.replace(',', '.') : text;
                  if ((sideDecimals ? /^\d*\.?\d{0,6}$/ : /^\d*$/).test(next)) setMakerAmount(next, !isAsked);
                }}
                editable={!!route || side === 'from'}
                placeholder="0"
                placeholderTextColor={theme.colors.text.tertiary}
                keyboardType={sideDecimals ? 'decimal-pad' : 'number-pad'}
                accessibilityLabel={`Amount to ${side === 'from' ? 'pay' : 'receive'} in ${sideUnit}`}
                style={[styles.amountInput, { minWidth: 0 }]}
              />
            </View>
            {renderTokenButton(side)}
          </View>
          {side === 'from' && held !== undefined && (
            <Text style={[styles.balanceFooter, short && { color: theme.colors.warning[500] }]}>
              {short ? `You have ${heldText(from!, held)}. This swap needs about ${heldText(from!, paying! + sendFee)}${sendFee ? ' with network fees' : ''}.`
                : typedMost && sendFee > 0 && most === spendable ? `${sendFee.toLocaleString('en-US')} of your ${held.toLocaleString('en-US')} sats stay aside for network fees`
                : `Available ${heldText(from!, held)}`}
            </Text>
          )}
        </View>
      );
    };
    return (
      <>
        {card('from')}
        <View style={styles.swapArrowContainer} pointerEvents="box-none">
          <PressableScale
            style={[styles.swapArrowButton, !back && { opacity: 0.4 }]}
            scaleTo={0.9}
            disabled={!back}
            onPress={() => { if (!back) return; feedback.tap(); stopCounting(); flipTurns.value = withSpring(flipTurns.value + 1, motion.springSnappy); setMakerPick({ from: back.from, to: back.to }); if (back.kind === 'pair') setMakerAmount(''); }}
            accessibilityRole="button"
            accessibilityState={{ disabled: !back }}
            accessibilityLabel={back ? 'Flip swap direction' : 'This swap has no reverse direction'}
          >
            <Animated.View style={flipIconStyle}><Ionicons name="swap-vertical" size={22} color={theme.colors.primary[500]} /></Animated.View>
          </PressableScale>
        </View>
        {card('to')}

        {cost && !short ? (
          <Animated.View entering={FadeInDown.springify().damping(motion.spring.damping)} style={styles.makerQuote}>
            {quoteRow('Total cost', costText(cost.swap + cost.network + sendFee))}
            {!!wait && quoteRow('Arrives in', `about ${wait} min`)}
          </Animated.View>
        ) : !!asked && sats === null && !blocked && (
          <Text style={styles.makerRange}>
            {spendable !== undefined && most < payLimits.min
              ? `You need at least ${heldText(from!, payLimits.min + sendFee)} for this swap`
              : `You can pay from ${heldText(from!, payLimits.min)} to ${heldText(from!, most || payLimits.max)}`}
          </Text>
        )}
        {!!blocked && <Callout tone="info" message={blocked} style={{ marginTop: theme.spacing[3] }} />}

        <Button
          title={connecting ? 'Connecting your wallet…' : blocked ? 'Open Settings' : !makerPick?.to ? 'Choose what you receive' : sats === null ? 'Enter amount'
            : sats < asked!.min ? `The smallest swap is ${limitText(asked!.min)}` : sats > asked!.max ? `The largest swap is ${limitText(asked!.max)}`
            : short ? `Not enough ${from!.ticker === 'BTC' ? 'bitcoin' : from!.ticker}` : 'Review swap'}
          onPress={() => {
            if (blocked) { navigation.navigate('Settings'); return; }
            if (!route || sats === null || !inRange || short) return;
            if (route.action === 'send-arkade') {
              const url = makerCatalog?.url ?? kaleidoswapMakerUrl(swapNetwork, getPayOptions().makerUrl) ?? resolveDefaultMakerV2Url(swapNetwork);
              navigation.navigate('Send', { makerNetwork: swapNetwork, makerUrl: url ?? undefined });
              return;
            }
            setMakerExecError(null);
            setMakerDone(null);
            setMakerPrepared(null);
            setMakerPair(null);
            Keyboard.dismiss();
            setMakerReviewOpen(true);
          }}
          disabled={connecting || (!blocked && (!inRange || short))}
          variant="primary"
          fullWidth
          style={styles.getQuoteButton}
          size="lg"
        />

      </>
    );
  };

  const networkLabelFor = (ticker: string, quote = currentQuote) => {
    const selected = quote && quotePairs.current.get(quote);
    const network = getAssetNetwork(selected ? [selected] : filteredPairs, ticker);
    // Maker BTC on this phone is the RGB on-chain wallet, not a Lightning channel.
    if (network === 'LN' && typeof rgbAccountIsOnDevice === 'function' && rgbAccountIsOnDevice()) return 'On-chain';
    return ({ Spark: 'Spark', LN: 'Lightning', 'RGB-LN': 'RGB Lightning' } as const)[network];
  };

  const renderTokenButton = (side: 'from' | 'to') => {
    const makerEnd = makerPick ? makerEnds.get((side === 'from' ? makerPick.from : makerPick.to) ?? '') : undefined;
    const ticker = makerPick ? makerEnd?.ticker ?? '' : side === 'from' ? swapState.fromAsset : swapState.toAsset;
    const network = makerPick ? makerEnd?.network ?? '' : ticker ? networkLabelFor(ticker) : '';
    return (
      <PressableScale
        style={[styles.assetSelectorToken, !ticker && styles.assetSelectorTokenEmpty]}
        onPress={() => { feedback.tap(); setShowAssetPicker(side); }}
        accessibilityRole="button"
        accessibilityLabel={ticker ? `${side === 'from' ? 'Paying with' : 'Receiving'} ${ticker}. Change asset` : `Choose the asset you ${side === 'from' ? 'pay with' : 'receive'}`}
      >
        {ticker ? (
          <Animated.View key={`${ticker}:${network}`} entering={FadeIn} style={styles.assetSelectorTokenBody}>
            <AssetCoin ticker={ticker} network={network} size={34} ring={theme.colors.background.tertiary} />
            <View>
              <Text style={styles.assetSelectorTokenText}>{ticker}</Text>
              <Text style={styles.assetSelectorTokenNetwork}>{network}</Text>
            </View>
          </Animated.View>
        ) : pairsLoading && tradingPairs.length === 0 && !executableMakerRoutes.length ? (
          <ActivityIndicator size="small" color={theme.colors.text.inverse} accessibilityLabel="Loading assets" />
        ) : (
          <Text style={styles.selectAssetTokenText}>Choose asset</Text>
        )}
        <Ionicons name="chevron-down" size={16} color={ticker ? theme.colors.text.secondary : theme.colors.text.inverse} />
      </PressableScale>
    );
  };

  const renderAssetPicker = () => {
    const side = showAssetPicker;
    // Restrict choices to what's actually tradable: destinations must pair with
    // the current source; sources are any ticker present in a loaded pair. Falls
    // back to the full asset list before pairs have loaded.
    const tickers = side === 'to'
      ? tradableTickers(filteredPairs, swapState.fromAsset)
      : allTickers(filteredPairs);
    // With a maker route chosen, what you receive is one of that source's destinations.
    const pickerAssets = side === 'to' && makerPick ? [] : tickers.map(t => assetByTicker(t)).filter((a): a is Asset => !!a);
    const other = side === 'from' ? swapState.toAsset : swapState.fromAsset;
    // The maker's destinations for what is being paid: the chosen route's source, or the pair asset when it is one.
    const makerFromKey = makerPick?.from ?? makerSourceOfPairAsset();
    const makerAssets = !makerSwapsOn || venueFilter === 'flashnet' ? []
      : side === 'from'
        ? makerRouteSources(executableMakerRoutes).map(end => {
          const held = heldAt(end);
          return {
            asset_id: `maker:${end.key}`, ticker: end.ticker, name: end.name, network: end.network, precision: 0, balance: held ?? 0,
            balanceLabel: held === undefined ? ''
              : heldText(end, held),
          };
        })
        : makerFromKey
          ? makerRouteTargets(executableMakerRoutes, makerFromKey).map(end => {
            const held = heldAt(end);
            return {
              asset_id: `maker:${end.key}`, ticker: end.ticker, name: end.name, network: end.network, precision: 0,
              balanceLabel: held === undefined ? '' : heldText(end, held),
            };
          })
          : [];
    return (
      <SwapAssetSheet
        visible={!!side}
        onClose={() => setShowAssetPicker(null)}
        title={side === 'to' ? 'What do you want?' : 'What do you pay with?'}
        selectedId={makerPick
          ? `maker:${side === 'from' ? makerPick.from : makerPick.to}`
          : pickerAssets.find(a => a.ticker === (side === 'from' ? swapState.fromAsset : swapState.toAsset))?.asset_id}
        options={[...pickerAssets.map(asset => ({
          id: asset.asset_id, ticker: asset.ticker, name: asset.name, network: networkLabelFor(asset.ticker),
          balance: `${formatDisplayAmount(asset.balance, asset.ticker)} ${unitLabelFor(asset.ticker)}`,
        })), ...makerAssets.map(end => ({ id: end.asset_id, ticker: end.ticker, name: end.name, network: end.network, balance: end.balanceLabel }))]}
        onSelect={id => {
          feedback.select?.();
          setShowAssetPicker(null);
          stopCounting();
          if (id.startsWith('maker:')) {
            const key = id.slice('maker:'.length);
            if (side === 'to') {
              if (!makerFromKey) return;
              // What is paid stays; what was to be received is another asset now.
              const next = findMakerRoute(executableMakerRoutes, makerFromKey, key);
              const askedSide = pickedRoute && makerRouteAmount(pickedRoute).side;
              const paidTyped = !askedSide || (askedSide === 'from') !== makerTyped.other;
              if (next && paidTyped) setMakerAmount(makerTyped.text, makerRouteAmount(next).side !== 'from');
              else if (key !== makerPick?.to) setMakerAmount('');
              setMakerPick({ from: makerFromKey, to: key });
              return;
            }
            // A source with one destination needs no second choice.
            const targets = makerRouteTargets(executableMakerRoutes, key);
            const keep = makerPick?.to && targets.some(t => t.key === makerPick.to) ? makerPick.to : undefined;
            if (key !== makerPick?.from) setMakerAmount('');
            setMakerPick({ from: key, to: targets.length === 1 ? targets[0].key : keep });
            return;
          }
          setMakerPick(null);
          // Swap state identifies assets by TICKER (matches findPair / the quote logic).
          // Picking the other side's asset flips the pair instead of making it X → X.
          const asset = pickerAssets.find(a => a.asset_id === id);
          if (!asset) return;
          if (asset.ticker === other) dispatch(swapAssets());
          else if (side === 'from') dispatch(setFromAsset(asset.ticker));
          else dispatch(setToAsset(asset.ticker));
        }}
      />
    );
  };

  const renderProgressSteps = () => {
    const pair = reviewQuote ? quotePairs.current.get(reviewQuote) : undefined;
    const flash = pair ? isFlashnetPair(pair) : false;
    const steps = flash
      ? [{ key: 'execute', label: 'Executing swap' }, { key: 'done', label: 'Completed' }]
      : [
          { key: 'init', label: 'Requesting swap' },
          { key: 'taker', label: 'Preparing channels' },
          { key: 'execute', label: 'Swapping' },
          { key: 'done', label: 'Waiting for confirmation' },
        ];
    const order = ['idle', 'init', 'taker', 'execute', 'done'];
    const currentIdx = order.indexOf(swapProgress);
    return (
      <View style={styles.progressSteps}>
        {steps.map((s, i) => {
          const stepIdx = order.indexOf(s.key);
          const done = currentIdx > stepIdx;
          const active = swapProgress === s.key;
          return (
            <View key={s.key} style={styles.progressStepRow}>
              <View style={[
                styles.progressDot,
                done && styles.progressDotDone,
                active && styles.progressDotActive,
              ]}>
                {done ? (
                  <Ionicons name="checkmark" size={14} color={theme.colors.text.inverse} />
                ) : active ? (
                  <ActivityIndicator size="small" color={theme.colors.text.inverse} />
                ) : (
                  <Text style={styles.progressDotNum}>{i + 1}</Text>
                )}
              </View>
              <Text style={[styles.progressStepLabel, (done || active) && { color: theme.colors.text.primary }]}>
                {s.label}
              </Text>
            </View>
          );
        })}
      </View>
    );
  };

  const finishSwap = () => {
    setSwapSuccess(null);
    setShowConfirmModal(false);
    setSwapProgress('idle');
    dispatch(resetSwap());
  };

  const makerUrlNow = () => makerCatalog?.url ?? kaleidoswapMakerUrl(swapNetwork, getPayOptions().makerUrl) ?? resolveDefaultMakerV2Url(swapNetwork);

  // A swap into Lightning is agreed when its review opens: only the maker knows if it can reach this
  // account, and the user has to know before confirming. Nothing is paid.
  const checkedRoute = makerReviewOpen && pickedRoute?.action === 'submarine-v2' ? pickedRoute : null;
  const checkedSats = checkedRoute ? makerRouteSats(makerAmount, makerRouteUnit(checkedRoute).decimals) : null;
  useEffect(() => {
    setMakerCheck(null);
    const makerUrl = makerUrlNow();
    if (!checkedRoute || !checkedSats || !makerUrl) return;
    let closed = false;
    setMakerCheck('asking');
    setMakerPrepared(null);
    setMakerExecError(null);
    prepareMakerSwap({ route: checkedRoute, sats: checkedSats, network: swapNetwork, makerUrl }).then(
      swap => { if (!closed) { setMakerPrepared(swap); setMakerCheck(null); } },
      error => { if (!closed) { setMakerExecError(error instanceof Error ? error.message : 'This swap is not available right now.'); setMakerCheck('refused'); } },
    );
    return () => { closed = true; };
    // A price refresh behind the open review must not agree a second swap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkedRoute?.id, checkedSats, swapNetwork, makerCheckTry]);

  const makerSwaps = useMakerSwaps(swapNetwork, makerSwapsOn, () => refreshAfterSwap());

  const tracked = makerSwaps.swaps.find(swap => swap.id === trackedSwap);
  const closeMakerSheet = () => {
    if (makerExecuting) return;
    setMakerReviewOpen(false);
    setTrackedSwap(null);
    setMakerExecError(null);
    setMakerPrepared(null);
    setMakerPair(null);
    if (makerDone) {
      setMakerDone(null);
      setMakerAmount('');
    }
  };

  // Leave the failure view; the amount and pair stay for another go.
  const closeFailure = () => {
    setSwapFailure(null);
    setShowConfirmModal(false);
    setSwapProgress('idle');
    dispatch(setCurrentExecution(null));
    dispatch(clearError());
  };

  // Retry with a fresh quote: the failed one is spent or stale.
  const retrySwap = () => {
    setSwapFailure(null);
    setSwapProgress('idle');
    dispatch(setCurrentExecution(null));
    setReviewRefreshing(true);
    void getQuote(fresh => {
      setReviewRefreshing(false);
      if (fresh) {
        setReviewQuote(fresh);
        setPreviousReviewQuote(null);
      } else setShowConfirmModal(false);
    });
  };

  const renderConfirmBody = () => {
    // Failure screen: what happened in plain words, and a way to try again.
    if (swapFailure) {
      return (
        <View>
          <View style={{ alignItems: 'center', paddingVertical: theme.spacing[2] }}>
            <Animated.View entering={ZoomIn.springify().damping(motion.springSnappy.damping)}
              style={[styles.progressDot, styles.successDot, swapFailure.unconfirmed ? styles.progressDotPending : styles.progressDotFailed]}>
              <Ionicons name={swapFailure.unconfirmed ? 'time-outline' : 'close'} size={32} color={theme.colors.text.inverse} />
            </Animated.View>
            <Text style={styles.confirmTitle}>{swapFailure.title}</Text>
            <Text style={{ color: theme.colors.text.secondary, marginTop: theme.spacing[1.5], textAlign: 'center' }}>
              {swapFailure.message}
            </Text>
            <ExplainButton style={{ marginTop: theme.spacing[3] }}
              subject={{ type: 'error', context: 'swap', title: swapFailure.title, message: swapFailure.message }} />
          </View>
          <View style={[styles.confirmActions, { marginTop: theme.spacing[4] }]}>
            <Button title="Done" variant="secondary" onPress={closeFailure} style={styles.confirmActionButton} />
            {swapFailure.unconfirmed ? (
              // The first swap may still settle: no new swap from here.
              <Button title="View Activity" variant="primary" style={styles.confirmActionButton}
                onPress={() => { closeFailure(); navigation.navigate('Dashboard', { screen: 'Activity' }); }} />
            ) : (
              <Button title="Try again" variant="primary" onPress={retrySwap} style={styles.confirmActionButton} />
            )}
          </View>
        </View>
      );
    }

    // Success screen — shown for both venues once a swap settles.
    if (swapSuccess) {
      const network = (ticker: string) => (swapSuccess.venue === 'flashnet' ? 'Spark' : isBtcTicker(ticker) ? 'Lightning' : 'RGB Lightning');
      const paid: SwapSide = { ticker: swapSuccess.fromTicker, network: network(swapSuccess.fromTicker), text: quoteLegLabel(swapSuccess.fromAmount, swapSuccess.fromTicker) };
      const received: SwapSide = {
        ticker: swapSuccess.toTicker, network: network(swapSuccess.toTicker),
        text: `${swapSuccess.toEstimated ? '≈ ' : ''}${swapSuccess.toLabel ?? quoteLegLabel(swapSuccess.toAmount, swapSuccess.toTicker)}`,
      };
      return (
        <View>
          <View style={{ gap: theme.spacing[2] }}>
            <SwapCompleted pay={paid} receive={received} />
            <SwapSides pay={paid} receive={received} done />
            {!!swapSuccess.txid && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2], marginTop: theme.spacing[2] }}>
                <Text selectable style={{ color: theme.colors.text.tertiary, fontSize: theme.typography.fontSize.xs, fontFamily: 'monospace' }}>
                  {swapSuccess.txid.substring(0, 18)}…
                </Text>
                <CopyButton value={swapSuccess.txid} />
              </View>
            )}
          </View>
          <Button title="View in Activity" variant="secondary" fullWidth style={{ marginTop: theme.spacing[4] }} onPress={() => { finishSwap(); navigation.navigate('Dashboard', { screen: 'Activity' }); }} />
          <Button title="Done" variant="primary" fullWidth style={{ marginTop: theme.spacing[2] }} onPress={finishSwap} />
        </View>
      );
    }

    if (!reviewQuote) return null;

    // currentQuote stores tickers (see from_asset: fromTicker in loadQuote).
    const fromTicker = reviewQuote.from_asset;
    const toTicker = reviewQuote.to_asset;

    const isFlashnet = reviewQuote.venue === 'flashnet';
    const pair = quotePairs.current.get(reviewQuote);
    const toPrecision = pair ? (pair.base.ticker === toTicker ? pair.base.precision : pair.quote.precision) : 8;
    const rawOut = reviewQuote.to_amount_raw ?? (isBtcTicker(toTicker)
      ? btcDisplayToSats(reviewQuote.to_amount) : Math.round(reviewQuote.to_amount * 10 ** toPrecision));
    const validOutput = Number.isSafeInteger(rawOut) && rawOut > 0;
    const minRaw = isFlashnet && validOutput ? minimumSwapOutput(rawOut, DEFAULT_FLASHNET_SLIPPAGE_BPS) : rawOut;
    const minDisplay = !isFlashnet ? reviewQuote.to_amount : isBtcTicker(toTicker) ? satsToBtcDisplay(minRaw) : minRaw / 10 ** toPrecision;
    const expired = quoteHasExpired(reviewQuote.expiry_timestamp);
    const reviewShortfall = quoteChannelShortfall(reviewQuote, liquidity, quoteLegLabel);
    const reviewIdentity = JSON.stringify([reviewQuote.rfq_id, reviewQuote.expiry_timestamp, reviewQuote.from_asset_id,
      reviewQuote.from_amount_raw, reviewQuote.to_asset_id, reviewQuote.to_amount_raw, reviewQuote.fee_amount]);

    return (
      <View>
        {swapState.error && <Text style={styles.quoteChangeNotice}>{swapState.error}</Text>}

        {/* What leaves and what arrives, the two numbers that matter, at the top. */}
        <View style={styles.reviewHero}>
          <View style={styles.reviewLeg}>
            {getAssetIcon(fromTicker, reviewQuote)}
            <View style={{ flex: 1 }}>
              <Text style={styles.reviewLegLabel}>You pay</Text>
              <AmountText style={styles.reviewLegAmount}>{formatDisplayAmount(reviewQuote.from_amount, fromTicker)} {unitLabelFor(fromTicker)}</AmountText>
              <Text style={styles.reviewLegLabel}>{networkLabelFor(fromTicker, reviewQuote)}</Text>
            </View>
          </View>
          <View style={styles.reviewArrow}><Ionicons name="arrow-down" size={16} color={theme.colors.text.secondary} /></View>
          <View style={styles.reviewLeg}>
            {getAssetIcon(toTicker, reviewQuote)}
            <View style={{ flex: 1 }}>
              <Text style={styles.reviewLegLabel}>You receive</Text>
              <AmountText style={[styles.reviewLegAmount, { color: theme.colors.primary[500] }]}>{formatDisplayAmount(reviewQuote.to_amount, toTicker)} {unitLabelFor(toTicker)}</AmountText>
              <Text style={styles.reviewLegLabel}>{networkLabelFor(toTicker, reviewQuote)}</Text>
            </View>
          </View>
        </View>

        {swapState.isExecuting ? (
          <View style={{ gap: theme.spacing[3], paddingVertical: theme.spacing[2] }}>
            <FlowVisual
              kind="swap"
              state="active"
              size={116}
              fromNetwork={isBtcTicker(fromTicker) ? 'btc' : isFlashnet ? 'spark' : 'rgb'}
              toNetwork={isBtcTicker(toTicker) ? 'btc' : isFlashnet ? 'spark' : 'rgb'}
            />
            {renderProgressSteps()}
          </View>
        ) : (
        <ScrollView style={{ maxHeight: Math.min(360, screenHeight * 0.4) }} contentContainerStyle={styles.confirmDetails}>
          {previousReviewQuote && (previousReviewQuote.to_amount !== reviewQuote.to_amount || previousReviewQuote.fee_amount !== reviewQuote.fee_amount) && (
            <Text style={styles.quoteChangeNotice} accessibilityLiveRegion="polite">
              Quote updated: {formatDisplayAmount(previousReviewQuote.to_amount, toTicker)} → {formatDisplayAmount(reviewQuote.to_amount, toTicker)} {unitLabelFor(toTicker)}. Fee: {formatQuoteFee(previousReviewQuote)} → {formatQuoteFee(reviewQuote)}. Review these changes before confirming.
            </Text>
          )}
          {pair && <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Provider</Text>
            <Text style={styles.confirmValue}>{swapProviderName(pair)} · {isFlashnetPair(pair) ? 'Spark' : 'RGB Lightning node'}</Text>
          </View>}
          <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Rate</Text>
            <Text style={styles.confirmValue}>
              {swapRateLabel(reviewQuote, bitcoinUnit)}
            </Text>
          </View>
          <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Fee</Text>
            <Text style={styles.confirmValue}>
              {formatQuoteFee(reviewQuote)}
            </Text>
          </View>
          <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Minimum received</Text>
            <Text style={styles.confirmValue}>{validOutput ? `${formatDisplayAmount(minDisplay, toTicker)} ${unitLabelFor(toTicker)}` : 'Unavailable'}</Text>
          </View>
          <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Slippage tolerance</Text>
            <Text style={styles.confirmValue}>{isFlashnet ? `${DEFAULT_FLASHNET_SLIPPAGE_BPS / 100}%` : 'Fixed quote'}</Text>
          </View>
          <View style={styles.confirmRow}>
            <Text style={styles.confirmLabel}>Quote expires</Text>
            <Text style={[styles.confirmValue, expired && { color: theme.colors.warning[500] }]}>{expired ? 'Expired — refresh to continue' : `In ${quoteSecsLeft ?? Math.ceil((reviewQuote.expiry_timestamp - Date.now()) / 1000)}s`}</Text>
          </View>
        </ScrollView>
        )}

          <View style={[styles.confirmActions, { flexDirection: 'column' }]}>
            {!!reviewShortfall && !swapState.isExecuting && <Callout tone="warning" title="Not enough channel liquidity" message={reviewShortfall} />}
            {expired && !swapState.isExecuting ? (
              <Button
                title={reviewRefreshing ? 'Refreshing quote…' : 'Refresh quote'}
                variant="primary"
                onPress={refreshReviewQuote}
                loading={reviewRefreshing}
                disabled={reviewRefreshing}
                fullWidth
              />
            ) : (
              <HoldToConfirm
                label={`Swap ${formatDisplayAmount(reviewQuote.to_amount, toTicker)} ${unitLabelFor(toTicker)}`}
                confirmationKey={reviewIdentity}
                loading={swapState.isExecuting || reviewRefreshing}
                disabled={!reviewCurrent || !validOutput || !!reviewShortfall}
                onConfirm={executeSwap}
              />
            )}
          </View>
      </View>
    );
  };

  const renderConfirmModal = () => (
    <Sheet
      visible={!!swapSuccess || !!swapFailure || (showConfirmModal && (reviewCurrent || swapState.isExecuting))}
      title={swapSuccess || swapFailure ? undefined : swapState.isExecuting ? 'Swapping…' : 'Review swap'}
      onClose={() => {
        // A running swap can't be walked away from mid-step; the sheet stays until it settles.
        if (swapState.isExecuting) return;
        if (swapSuccess) finishSwap();
        else if (swapFailure) closeFailure();
        else closeReview();
      }}
    >
      {renderConfirmBody()}
    </Sheet>
  );

  return (
    <View style={styles.container}>
      <MainHeader
        title="Swap"
        onBack={() => navigation.goBack()}
        rightAction={!showNetworkChoice ? undefined :
          <TouchableOpacity
            style={styles.networkPill}
            accessibilityRole="button"
            accessibilityLabel={`Swap network: ${swapNetwork === 'mainnet' ? 'Mainnet' : 'Mutinynet'}`}
            onPress={() => {
              feedback.tap();
              setShowNetworkPicker(true);
            }}
          >
            <View
              style={[
                styles.networkDot,
                { backgroundColor: swapNetwork === 'mainnet' ? theme.colors.success[500] : theme.colors.warning[500] },
              ]}
            />
            <Text style={styles.networkPillText}>
              {swapNetwork === 'mainnet' ? 'Mainnet' : 'Mutinynet'}
            </Text>
            <Ionicons name="chevron-down" size={14} color={theme.colors.text.secondary} />
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={false} tintColor={theme.colors.primary[500]} onRefresh={() => { void loadTradingPairs(swapNetwork, makerPick); void refreshOnchainBitcoin(true); }} />}
      >
        {swapState.error && (
          <Card style={styles.errorCard}>
            <View style={styles.errorContent}>
              <Ionicons name="warning-outline" size={20} color={theme.colors.error[500]} />
              <Text style={styles.errorText}>{swapState.error}</Text>
              <TouchableOpacity onPress={() => dispatch(clearError())}>
                <Ionicons name="close" size={20} color={theme.colors.error[500]} />
              </TouchableOpacity>
            </View>
          </Card>
        )}

        {renderSwapInterface()}
        <MakerSwapList swaps={makerSwaps.swaps} onOpen={id => { feedback.tap(); setTrackedSwap(id); }} />
      </ScrollView>

      {renderAssetPicker()}
      {renderConfirmModal()}
      <Sheet
        visible={!!tracked || (makerReviewOpen && !!pickedRoute)}
        title={tracked ? 'Your swap' : makerDone ? undefined : makerExecuting ? 'Starting your swap…' : 'Review swap'}
        onClose={closeMakerSheet}
      >
        {tracked ? <SwapStatus swap={tracked} onDone={closeMakerSheet} onLeave={() => { closeMakerSheet(); navigation.goBack(); }} /> : pickedRoute && (() => {
          const { unit, decimals } = makerRouteUnit(pickedRoute);
          const sats = makerRouteSats(makerAmount, decimals);
          const onchainPair = pickedRoute.kind === 'pair';
          const other = sats !== null ? makerRouteOtherSide(pickedRoute, sats) : null;
          const asked = makerRouteAmount(pickedRoute);
          const agreed = makerPrepared ? makerSwapOtherSats(makerPrepared) : null;
          const typedText = `${((sats ?? 0) / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: decimals })} ${unit}`;
          const otherText = agreed !== null ? `${agreed.toLocaleString('en-US')} sats`
            : other ? `≈ ${other.amount.toLocaleString('en-US', { maximumFractionDigits: other.decimals })} ${other.unit}` : '—';
          const payText = makerPair ? formatSwapAmount(makerPair.into.asset, makerPair.into.amount) : asked.side === 'from' ? typedText : otherText;
          const receiveText = makerPair ? formatSwapAmount(makerPair.out.asset, swapReceives(makerPair.out)) : asked.side === 'to' ? typedText : otherText;
          const payout = lightningPayoutAccount(swapNetwork);
          const intoLightning = pickedRoute.action === 'submarine-v2';
          const payEnd = makerRouteEnd(pickedRoute, 'from');
          const receiveEnd = makerRouteEnd(pickedRoute, 'to');
          const cost = makerCostSat(pickedRoute, sats ?? 0);
          const sendFee = payEnd.ticker === 'BTC' && payEnd.network === 'On-chain' ? walletFees.send : 0;
          // Agreed terms say what the swap costs; before them, the published price does.
          const makerFees = agreed !== null && sats !== null && intoLightning ? Math.max(0, agreed - sats - cost.swap) : cost.network;
          const networkFees = makerFees + sendFee;
          const paySats = makerPair ? makerPair.into.amount : asked.side === 'from' ? sats : agreed ?? other?.amount ?? null;
          const costSat = cost.swap + networkFees;
          const wait = makerRouteMinutes(pickedRoute);

          if (makerDone) {
            return (
              <View style={{ gap: theme.spacing[3] }}>
                <View style={{ alignItems: 'center', gap: theme.spacing[2], paddingVertical: theme.spacing[2] }}>
                  <View style={[styles.progressDot, makerDone.waiting ? { backgroundColor: theme.colors.warning[500] } : styles.successDot, styles.progressDotDone]}>
                    <Ionicons name={makerDone.waiting ? 'time-outline' : 'checkmark'} size={30} color={theme.colors.text.inverse} />
                  </View>
                  <Text style={styles.confirmTitle}>{makerDone.title}</Text>
                  <Text style={{ color: theme.colors.text.secondary, textAlign: 'center', fontSize: theme.typography.fontSize.sm }}>
                    {makerDone.subtitle}
                  </Text>
                  {!!makerDone.txid && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2] }}>
                      <Text selectable style={{ color: theme.colors.text.tertiary, fontSize: theme.typography.fontSize.xs, fontFamily: 'monospace' }}>
                        {makerDone.txid.slice(0, 18)}…
                      </Text>
                      <CopyButton value={makerDone.txid} />
                    </View>
                  )}
                </View>
                <Button
                  title="Done"
                  variant="primary"
                  fullWidth
                  onPress={() => { closeMakerSheet(); refreshAfterSwap(); }}
                />
              </View>
            );
          }

          const executeMakerInline = async () => {
            if (!sats || makerExecuting || makerCheck) return;
            const makerUrl = makerUrlNow();
            if (!makerUrl) {
              setMakerExecError('KaleidoSwap maker is unavailable on this network right now.');
              return;
            }
            setMakerExecuting(true);
            setMakerExecError(null);
            try {
              if (onchainPair) {
                const pair = makerPair ?? await prepareMakerPair({ route: pickedRoute, amount: sats, makerUrl, costSat });
                if (!makerPair) {
                  setMakerPair(pair);
                  if (makerPairNeedsReview(pair, pickedRoute, sats)) return;
                }
                const payment = await payMakerPair(pair).finally(() => makerSwaps.reload().catch(() => undefined));
                feedback.swap();
                const arriving = formatSwapAmount(pair.out.asset, swapReceives(pair.out));
                setMakerPair(null);
                if (payment.state === 'sent') setTrackedSwap(pair.into.id);
                setMakerDone(payment.state === 'unconfirmed'
                  ? { title: 'Payment not confirmed', subtitle: 'It may have been sent. Follow this swap in Your swaps before starting another.', waiting: true }
                  : { title: 'Swap started', subtitle: `${arriving} arrive after a few confirmations. Keep the app open: it collects them for you.` });
              } else if (pickedRoute.action === 'reverse-v2' || pickedRoute.action === 'submarine-v2') {
                const kept = makerPrepared && !makerSwapTermsOld(makerPrepared) ? makerPrepared : null;
                const swap = kept ?? await prepareMakerSwap({ route: pickedRoute, sats, network: swapNetwork, makerUrl });
                if (!kept) {
                  setMakerPrepared(swap);
                  if (makerSwapNeedsReview(swap, agreed ?? other?.amount ?? 0)) return;
                }
                const payment = await payMakerSwap(swap.id, swapNetwork).finally(() => makerSwaps.reload().catch(() => undefined));
                feedback.swap();
                setMakerPrepared(null);
                if (payment.state === 'sent') setTrackedSwap(swap.id);
                setMakerDone(payment.state === 'unconfirmed'
                  ? { title: 'Payment not confirmed', subtitle: 'It may have been sent. Follow this swap in Your swaps before starting another.', waiting: true }
                  : { title: 'Swap started', subtitle: intoLightning
                    ? `${receiveText} arrive in ${payout} after the transaction confirms.`
                    : 'Your bitcoin arrives after a few confirmations. Keep the app open: it collects it for you.' });
              } else if (pickedRoute.action === 'receive-arkade') {
                const opts = arkadeReceiveOptions();
                if (!opts) throw new Error('Connect Arkade on this network before receiving into Arkade.');
                if (!protocolManager.getAdapterIfAvailable('SPARK')?.isConnected?.()) throw new Error('Connect Spark to pay for this swap. Nothing was paid.');
                const rec = await createArkadeLightningReceive({ ...opts, providerId: 'kaleidoswap' }, sats);
                const spark: any = protocolManager.getAdapterIfAvailable('SPARK');
                await spark.payInvoice({ invoice: rec.invoice });
                feedback.swap();
                setMakerDone({
                  title: 'Swap submitted',
                  subtitle: `${payText} → ${receiveText} into Arkade via KaleidoSwap.`,
                  txid: rec.rfqId,
                });
              }
            } catch (e: any) {
              feedback.error();
              // Nothing was paid. Terms refused here are dropped, so a retry agrees new ones.
              if (!/insufficient|not enough|time limit. Nothing was paid. Try again/i.test(e?.message ?? '')) { setMakerPrepared(null); setMakerPair(null); }
              setMakerExecError(e instanceof Error ? e.message : 'Swap failed. Try again.');
            } finally {
              setMakerExecuting(false);
            }
          };

          return (
            <View style={{ gap: theme.spacing[3] }}>
              {!!makerExecError && <Callout tone="warning" message={makerExecError} />}
              {!!makerPrepared && !makerExecuting && !makerExecError && makerSwapNeedsReview(makerPrepared, other?.amount ?? 0) && (
                <Callout tone="info" message={`The final amount is ${agreed!.toLocaleString('en-US')} sats, not ${(other?.amount ?? 0).toLocaleString('en-US')}. Confirm to continue.`} />
              )}
              <SwapSides
                pay={{ ticker: payEnd.ticker, network: payEnd.network, text: payText }}
                receive={{ ticker: receiveEnd.ticker, network: intoLightning && payout ? payout : receiveEnd.network, text: receiveText }}
              />
              <View style={[styles.makerQuote, { backgroundColor: theme.colors.surface.elevated }]}>
                {quoteRow(`Swap fee, ${pickedRoute.feePercent}%`, `${cost.swap.toLocaleString('en-US')} sats`, false)}
                {networkFees > 0 && quoteRow('Network fees', `${networkFees.toLocaleString('en-US')} sats`, false)}
                {quoteRow('Total cost', costText(costSat))}
                {sendFee > 0 && paySats !== null && quoteRow('Leaves your account', `≈ ${(paySats + sendFee).toLocaleString('en-US')} sats`)}
                {!!wait && quoteRow('Arrives in', `about ${wait} min`)}
                {quoteRow('Provider', 'KaleidoSwap', false)}
              </View>
              {!!makerPair && !makerExecuting && !makerExecError && (
                <Callout tone="info" message={`The final amounts are ${payText} for ${receiveText}. Confirm to continue.`} />
              )}
              {pickedRoute.action !== 'receive-arkade' && (
                <Text style={styles.makerQuoteNote}>
                  {intoLightning || onchainPair
                    ? `If the swap fails, your ${pickedRoute.rawFrom === 'BTC' ? 'bitcoin' : 'USDT'} comes back after a waiting time. The app takes it back when it is open.`
                    : 'If the swap fails, your Lightning payment comes back by itself.'}
                </Text>
              )}
              <View style={{ marginTop: theme.spacing[2] }}>
                {makerCheck === 'refused' ? (
                  <Button title="Check again" variant="secondary" size="lg" fullWidth onPress={() => setMakerCheckTry(n => n + 1)} />
                ) : makerCheck === 'asking' ? (
                  <Button title="Checking with KaleidoSwap…" variant="secondary" size="lg" fullWidth disabled onPress={() => undefined} />
                ) : <HoldToConfirm
                  label={`Swap ${receiveText}`}
                  confirmationKey={`${pickedRoute.id}:${sats}:${makerPrepared?.id ?? makerPair?.into.id ?? ''}`}
                  loading={makerExecuting}
                  disabled={!sats || makerExecuting}
                  onConfirm={executeMakerInline}
                />}
              </View>
            </View>
          );
        })()}
      </Sheet>
      <Sheet
        visible={showNetworkPicker}
        title="Swap network"
        onClose={() => setShowNetworkPicker(false)}
      >
        <View style={{ gap: theme.spacing[2] }}>
          {([
            {
              id: 'mainnet' as const,
              label: 'Mainnet',
              subtitle: 'Flashnet (Spark BTC ↔ USDB) & KaleidoSwap Mainnet',
              dot: theme.colors.success[500],
            },
            {
              id: 'mutinynet' as const,
              label: 'Mutinynet',
              subtitle: 'KaleidoSwap Maker v2 (Lightning, On-chain, RGB, Arkade)',
              dot: theme.colors.warning[500],
            },
          ]).map((opt) => {
            const active = swapNetwork === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  feedback.select?.();
                  setSwapNetwork(opt.id);
                  setShowNetworkPicker(false);
                }}
                style={[styles.networkOption, active && styles.networkOptionActive]}
              >
                <View style={[styles.networkDot, { backgroundColor: opt.dot }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.networkOptionTitle}>{opt.label}</Text>
                  <Text style={styles.networkOptionSubtitle}>{opt.subtitle}</Text>
                </View>
                {active && <Ionicons name="checkmark-circle" size={20} color={theme.colors.primary[500]} />}
              </TouchableOpacity>
            );
          })}
        </View>
      </Sheet>
      <ProviderSheet visible={showProviders} selectedId={selectedProvider.current} onClose={() => setShowProviders(false)}
        options={providerOffers.map(o => ({ id: o.id, name: swapProviderName(o.pair), account: policy.showNetworks ? (isFlashnetPair(o.pair) ? 'Spark' : 'RGB Lightning node') : undefined,
          amountLabel: 'You receive', amount: o.quote ? `${formatDisplayAmount(o.quote.to_amount, o.quote.to_asset)} ${unitLabelFor(o.quote.to_asset)}` : 'Unavailable',
          detail: o.quote ? `Fee ${formatQuoteFee(o.quote)}` : '',
          unavailable: o.unavailable ?? providerShortfall(o) ?? undefined, expiresAt: o.quote?.expiry_timestamp, recommended: recommendedProvider === o.id }))}
        onSelect={id => {
          const chosen = providerOffers.find(o => o.id === id);
          if (!chosen?.quote || quoteContexts.current.get(chosen.quote) !== quoteContext || quoteHasExpired(chosen.quote.expiry_timestamp)) return;
          selectedProvider.current = id;
          dispatch(clearError());
          dispatch(setCurrentQuote(chosen.quote));
        }} />
    </View>
  );
}

/** A whole amount of smallest units as it would be typed. */
const plainAmount = (n: number, decimals: number) => String(decimals ? Number((n / 10 ** decimals).toFixed(decimals)) : n);

const createStyles = (theme: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  quoteChangeNotice: { color: theme.colors.warning[500], fontSize: theme.typography.fontSize.sm, lineHeight: 20, marginBottom: theme.spacing[3] },
  container: {
    flex: 1,
    backgroundColor: theme.colors.background.primary,
  },

  scrollView: {
    flex: 1,
  },

  helpButton: {
    // Mirrors MainHeader's `iconBtn` so the two header controls are one shape.
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.surface.secondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border.light,
    alignItems: 'center',
    justifyContent: 'center',
  },

  networkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[1.5],
    height: 34,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface.secondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border.medium,
  },

  networkDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  networkPillText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
    letterSpacing: 0.4,
  },

  networkOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
    padding: theme.spacing[3.5],
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface.primary,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
  },

  networkOptionActive: {
    borderColor: theme.colors.primary[500],
  },

  networkOptionTitle: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.text.primary,
  },

  networkOptionSubtitle: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },

  makerQuote: {
    marginTop: theme.spacing[3],
    padding: theme.spacing[4],
    gap: theme.spacing[2.5],
    borderRadius: theme.borderRadius['2xl'],
    backgroundColor: theme.colors.surface.primary,
  },
  makerRange: {
    marginTop: theme.spacing[2],
    textAlign: 'center',
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },
  makerQuoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
  },
  makerQuoteLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },
  makerQuoteValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.medium,
    color: theme.colors.text.primary,
  },
  makerQuoteNote: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.tertiary,
  },

  scrollContent: {
    paddingHorizontal: theme.spacing[5],
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[6],
  },

  errorCard: {
    marginBottom: theme.spacing[4],
    backgroundColor: theme.colors.error[50],
    borderWidth: 1,
    // error[100] is the dark-theme translucent red tint; [200] is a light-theme
    // value that reads as a bright pink border on the dark canvas.
    borderColor: theme.colors.error[100],
  },

  errorContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
    padding: theme.spacing[3],
  },

  errorText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    // error[700] is a light-theme dark red; error[500] is the on-dark readable red.
    color: theme.colors.error[500],
  },

  swapContainer: {
    gap: theme.spacing[2],
  },

  makerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.background.secondary,
  },
  pairsNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
    padding: theme.spacing[3],
    marginBottom: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface.primary,
  },
  pairsNoticeText: {
    flex: 1,
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },
  pairsNoticeAction: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.primary[500],
  },
  makerInfoLabel: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.text.tertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  makerInfoUrl: {
    flex: 1,
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.secondary,
  },

  swapInputContainer: {
    backgroundColor: theme.colors.surface.primary,
    borderRadius: theme.borderRadius['2xl'],
    padding: theme.spacing[4],
  },

  swapInputHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing[3],
  },

  swapLabel: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },

  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[1.5],
  },

  presetPill: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1.5],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface.secondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border.medium,
  },

  presetPillText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },

  balanceFooter: {
    marginTop: theme.spacing[2],
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.secondary,
  },

  maxButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    flexShrink: 1,
    flexWrap: 'wrap',
    gap: theme.spacing[2],
  },

  maxButtonText: {
    fontSize: theme.typography.fontSize.xs,
    fontWeight: '700',
    // primary[600] is a light-theme dark green; primary[500] is the on-dark accent.
    color: theme.colors.primary[500],
    backgroundColor: theme.colors.primary[50],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.sm,
  },

  balanceText: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.tertiary,
  },

  swapInputRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
  },

  amountInputWrapper: {
    flex: 1,
    marginBottom: 0,
  },

  amountField: {
    flex: 1,
    minWidth: 110,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[1],
  },
  amountInput: {
    flex: 1,
    minWidth: 110,
    fontSize: 28,
    fontWeight: '600',
    color: theme.colors.text.primary,
    paddingHorizontal: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    height: 48,
  },

  amountText: {
    flex: 1,
    minWidth: 110,
    fontSize: 28,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  amountUnit: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.text.secondary,
  },
  fiatHint: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.tertiary,
    marginTop: 2,
  },

  amountTextPlaceholder: {
    color: theme.colors.text.tertiary,
  },

  assetSelectorToken: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.background.tertiary,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    paddingVertical: theme.spacing[1.5],
    paddingLeft: theme.spacing[1.5],
    paddingRight: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    gap: theme.spacing[2],
    minHeight: 44,
  },

  assetSelectorTokenEmpty: {
    backgroundColor: theme.colors.primary[500],
    borderColor: theme.colors.primary[500],
    paddingLeft: theme.spacing[4],
  },

  assetSelectorTokenBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
  },
  assetSelectorTokenNetwork: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.text.tertiary,
  },

  assetSelectorTokenText: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },

  selectAssetTokenText: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '600',
    color: theme.colors.text.inverse,
  },

  // In-flow, centered in the seam between the two cards (overlapping both via
  // negative margins) so it always sits at the true divider — no fragile %.
  swapArrowContainer: {
    alignSelf: 'center',
    marginTop: -18,
    marginBottom: -18,
    zIndex: 10,
  },

  swapArrowButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.surface.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.md,
  },

  quoteInfoContainer: {
    padding: theme.spacing[4],
    backgroundColor: theme.colors.primary[50],
    borderRadius: theme.borderRadius.xl,
    gap: theme.spacing[2],
  },

  quoteInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  quoteInfoLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },

  quoteInfoValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },

  getQuoteButton: {
    marginTop: theme.spacing[2],
  },

  // Status Styles
  statusCard: {
    padding: theme.spacing[4],
    borderRadius: theme.borderRadius['2xl'],
  },

  statusTitle: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: theme.spacing[3],
  },

  statusContent: {
    marginBottom: theme.spacing[4],
  },

  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing[2],
  },

  statusLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },

  statusValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },

  statusProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    marginTop: theme.spacing[3],
    backgroundColor: theme.colors.primary[50],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
  },

  statusProgressText: {
    fontSize: theme.typography.fontSize.sm,
    // primary[700] is a light-theme dark green; primary[500] reads on dark.
    color: theme.colors.primary[500],
    fontWeight: '500',
  },

  newSwapButton: {
    marginTop: theme.spacing[2],
  },


  successDot: { width: 56, height: 56, borderRadius: theme.borderRadius.full, marginBottom: theme.spacing[3] },

  reviewHero: {
    backgroundColor: theme.colors.background.secondary,
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    padding: theme.spacing[4],
    marginBottom: theme.spacing[4],
  },

  reviewLeg: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[3] },

  reviewLegLabel: { fontSize: theme.typography.fontSize.xs, color: theme.colors.text.tertiary },

  reviewLegAmount: { fontSize: theme.typography.fontSize.xl, fontWeight: '700', color: theme.colors.text.primary },

  reviewArrow: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface.primary,
    borderWidth: 1,
    borderColor: theme.colors.border.light,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: theme.spacing[1.5],
    marginLeft: 0,
  },


  confirmTitle: {
    fontSize: theme.typography.fontSize.xl,
    fontWeight: '700',
    color: theme.colors.text.primary,
    textAlign: 'center',
    marginBottom: theme.spacing[5],
  },

  confirmDetails: {
    marginBottom: theme.spacing[5],
  },

  confirmRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.light,
  },

  confirmLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.text.secondary,
  },

  confirmValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },

  confirmActions: {
    flexDirection: 'row',
    gap: theme.spacing[3],
  },

  confirmActionButton: {
    flex: 1,
  },

  expiryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },

  expiryText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '600',
    color: theme.colors.primary[500],
  },

  progressSteps: {
    gap: theme.spacing[4],
    marginVertical: theme.spacing[5],
  },

  progressStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
  },

  progressDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: theme.colors.surface.tertiary,
    borderWidth: 1,
    borderColor: theme.colors.border.medium,
    alignItems: 'center',
    justifyContent: 'center',
  },

  progressDotActive: {
    backgroundColor: theme.colors.primary[500],
    borderColor: theme.colors.primary[500],
  },

  progressDotDone: {
    backgroundColor: theme.colors.success[500],
    borderColor: theme.colors.success[500],
  },

  progressDotFailed: {
    backgroundColor: theme.colors.error[500],
    borderColor: theme.colors.error[500],
  },

  progressDotPending: {
    backgroundColor: theme.colors.warning[500],
    borderColor: theme.colors.warning[500],
  },

  progressDotNum: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: '700',
    color: theme.colors.text.tertiary,
  },

  progressStepLabel: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: '500',
    color: theme.colors.text.tertiary,
  },
});
