import { makerSendOffers, makerRoot, loadMakerCatalog } from '../services/makerRoutes';
import { arkadeReceiveOptions } from '../services/kaleidoPay/connect';
import { rgbAmountUnits } from '../utils/rgb-amount';
import { STATUS_POLL_LIMIT_MS, paymentPollingRemaining, awaitingOnchainConfirmation, ESTIMATED_FEE_LABEL, feeLabel, paymentPresentation } from '../utils/payment-presentation';
import { checkOnchainConfirmation } from '../services/kaleidoPay/onchainConfirmation';
import { PaymentOutcome } from '../components/payments/PaymentOutcome';
import { PaymentRecordMenu } from '../components/payments/PaymentRecordMenu';
import type { RgbInvoiceDisplay } from '../utils/rgb-invoice-display';
// screens/SendScreen.tsx
//
// The one way to pay. Whatever is entered (Lightning invoice or address, BOLT12
// offer, bitcoin address, Spark, Ark or RGB invoice) is decoded into a
// payment request; every connected account then offers its ways to pay it, directly
// or through a swap provider, priced the same way. The user reviews the total and
// pays; the payment journal keeps an unresolved payment from being paid twice.
// An EVM or Solana address opens the cross-chain send (USDC/USDT from Spark).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, View, Text, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, KeyboardAvoidingView, Platform, Clipboard, Share } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import { ScreenHeader } from '../components/ScreenHeader';
import { Button } from '../components/Button';
import { Callout } from '../components/Callout';
import { PressableScale } from '../components/PressableScale';
import { HoldToConfirm } from '../components/HoldToConfirm';
import { AmountText } from '../components/AmountText';
import { ProviderSheet } from '../components/payments/ProviderSheet';
import { NetworkIcon } from '../components/NetworkIcon';
import { AssetIcon } from '../components/AssetIcon';
import { AmountEditorModal } from '../components/AmountEditorModal';
import PaymentSuccessOverlay from '../components/PaymentSuccessOverlay';
import { FlowVisual, resolvePaymentVisual } from '../components/FlowVisual';
import { SendDestinationsHint } from '../components/payments/SendDestinationsHint';
import { CrossChainSendPanel } from '../components/payments/CrossChainSendPanel';
import { detectCrossChainAddress } from '../utils/crosschain';
import { isUnresolved, unwrapCrossChainUri } from '../utils/crosschain-send';
import { loadCrossChainSession } from '../services/crosschainSend';
import NostrContactsSelector from '../components/NostrContactsSelector';
import { contactKeyFor, recordContactEvent, removeContactEvent, updateContactEventStatus } from '../services/contactHistory';
import { confirmRemovePayment } from '../components/payments/confirmRemovePayment';
import { useAppTheme } from '../theme/ThemeProvider';
import { motion, protocolTint } from '../theme';
import { feedback } from '../utils/feedback';
import { groupOffersByAccount, offerAccount, railOf, PAY_ACCOUNT_NAME, type PayAccountId } from '../utils/send-accounts';
import type { Contact } from '../store/slices/contactsSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { loadBtcBalance } from '../store/slices/walletSlice';
import { useFiatRates } from '../hooks/useFiatRates';
import { useForegroundClock } from '../hooks/useForegroundClock';
import { formatBitcoinAmount, formatSatoshisToUSD } from '../utils/bitcoinUnits';
import {
  KALEIDOPAY_DEMO, decodeTarget, prepareKaleidoPay, railLabel, previewInput, quotePaymentOffers, quoteSpend, formatSpend,
  bestOffer, executePaymentOffer, checkPaymentStatus, paymentAccountNetwork, PaymentNotSentError,
} from '../services/kaleidoPay';
import type { PayTarget, Preview, PaymentOffer, RequestAsset } from '../services/kaleidoPay';
import { usePayAccounts, inspectRgbRequest, prepareRgbRequest, prepareSparkTokenRequest, sendableSparkTokens, receiveAccountChain } from '../services/kaleidoPay/connect';
import type { SparkToken } from '../services/kaleidoPay/sparkPay';
import type { RgbRequestAsset } from '../services/kaleidoPay/connect';
import { rgbL1FeeOptions, setRgbL1FeeSpeed, setRgbSlotApproval, type RgbFeeSpeed } from '../services/kaleidoPay/rgbL1Pay';
import { SegmentedTabs } from '../components/SegmentedTabs';
import { loadPaymentAttempt, beginPaymentAttempt, savePaymentAttempt, updatePaymentAttempt, unresolvedAttempt, dismissPaymentAttempt } from '../services/kaleidoPay/attempts';
import type { PaymentAttempt } from '../services/kaleidoPay/attempts';
import { ActionableError } from '../components/ActionableError';
import { useFeature } from '../hooks/useFeature';

interface Props { navigation: any; route: any }
interface ReviewedPrice { offerId: string; assetId: string; total: number; networkFee: number; label: string }

// Re-checks of an unresolved payment: quick at first, then every 15 s, for at most 10 minutes.
const STATUS_POLL_DELAYS_MS = [3_000, 5_000, 10_000, 15_000];

/** How long before a price expires the review starts counting down. */
const PRICE_WARNING_MS = 15_000;
// RGB on this phone pays on-chain from these accounts, at a speed chosen in the review.
const RGB_ONCHAIN_SOURCES = new Set(['rgb-btc', 'rgb-asset']);
const SPEED_LABEL: Record<RgbFeeSpeed, string> = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };

const KIND_LABEL: Record<PayTarget['kind'], string> = {
  bolt11: 'Lightning invoice', lnurl: 'Lightning address', offer: 'Lightning offer', bitcoin: 'Bitcoin address',
  spark: 'Spark address', ark: 'Ark address', rgb: 'RGB invoice',
};

function decodeQuietly(text: string): { target?: PayTarget; error?: string } {
  if (!text.trim()) return {};
  try { return { target: decodeTarget(text) }; } catch (e) { return { error: e instanceof Error ? e.message : 'Not payable' }; }
}

function sendRecovery(message: string) {
  if (/\binvoice (?:has )?expired\b/i.test(message)) return 'replace-invoice';
  if (/different network|none of your connected accounts|no connected account|account disconnected|connect your RGB wallet|turn on RGB in Settings/i.test(message)) return 'settings';
  return null;
}

export default function SendScreen({ navigation, route }: Props) {
  const socialOn = useFeature('social');
  const t = useAppTheme();
  const dispatch = useAppDispatch();
  const bitcoinUnit = useAppSelector(s => s.settings.bitcoinUnit);
  const preferredCurrency = useAppSelector(s => s.settings?.currency || 'USD');
  const walletId = useAppSelector(s => s.wallet.activeWallet?.id);
  const rates = useFiatRates();
  usePayAccounts(walletId);
  // Bark is an Advanced account: Lite shows it only when it holds funds.
  const advanced = useAppSelector(s => s.settings.disclosureLevel) !== 'lite';
  const byProtocol = useAppSelector(s => s.wallet.btcBalance?.byProtocol);
  const balancesSat = useMemo(() => {
    const out: Partial<Record<PayAccountId, number>> = {};
    // Adapters expose spendable funds as confirmed; total includes locked/pending funds.
    for (const k of ['SPARK', 'ARKADE', 'BARK', 'RGB'] as PayAccountId[]) { const b = byProtocol?.[k]; if (b) out[k] = b.confirmed; }
    return out;
  }, [byProtocol]);
  const balancesKnown = Object.keys(balancesSat).length > 0;
  const anySpendable = useMemo(() => Object.values(balancesSat).some(v => (v ?? 0) > 0), [balancesSat]);
  // An empty wallet cannot pay a bitcoin request: say so instead of asking for an amount.
  const emptyWallet = balancesKnown && !anySpendable;
  const contacts = useAppSelector(s => s.contacts?.contacts);
  const recentContacts = useMemo(() => (contacts ?? [])
    .filter(c => c.lightning_address || c.node_pubkey)
    .sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || b.updated_at - a.updated_at)
    .slice(0, 8), [contacts]);

  const [input, setInput] = useState<string>(route.params?.prefilledAddress ?? route.params?.address ?? '');
  const [clipboardHint, setClipboardHint] = useState<{ text: string; title: string; icon: string } | null>(null);
  useEffect(() => {
    const initial = route.params?.prefilledAddress ?? route.params?.address ?? '';
    if (initial.trim()) return;
    let active = true;
    void Promise.resolve(Clipboard?.getString?.())
      .then((raw) => {
        if (!active || !raw) return;
        const trimmed = raw.trim();
        if (!trimmed || trimmed.length > 2048) return;
        const decoded = decodeQuietly(trimmed);
        if (decoded.target) {
          const kind = decoded.target.kind;
          const icon = ({ bolt11: 'lightning', lnurl: 'lightning', offer: 'lightning', bitcoin: 'onchain', spark: 'spark', ark: 'arkade', rgb: 'rgb' } as Record<string, string>)[kind] ?? 'spark';
          setClipboardHint({ text: trimmed, title: KIND_LABEL[kind], icon });
          return;
        }
        const cc = detectCrossChainAddress(unwrapCrossChainUri(trimmed));
        if (cc) {
          setClipboardHint({ text: trimmed, title: `${cc.family.toUpperCase()} address`, icon: cc.family === 'solana' ? 'solana' : 'ethereum' });
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [route.params?.prefilledAddress, route.params?.address]);
  const [contactName, setContactName] = useState<string | undefined>(route.params?.contactName);
  const [amountSat, setAmountSat] = useState<number | undefined>(undefined);
  const [assetAmount, setAssetAmount] = useState('');
  const [rgbChoices, setRgbChoices] = useState<RgbRequestAsset[]>([]);
  const [rgbReading, setRgbReading] = useState(false);
  const [rgbBitcoin, setRgbBitcoin] = useState<number>();
  // As the wallet decoded it, kept with its invoice so it can't describe another one.
  const [rgbDecoded, setRgbDecoded] = useState<{ invoice: string; display?: RgbInvoiceDisplay }>();
  const [rgbInspection, setRgbInspection] = useState(0);
  const [rgbAsset, setRgbAsset] = useState<RgbRequestAsset | null>(null);
  // A Spark address can be paid in bitcoin or in a Spark token the wallet holds (e.g. USDB).
  const [sparkTokenList, setSparkTokenList] = useState<SparkToken[]>([]);
  const [sparkToken, setSparkToken] = useState<SparkToken | null>(null);
  const [moreQuotes, setMoreQuotes] = useState(false);
  const [showAmountEditor, setShowAmountEditor] = useState(false);
  // One amount editor everywhere: bitcoin, a Spark token or an RGB asset.
  const [amountEditorFor, setAmountEditorFor] = useState<'btc' | 'spark' | 'rgb'>('btc');
  const [showContacts, setShowContacts] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [offers, setOffers] = useState<PaymentOffer[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [showProviders, setShowProviders] = useState(false);
  const [error, setError] = useState('');
  const [receiptExpanded, setReceiptExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reviewedPrice, setReviewedPrice] = useState<ReviewedPrice | null>(null);
  const [offerRevision, setOfferRevision] = useState(0);
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(null);
  const [statusTimedOut, setStatusTimedOut] = useState(false);
  const [nextCheckAt, setNextCheckAt] = useState<number>();
  const [showInvoice, setShowInvoice] = useState(false);
  const [statusChecking, setStatusChecking] = useState(false);
  const [journalReady, setJournalReady] = useState(false);
  const [journalUnreadable, setJournalUnreadable] = useState(false);
  const [feeSpeed, setFeeSpeed] = useState<RgbFeeSpeed>('normal');
  const now = useForegroundClock(offers.some(o => !!o.quote) && !attempt);
  const revision = useRef(0);
  const paying = useRef(false);
  const checking = useRef(false);
  const autoRefreshes = useRef(0);
  const requestId = useRef(Crypto.randomUUID());
  // The payment this screen sent: only its completion gets the celebration,
  // receipts reopened from Activity do not celebrate a second time.
  const sentId = useRef<string | null>(null);
  const celebratedId = useRef<string | null>(null);
  const [celebrateAttempt, setCelebrateAttempt] = useState<PaymentAttempt | null>(null);

  const { target, error: decodeError } = useMemo(() => decodeQuietly(input), [input]);
  // One payment spends from one account on the target's network. Never mix
  // Signet/Mutinynet balances into a Mainnet send's Max ceiling (or vice versa).
  const targetNetwork = preview?.request.network
    ?? (target && 'network' in target ? (target as { network?: string }).network : undefined)
    ?? (target?.kind === 'lnurl' ? 'mainnet' : undefined);
  const spendableSummary = useMemo(() => {
    let bestSats = 0;
    let bestAccount: PayAccountId | null = null;
    let bestChain: string | undefined;
    for (const k of ['SPARK', 'ARKADE', 'BARK', 'RGB'] as PayAccountId[]) {
      const confirmed = balancesSat[k];
      if (confirmed === undefined) continue;
      const chain = receiveAccountChain?.(k);
      if (targetNetwork && chain && chain !== targetNetwork) continue;
      if (confirmed >= bestSats) {
        bestSats = confirmed;
        bestAccount = k;
        bestChain = chain ?? targetNetwork;
      }
    }
    const chainLabel = bestChain
      ? bestChain === 'mainnet'
        ? 'Mainnet'
        : bestChain === 'signet'
          ? 'Signet'
          : bestChain.charAt(0).toUpperCase() + bestChain.slice(1)
      : undefined;
    const sourceLabel = bestAccount
      ? `${PAY_ACCOUNT_NAME[bestAccount]}${chainLabel ? ` · ${chainLabel}` : ''}`
      : chainLabel;
    return { maxSats: bestSats, sourceLabel };
  }, [balancesSat, targetNetwork]);
  const totalSpendable = spendableSummary.maxSats;
  // People-first: while typing, matching contacts autocomplete above everything else.
  const matchingContacts = useMemo(() => {
    const q = input.trim().toLowerCase();
    if (!q || target) return [];
    return (contacts ?? [])
      .filter(c => c.lightning_address || c.node_pubkey)
      .filter(c => c.name.toLowerCase().includes(q) || c.lightning_address?.toLowerCase().includes(q) || c.node_pubkey?.toLowerCase().includes(q))
      .slice(0, 4);
  }, [contacts, input, target]);
  // Only what the wallet's own decoding rejects can be an address on another chain.
  const crossChain = useMemo(() => (target ? null : detectCrossChainAddress(unwrapCrossChainUri(input))), [target, input]);
  const fixedSat = target?.amountSat;
  const formatSats = (sats: number) => `${formatBitcoinAmount(sats, bitcoinUnit)} ${bitcoinUnit}`;
  const displaySpend: typeof formatSpend = (value, asset) => asset.id === 'BTC' && asset.ticker === 'sats' ? formatSats(value) : formatSpend(value, asset);
  const usd = rates.usd;

  // Prefilled from a scan, a contact, an asset page or chat.
  useEffect(() => {
    const p = route.params ?? {};
    if (p.prefilledAddress || p.address) setInput(p.prefilledAddress || p.address);
    if (p.contactName) setContactName(p.contactName);
    if (Number.isSafeInteger(p.prefilledAmountSat) && p.prefilledAmountSat > 0) {
      setAmountSat(p.prefilledAmountSat);
    } else if (p.prefilledAmount) {
      const n = Number(p.prefilledAmount);
      if (Number.isFinite(n) && n > 0) setAmountSat(bitcoinUnit === 'BTC' ? Math.round(n * 1e8) : Math.round(n));
    }
  }, [route.params]);

  // Anything that changes the request discards the reviewed quotes.
  useEffect(() => {
    revision.current++;
    autoRefreshes.current = 0;
    setPreview(null); setOffers([]); setSelectedId(undefined); setError(''); setBusy(false); setReviewedPrice(null);
  }, [walletId, input, amountSat, assetAmount, sparkToken, rgbAsset?.id]);
  useEffect(() => { setRgbAsset(null); setAssetAmount(''); setSparkToken(null); }, [input]);
  useEffect(() => {
    let active = true;
    setRgbChoices([]); setRgbBitcoin(undefined); setRgbDecoded(undefined);
    if (target?.kind !== 'rgb') { setRgbReading(false); return; }
    setError('');
    setRgbReading(true);
    void inspectRgbRequest(target.rgbInvoice!).then(result => {
      if (active) { setRgbDecoded({ invoice: target.rgbInvoice!, display: result.display }); setRgbAsset(result.asset); setRgbChoices(result.choices); setRgbBitcoin(result.bitcoinAvailable); if (!result.asset && !result.choices.length) setError('No spendable RGB assets in the connected wallet.'); }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setRgbReading(false); });
    return () => { active = false; };
  }, [input, rgbInspection]);
  // Start the slow setup (wallet syncs, server keys) as soon as Send opens, not on Continue.
  useEffect(() => { void prepareKaleidoPay(); }, []);
  // Each visit starts at the Normal fee speed.
  useEffect(() => { setRgbL1FeeSpeed('normal'); return () => setRgbL1FeeSpeed('normal'); }, []);

  // Only reopen an existing receipt when explicitly selected from Activity.
  useEffect(() => {
    let active = true;
    setJournalReady(false); setJournalUnreadable(false); setAttempt(null);
    if (!walletId) { setJournalReady(true); return; }
    loadPaymentAttempt(walletId, route.params?.paymentAttemptId)
      .then(saved => { if (active) { if (route.params?.resumePayment && saved) setAttempt(saved); setJournalReady(true); } })
      .catch(() => { if (active) { setJournalUnreadable(true); setError('Could not read your previous payment record. Check your wallet activity before paying again.'); } });
    return () => { active = false; revision.current++; };
  }, [walletId, route.params?.resumePayment, route.params?.paymentAttemptId]);
  useEffect(() => () => { revision.current++; }, []);
  // Resume an old cross-chain transfer only when explicitly requested.
  useEffect(() => {
    if (!walletId || !route.params?.resumeCrossChain || route.params?.prefilledAddress || route.params?.address) return;
    let active = true;
    loadCrossChainSession(walletId)
      .then(saved => { if (active && isUnresolved(saved)) setInput(current => current.trim() ? current : saved.recipient); })
      .catch(() => { /* the cross-chain panel reports an unreadable record */ });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletId]);
  // An unresolved payment is re-checked as soon as Send can reach its account, then
  // again with backoff while it stays open, so its outcome shows without a manual check.
  const checkStatusRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {});
  const attemptRef = useRef(attempt);
  useEffect(() => {
    if (!journalReady || (!unresolvedAttempt(attempt) && !awaitingOnchainConfirmation(attempt))) return;
    let active = true;
    const remaining = paymentPollingRemaining(attempt!.createdAt, Date.now(), STATUS_POLL_LIMIT_MS);
    setStatusTimedOut(remaining === 0);
    if (remaining === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + remaining;
    const deadlineTimer = setTimeout(() => {
      if (active) { active = false; clearTimeout(timer); setStatusTimedOut(true); }
    }, remaining);
    const poll = async (round: number) => {
      await checkStatusRef.current(round > 0);
      if (!active) return;
      if (Date.now() >= until) { setStatusTimedOut(true); return; }
      const delay = STATUS_POLL_DELAYS_MS[Math.min(round, STATUS_POLL_DELAYS_MS.length - 1)];
      setNextCheckAt(Date.now() + delay);
      timer = setTimeout(() => void poll(round + 1), delay);
    };
    void prepareKaleidoPay().then(() => { if (active) void poll(0); }).catch(() => { if (active) void poll(0); });
    return () => { active = false; clearTimeout(timer); clearTimeout(deadlineTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt?.id, attempt?.status, attempt?.dismissedAt, attempt?.onchainConfirmed, journalReady]);

  const selected = offers.find(o => o.id === selectedId);
  const quote = selected?.quote;
  const feeOptions = selected && RGB_ONCHAIN_SOURCES.has(selected.route.sourceId)
    ? rgbL1FeeOptions(selected.route.sourceId === 'rgb-asset' ? 'asset' : 'bitcoin') : null;
  const zeroRgbFeeBalance = selected?.route.sourceId === 'rgb-asset' && rgbBitcoin === 0
    && (quote?.feeSat ?? 0) > 0 && !!feeOptions;
  const spend = quote ? quoteSpend(quote) : null;
  const total = spend ? displaySpend(spend.total, spend.asset) : '';
  const expired = !!quote && quote.expiresAt * 1000 <= now;
  const invoiceExpiresAt = preview?.code.kind === 'bolt11' && !preview.code.lnurl ? preview.code.invoiceExpiresAt : undefined;
  const invoiceExpired = invoiceExpiresAt !== undefined && invoiceExpiresAt <= now;

  const networkFee = quote && selected?.route.sourceId === 'rgb-asset' ? quote.feeSat ?? 0 : 0;
  const currentPrice: ReviewedPrice | null = selected && spend ? {
    offerId: selected.id, assetId: spend.asset.id, total: spend.total, networkFee,
    label: networkFee > 0 ? `${total} + ${formatSats(networkFee)}` : total,
  } : null;
  const priceChanged = !!currentPrice && reviewedPrice?.offerId === currentPrice.offerId
    && (currentPrice.assetId !== reviewedPrice.assetId || currentPrice.total > reviewedPrice.total || currentPrice.networkFee > reviewedPrice.networkFee);
  const latestOffer = useRef({ selected, preview, walletId });
  const mounted = useRef(true);
  useLayoutEffect(() => { latestOffer.current = { selected, preview, walletId }; }, [selected, preview, walletId]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Remember the terms shown for this route, including before an automatic refresh.
  useEffect(() => {
    if (!currentPrice || priceChanged || (reviewedPrice?.offerId === currentPrice.offerId
      && reviewedPrice.assetId === currentPrice.assetId && reviewedPrice.total === currentPrice.total
      && reviewedPrice.networkFee === currentPrice.networkFee && reviewedPrice.label === currentPrice.label)) return;
    setReviewedPrice(currentPrice);
  }, [currentPrice, priceChanged, reviewedPrice]);

  // The offers this screen shows: hidden accounts (Bark in Lite) are never picked for the user.
  const visibleOffers = useCallback((list: PaymentOffer[]) => {
    const ids = new Set(groupOffersByAccount(list, { advanced, balances: balancesSat }).flatMap(c => c.offers.map(o => o.id)));
    return list.filter(o => ids.has(o.id) || !offerAccount(o));
  }, [advanced, balancesSat]);

  const getOffers = useCallback(async (refresh = false) => {
    if (paying.current) return;
    const current = ++revision.current;
    setBusy(true); setError(''); setMoreQuotes(false);
    try {
      await prepareKaleidoPay();
      if (route.params?.makerNetwork) {
        const options = arkadeReceiveOptions();
        if (!options || options.network !== route.params.makerNetwork || !options.makerUrl || !route.params.makerUrl || makerRoot(options.makerUrl) !== makerRoot(route.params.makerUrl)) throw new Error('The selected maker or Arkade network changed. Reopen Maker routes.');
        const catalog = await loadMakerCatalog(options.makerUrl, options.network);
        if (!catalog.routes.some(r => r.action === 'send-arkade')) throw new Error('This maker route is no longer available.');
      }
      if (current !== revision.current) return;
      let asset: RequestAsset | undefined;
      if (target?.kind === 'rgb') {
        if (refresh) {
          const liveBalance = await inspectRgbRequest(target.rgbInvoice!).then(result => result.bitcoinAvailable, () => undefined);
          if (current !== revision.current) return;
          setRgbBitcoin(liveBalance);
        }
        // The RGB node reads the invoice's asset (and amount, when it has one).
        const decoded = await prepareRgbRequest(target.rgbInvoice!, undefined, rgbAsset?.id);
        if (current !== revision.current) return;
        if (!rgbAsset) setRgbAsset(decoded);
        const units = rgbAmountUnits(assetAmount, decoded.precision);
        if (!decoded.amount && units === undefined) { setError(`Enter how much ${decoded.ticker} to send.`); return; }
        if (rgbAsset?.available !== undefined && (decoded.amount ?? units!) > rgbAsset.available) { setError(`Not enough ${decoded.ticker}. Available: ${formatSpend(rgbAsset.available, rgbAsset)}.`); return; }
        asset = { id: decoded.id, ticker: decoded.ticker, precision: decoded.precision, amount: decoded.amount ?? units! };
      } else if (!sparkToken) {
        prepareSparkTokenRequest(null);
      } else {
        const units = Number(assetAmount.replace(',', '.'));
        const amount = Math.round(units * 10 ** sparkToken.precision);
        if (!(amount > 0)) { setError(`Enter how much ${sparkToken.ticker} to send.`); return; }
        prepareSparkTokenRequest(sparkToken);
        asset = { id: sparkToken.id, ticker: sparkToken.ticker, precision: sparkToken.precision, amount };
      }
      const fresh = await previewInput(input, asset && target?.kind !== 'rgb' ? undefined : fixedSat ?? amountSat, requestId.current, { asset });
      if (current !== revision.current) return;
      if (fresh.plan.status !== 'ready') { setPreview(fresh); setOffers([]); setError(fresh.plan.reason); return; }
      // Show quotes as they arrive: the first payable one ends the wait, slower providers fill in after.
      let picked = refresh;
      const show = (list: PaymentOffer[], done: boolean) => {
        if (current !== revision.current) return;
        if (route.params?.makerNetwork) list = makerSendOffers(list, route.params.makerNetwork);
        setPreview(fresh); setOffers(list); setOfferRevision(current);
        if (done && route.params?.makerNetwork && !list.length) setError('KaleidoSwap cannot pay this request from Arkade on the selected network.');
        const shown = visibleOffers(list);
        const best = bestOffer(shown.filter(o => o.executable)) ?? shown.find(o => o.executable && o.quote && !o.unavailable);
        // Pick once, the first time something payable shows (or at the end); later quotes never move the selection.
        if (!picked && (best || done)) { picked = true; setSelectedId((best ?? bestOffer(shown))?.id); }
        if (best || done) setBusy(false);
        setMoreQuotes(!done);
      };
      const result = await quotePaymentOffers(fresh, partial => show(partial, false));
      show(result, true);
    } catch (e) {
      if (current === revision.current) setError(e instanceof Error ? e.message : 'Could not get quotes. Please try again.');
    } finally { if (current === revision.current) { setBusy(false); setMoreQuotes(false); } }
  }, [input, fixedSat, amountSat, assetAmount, rgbAsset, sparkToken, target, visibleOffers, route.params?.makerNetwork, route.params?.makerUrl]);

  // Renew expired prices while this review is open. A higher price needs review.
  // After a few failed tries it stops and the manual Refresh button remains.
  useEffect(() => {
    if (!expired || invoiceExpired || busy || !preview || attempt) return;
    if (autoRefreshes.current >= 3) return;
    const timer = setTimeout(() => { autoRefreshes.current += 1; void getOffers(true); }, 400);
    return () => clearTimeout(timer);
  }, [expired, invoiceExpired, busy, preview, attempt, getOffers]);

  // A Spark address can also be paid in the Spark tokens this wallet holds.
  const sparkAddressTarget = target?.kind === 'spark' && fixedSat === undefined;
  useEffect(() => {
    let live = true;
    setSparkTokenList([]);
    if (sparkAddressTarget) void sendableSparkTokens().then(list => { if (live) setSparkTokenList(list); });
    return () => { live = false; };
  }, [sparkAddressTarget, input]);

  // Continue on a request without an amount asks for one, then carries on.
  // (The editor closes right after confirming, so the intent is latched on confirm.)
  const continueAfterAmount = useRef(false);
  const continueNow = useRef(false);
  // A request that arrives whole (scanned, pasted, a contact, another screen)
  // goes straight to review: the quotes load while the user reads the target.
  const autoQuoted = useRef<string | null>(null);
  const lastAmountTarget = useRef<string | null>(null);

  useEffect(() => {
    if (continueNow.current && amountSat) { continueNow.current = false; void getOffers(); }
  }, [amountSat, getOffers]);

  // Auto-quote: when the target is parsed and the request carries its own
  // amount (Lightning invoice, BIP21 with amount), there is nothing to ask —
  // the routes and fees appear immediately.
  useEffect(() => {
    if (!target) {
      if (!input.trim()) lastAmountTarget.current = null;
      return;
    }
    if (busy || preview) return;
    const targetKey = `${target.kind}:${target.raw}`;
    const newTarget = lastAmountTarget.current !== targetKey;
    lastAmountTarget.current = targetKey;
    const hasAmount = fixedSat !== undefined || amountSat !== undefined;
    const isRgbComplete = target.kind === 'rgb' && !!rgbAsset && (rgbAsset?.amount !== undefined || Number(assetAmount) > 0);
    const isComplete = target.kind === 'rgb' ? isRgbComplete : (!sparkToken && hasAmount);
    if (!isComplete) {
      // Prompt once for a new amountless request. A contact can already have
      // opened the editor, so remember the target even when it is visible.
      if (newTarget && target.kind !== 'rgb' && !sparkToken && !hasAmount && !showAmountEditor && !emptyWallet) {
        continueAfterAmount.current = true;
        setAmountEditorFor('btc');
        setShowAmountEditor(true);
      }
      return;
    }
    const key = `${walletId ?? ''}:${target.kind}:${input}:${fixedSat ?? amountSat ?? ''}:${rgbAsset?.id ?? ''}:${sparkToken?.id ?? ''}:${assetAmount}`;
    if (autoQuoted.current === key) return;
    autoQuoted.current = key;
    void getOffers();
  }, [walletId, target, fixedSat, amountSat, rgbAsset, sparkToken, assetAmount, busy, preview, input, showAmountEditor, getOffers, emptyWallet]);

  function review() {
    if (!target) { setError(decodeError ?? 'Paste or scan something to pay.'); return; }
    if (target.kind !== 'rgb' && !sparkToken && fixedSat === undefined && !amountSat) {
      continueAfterAmount.current = true;
      setAmountEditorFor('btc');
      setShowAmountEditor(true);
      return;
    }
    void getOffers();
  }

  function resultCue(status: PaymentAttempt['status']) {
    if (status === 'completed') feedback.send();
    else if (status === 'failed') feedback.error();
  }

  async function pay() {
    const sameWallet = () => mounted.current && latestOffer.current.walletId === walletId;
    const isCurrent = () => sameWallet() && offerRevision === revision.current
      && latestOffer.current.selected === selected && latestOffer.current.preview === preview;
    if (paying.current || busy || !walletId || !journalReady || !preview || !selected || !quote || selected.unavailable
      || quote.expiresAt * 1000 <= Date.now() || (invoiceExpiresAt !== undefined && invoiceExpiresAt <= Date.now())
      || !selected.executable || zeroRgbFeeBalance || priceChanged
      || unresolvedAttempt(attempt) || !isCurrent()) return;
    paying.current = true; setBusy(true); setError('');
    const recipient = preview.request.asset ? formatSpend(preview.request.asset.amount, preview.request.asset) : formatSats(preview.request.amountSat);
    const next: PaymentAttempt = { destinationRail: selected.route.to, network: paymentAccountNetwork(selected.route.sourceId) ?? preview.request.network, recipientName, feeDisplay: spend ? (selected.route.sourceId === 'rgb-asset' ? `~${formatSats(selected.quote?.feeSat ?? 0)}` : displaySpend(spend.fee, spend.asset)) : undefined, accountName: selected.accountName || selected.provider, id: Crypto.randomUUID(), sourceId: selected.route.sourceId, provider: selected.provider, total, recipient, createdAt: Date.now(), status: 'pending' };
    try {
      await beginPaymentAttempt(walletId, next); // No send unless the recovery record is durable.
    } catch {
      if (sameWallet()) {
        setError('Could not start a new payment. Reopen Send to check your previous payment.');
        setJournalReady(false);
      }
      paying.current = false; if (mounted.current) setBusy(false); return;
    }
    if (sameWallet()) { sentId.current = next.id; setAttempt(next); }
    // A payment to a picked contact goes into that contact's history too.
    const toContact = contactName && input.trim() ? { contactKey: contactKeyFor(input), contactName } : null;
    const logForContact = (status: PaymentAttempt['status'], reference?: string) => {
      if (!toContact) return;
      void recordContactEvent(walletId, { id: next.id, ...toContact, direction: 'sent', amount: recipient, status, createdAt: next.createdAt, attemptId: next.id, reference }).catch(() => {});
    };
    logForContact('pending');
    try {
      // The wallet or selected quote can change while the journal is being written.
      if (invoiceExpiresAt !== undefined && invoiceExpiresAt <= Date.now()) {
        throw new PaymentNotSentError('The Lightning invoice has expired. Ask for a fresh invoice.', 'replace-invoice');
      }
      if (!isCurrent() || quote.expiresAt * 1000 <= Date.now()) {
        throw new PaymentNotSentError('The reviewed payment changed or expired. Get a fresh price before paying.', 'retry-price');
      }
      const result = await executePaymentOffer(preview, selected, next.id);
      const updated = { ...next, ...result };
      if (sameWallet()) { setAttempt(updated); resultCue(updated.status); }
      logForContact(updated.status, updated.reference);
      try { await updatePaymentAttempt(walletId, updated); }
      catch { if (sameWallet()) setError('The payment result could not be saved. Keep this receipt; reopening will check the payment again.'); }
    } catch (e) {
      const notSent = e instanceof PaymentNotSentError;
      const detail = notSent ? `${e.message}${/Nothing was sent\.$/.test(e.message) ? '' : ' Nothing was sent.'}` : 'Payment status needs checking. Don’t pay this twice.';
      const updated: PaymentAttempt = { ...next, status: notSent ? 'failed' : 'unknown', detail, ...(notSent ? { notSent: true } : {}), ...(notSent && e.recovery ? { recovery: e.recovery } : {}) };
      if (sameWallet()) { setAttempt(updated); resultCue(updated.status); setError(detail); }
      logForContact(updated.status, updated.reference);
      try { await updatePaymentAttempt(walletId, updated); } catch { /* The durable pending record forces a status check on reopen. */ }
    } finally {
      paying.current = false;
      if (mounted.current) setBusy(false);
      if (sameWallet()) void dispatch(loadBtcBalance());
    }
  }

  async function readPaymentStatus(sourceId: string, id: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        checkPaymentStatus(sourceId, id),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Status check timed out')), 20_000); }),
      ]);
    } finally { clearTimeout(timer); }
  }

  // `quiet`: a background re-check, which neither blocks the screen nor reports its own failure.
  async function checkStatus(quiet = false) {
    if (!attempt || !walletId || paying.current || checking.current) return;
    if (RGB_ONCHAIN_SOURCES.has(attempt.sourceId) && attempt.network && paymentAccountNetwork(attempt.sourceId) !== attempt.network) {
      if (!quiet) setError(`Connect your RGB wallet on ${attempt.network} to verify this payment.`);
      return;
    }
    const lock = quiet ? checking : paying;
    lock.current = true; setStatusChecking(true);
    if (!quiet) { setBusy(true); setError(''); }
    try {
      const providerResult = attempt.status === 'completed' ? attempt : await readPaymentStatus(attempt.sourceId, attempt.id);
      const result = await checkOnchainConfirmation({ ...attempt, ...(attempt.status === 'completed' ? {} : providerResult) });
      // A background result is dropped when nothing changed, or the record changed meanwhile (checked, dismissed).
      if (attemptRef.current !== attempt) return;
      const updated = { ...attempt, ...result, lastCheckedAt: Date.now(), checkFailed: false };
      if (!await updatePaymentAttempt(walletId, updated)) return;
      if (attemptRef.current !== attempt) return;
      setAttempt(updated);
      if (updated.status !== attempt.status) resultCue(updated.status);
      void updateContactEventStatus(walletId, attempt.id, updated.status, updated.reference).catch(() => {});
      if (result.status === 'completed') void dispatch(loadBtcBalance());
    } catch { if (!quiet) setError('Could not update payment status. Check again before making another payment.'); }
    finally { lock.current = false; setStatusChecking(false); if (!quiet) setBusy(false); }
  }
  // A payment sent from this screen celebrates once when it completes.
  useEffect(() => {
    if (!attempt || attempt.status !== 'completed' || attempt.id !== sentId.current || celebratedId.current === attempt.id) return;
    celebratedId.current = attempt.id;
    setCelebrateAttempt(attempt);
  }, [attempt]);

  // An RGB send that lacks a slot for its change asks here, creates it and carries on.
  useEffect(() => {
    setRgbSlotApproval(({ num, size, feeSat }) => new Promise(resolve => {
      if (!mounted.current) { resolve(false); return; }
      Alert.alert(
        'One quick step first',
        `Your wallet sets aside ${formatSats(num * size)} to hold your remaining assets, plus about ${formatSats(feeSat)} in network fees. The sats set aside stay yours. Your transfer is sent right after.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Prepare and send', onPress: () => resolve(true) },
        ],
        { cancelable: false },
      );
    }));
    return () => setRgbSlotApproval(null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  checkStatusRef.current = checkStatus;
  attemptRef.current = attempt;

  function startNewPayment() {
    if (!walletId || paying.current) return;
    Alert.alert(
      'Start a new payment?',
      'Only continue if your wallet activity shows this payment did not go through. If it did, paying again pays twice. A swap that is already under way keeps being completed in the background.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start a new payment', style: 'destructive', onPress: async () => {
          try {
            await dismissPaymentAttempt(walletId, journalUnreadable ? null : attempt);
            attemptRef.current = null; setAttempt(null); setJournalUnreadable(false); setError(''); setJournalReady(true);
          } catch { setError('Could not update the payment record. Try again.'); }
        } },
      ],
    );
  }

  // Pending or needing a check: removes the local record only (Activity, the contact's history).
  function removeFromActivity() {
    const current = attempt;
    if (!walletId || !current || paying.current) return;
    confirmRemovePayment(async () => {
      try {
        await dismissPaymentAttempt(walletId, current);
        void removeContactEvent(walletId, current.id).catch(() => {});
        attemptRef.current = null; setAttempt(null); setError(''); setJournalReady(true);
        if (route.params?.resumePayment && navigation.canGoBack?.()) navigation.goBack();
      } catch { setError('Could not update the payment record. Try again.'); }
    });
  }

  async function paste() {
    try { const text = await Clipboard.getString(); if (text) { setInput(text.trim()); setContactName(undefined); } }
    catch { setError('Could not read the clipboard.'); }
  }

  const pickContact = (c: Contact) => {
    const dest = c.lightning_address || c.node_pubkey;
    if (!dest) return;
    feedback.select();
    setInput(dest); setContactName(c.name);
    // Amount-first: a contact's Lightning address never carries an amount, so ask now
    // and go straight to the review once it is set.
    if (c.lightning_address) { setAmountEditorFor('btc'); continueAfterAmount.current = true; setShowAmountEditor(true); }
  };
  const iconButton = { width: 40, height: 40, borderRadius: t.borderRadius.md, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.colors.background.secondary };

  const resetToInput = () => { revision.current++; setBusy(false); setPreview(null); setOffers([]); setReviewedPrice(null); };

  // ---- presentation ---------------------------------------------------------
  const text = { color: t.colors.text.primary, fontSize: t.typography.fontSize.base };
  const muted = { ...text, color: t.colors.text.secondary };
  const small = { color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs };
  const caption = { ...small, fontWeight: '600' as const, letterSpacing: 0.6, textTransform: 'uppercase' as const };
  const card = { padding: t.spacing[4], borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface.primary, borderWidth: 1, borderColor: t.colors.border.light, gap: t.spacing[3] };
  const row = (label: string, value: string) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[3] }}><Text style={muted}>{label}</Text><AmountText style={{ ...text, textAlign: 'right', flexShrink: 1 }}>{value}</AmountText></View>;
  const railIcon = (r: string) => ({ ln: 'lightning', btc: 'onchain', ark: 'arkade', spark: 'spark', rgb: 'rgb' } as Record<string, string>)[railOf(r)] ?? railOf(r);
  const recipientName = preview?.code.label || contactName || target?.label || (rgbDecoded && rgbDecoded.invoice === target?.rgbInvoice ? rgbDecoded.display?.recipient : undefined) || (input.trim().length > 52 ? `${input.trim().slice(0, 18)}…${input.trim().slice(-10)}` : input.trim()) || 'Recipient';
  const feeText = (fee: number, asset: Parameters<typeof displaySpend>[1]) => fee === 0 ? 'No fee' : `+${displaySpend(fee, asset)}`;

  // Pay from: the ways to pay grouped by the account they spend from.
  const choices = groupOffersByAccount(offers, { advanced, balances: balancesSat, now });
  const shownOffers = visibleOffers(offers);
  const hasPayableOffer = shownOffers.some(o => o.executable && !!o.quote && !o.unavailable && o.quote.expiresAt * 1000 > now);
  const blockedReasons = preview?.plan.status === 'ready' && !busy && !moreQuotes && !hasPayableOffer
    ? [...new Set(shownOffers.flatMap(o => o.unavailable ? [o.unavailable] : []))]
    : [];
  const blockedRecovery = blockedReasons.map(sendRecovery);
  const recovery = invoiceExpired ? 'replace-invoice' : sendRecovery(error || decodeError || '') ?? (blockedRecovery.includes('settings') ? 'settings'
    : blockedRecovery.length > 0 && blockedRecovery.every(action => action === 'replace-invoice') ? 'replace-invoice' : null);
  const best = bestOffer(shownOffers);
  const accountHeading = (o: PaymentOffer) => {
    const account = offerAccount(o);
    if (!account) return 'Other';
    const sats = balancesSat[account];
    const name = o.accountName || PAY_ACCOUNT_NAME[account];
    return sats === undefined ? name : `${name} · ${formatSats(sats)}`;
  };
  const options = shownOffers.map(o => {
    const s = o.quote ? quoteSpend(o.quote) : null;
    const swap = o.route.kind === 'swap';
    return { id: o.id, name: o.provider, account: o.accountName, amount: s ? displaySpend(s.total, s.asset) : 'Unavailable', amountLabel: 'Total you pay', detail: s ? `Fees ${displaySpend(s.fee, s.asset)}` : '', unavailable: o.unavailable,
      expiresAt: o.quote ? o.quote.expiresAt * 1000 : undefined, recommended: best?.id === o.id, fee: s ? (s.fee === 0 ? 'No fee' : `${displaySpend(s.fee, s.asset)} fee`) : undefined,
      icon: swap ? 'swap' : railIcon(o.route.to), group: accountHeading(o),
      subtitle: swap ? [`Swap to ${railLabel(o.route.to)}`, o.providerDetail].filter(Boolean).join(' · ') : `${railLabel(o.route.to)}, direct`,
      preferred: !swap && !!preview && railOf(o.route.to) === railOf(preview.request.acceptedRails[0] ?? '') };
  });
  const shownSat = fixedSat ?? amountSat;
  const fiatOfSats = (sats: number): string => {
    const pref = (preferredCurrency || 'USD').toLowerCase();
    const rate = rates[pref] || rates.usd;
    if (!rate || !Number.isFinite(sats) || sats <= 0) return '';
    const code = rates[pref] ? pref.toUpperCase() : 'USD';
    const symbol = code === 'EUR' ? '€' : code === 'GBP' ? '£' : code === 'JPY' ? '¥' : '$';
    const decimals = code === 'JPY' ? 0 : 2;
    const val = (sats / 1e8) * rate;
    return `≈ ${symbol}${val.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${code}`;
  };
  const usdOf = (sats: number) => fiatOfSats(sats) || (usd ? `≈ $${formatSatoshisToUSD(sats, usd)}` : '');
  const fiatOfAttempt = (a: PaymentAttempt | null): string | undefined => {
    if (!a?.recipient) return undefined;
    const text = a.recipient.trim();
    const satsMatch = text.match(/^([\d,]+)\s*sats?$/i);
    if (satsMatch) {
      const sats = Number(satsMatch[1].replace(/,/g, ''));
      return fiatOfSats(sats) || undefined;
    }
    const btcMatch = text.match(/^([\d.,]+)\s*BTC$/i);
    if (btcMatch) {
      const btc = Number(btcMatch[1].replace(/,/g, ''));
      return Number.isFinite(btc) ? (fiatOfSats(Math.round(btc * 1e8)) || undefined) : undefined;
    }
    const stableMatch = text.match(/^([\d.,]+)\s*(USDT|USDB|USDC|USD|UTEXO USDT)$/i);
    if (stableMatch) {
      const usdVal = Number(stableMatch[1].replace(/,/g, ''));
      if (!Number.isFinite(usdVal) || usdVal <= 0) return undefined;
      const pref = (preferredCurrency || 'USD').toLowerCase();
      const rate = rates[pref] || rates.usd;
      const code = rates[pref] ? pref.toUpperCase() : 'USD';
      const symbol = code === 'EUR' ? '€' : code === 'GBP' ? '£' : code === 'JPY' ? '¥' : '$';
      const decimals = code === 'JPY' ? 0 : 2;
      const converted = code === 'USD' || !rates.usd || !rate ? usdVal : usdVal * (rate / rates.usd);
      return `≈ ${symbol}${converted.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${code}`;
    }
    return undefined;
  };
  const selectedAccount = selected ? offerAccount(selected) : null;
  const feeOption = feeOptions?.find(o => o.speed === feeSpeed);
  const chooseSpeed = (next: RgbFeeSpeed) => {
    if (next === feeSpeed || busy || paying.current) return;
    feedback.select();
    setFeeSpeed(next);
    setRgbL1FeeSpeed(next);
    void getOffers(true);
  };
  const selectOffer = (id: string) => { if (!paying.current) setSelectedId(id); };

  const headerTitle = attempt ? (attempt.status === 'completed' ? 'Sent' : 'Payment') : 'Send';
  const onBack = () => {
    if (paying.current) return;
    if (preview && !attempt) { resetToInput(); return; }
    navigation.goBack();
  };

  const replaceInvoice = () => {
    resetToInput();
    setAttempt(null);
    setInput('');
    setContactName(undefined);
    setError('');
  };
  const renderSendBlocker = () => {
    const messages = invoiceExpired ? ['The Lightning invoice has expired. Ask for a fresh invoice.']
      : error ? [error] : recovery === 'replace-invoice' && decodeError ? [decodeError] : blockedReasons;
    if (messages.length === 0) return null;
    return (
      <View accessibilityRole="alert" style={[card, { gap: t.spacing[2], marginBottom: t.spacing[3] }]}>
        {messages.map(message => <Text key={message} style={text}>{message}</Text>)}
        {recovery === 'settings' && <>
          <Text style={muted}>Check which accounts are connected and whether they use the recipient’s network.</Text>
          <Button title="Open Settings" variant="secondary" onPress={() => navigation.navigate('Settings')} />
          {!preview && target?.kind === 'rgb' &&
            <Button title="Check RGB connection" variant="ghost" disabled={rgbReading} onPress={() => setRgbInspection(value => value + 1)} />}
        </>}
        {recovery === 'replace-invoice' &&
          <Button title="Replace invoice" variant="secondary" onPress={replaceInvoice} />}
      </View>
    );
  };

  const targetIcon = (kind: PayTarget['kind']) => ({ bolt11: 'lightning', lnurl: 'lightning', offer: 'lightning', bitcoin: 'onchain', spark: 'spark', ark: 'arkade', rgb: 'rgb' } as Record<string, string>)[kind];
  const expiresIn = target?.invoiceExpiresAt ? Math.max(0, Math.round((target.invoiceExpiresAt - now) / 60_000)) : undefined;
  const iconChip = (network: string, size = 36) => (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: protocolTint(network === 'rgb' ? 'RGB' : network.toUpperCase(), 0.16) }}>
      <NetworkIcon network={network} size={Math.round(size * 0.55)} />
    </View>
  );
  const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';
  const avatarColors = [t.colors.networks.spark, t.colors.networks.arkade, t.colors.networks.lightning, t.colors.networks.bitcoin, t.colors.primary[500]];

  const renderField = () => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], paddingLeft: t.spacing[4], paddingRight: t.spacing[2], minHeight: 56,
      borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface.primary, borderWidth: 1, borderColor: target || crossChain ? t.colors.primary[500] : t.colors.border.light }}>
      <TextInput accessibilityLabel="Payment request" value={input} onChangeText={v => { setInput(v); setContactName(undefined); }} autoCapitalize="none" autoCorrect={false}
        placeholder="Paste an invoice or address" placeholderTextColor={t.colors.text.muted}
        style={{ ...text, flex: 1, fontFamily: input ? t.typography.fontFamily.mono : undefined, fontSize: input ? t.typography.fontSize.sm : t.typography.fontSize.base, paddingVertical: t.spacing[3] }} />
      {input ? (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear" onPress={() => { setInput(''); setContactName(undefined); }} hitSlop={8} style={iconButton}>
          <Ionicons name="close" size={18} color={t.colors.text.secondary} />
        </TouchableOpacity>
      ) : (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Paste" onPress={() => void paste()} style={iconButton}>
          <Ionicons name="clipboard-outline" size={18} color={t.colors.text.secondary} />
        </TouchableOpacity>
      )}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Scan" onPress={() => navigation.navigate('QRScanner')} style={iconButton}>
        <Ionicons name="scan-outline" size={18} color={t.colors.text.secondary} />
      </TouchableOpacity>
    </View>
  );

  const renderInput = () => <>
    {!input.trim() && clipboardHint && (
      <PressableScale
        scaleTo={0.98}
        accessibilityRole="button"
        accessibilityLabel={`Use ${clipboardHint.title} from clipboard`}
        onPress={() => {
          feedback.select?.();
          setInput(clipboardHint.text);
          setContactName(undefined);
          setClipboardHint(null);
        }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.spacing[3],
          marginBottom: t.spacing[3],
          padding: t.spacing[3],
          borderRadius: t.borderRadius.lg,
          backgroundColor: t.colors.surface.elevated,
          borderWidth: 1,
          borderColor: t.colors.primary[500] + '55',
        }}
      >
        {iconChip(clipboardHint.icon, 34)}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ ...small, color: t.colors.primary[500], fontWeight: '600' }}>
            Clipboard · {clipboardHint.title}
          </Text>
          <Text style={{ ...small, color: t.colors.text.secondary, fontFamily: t.typography.fontFamily.mono }} numberOfLines={1}>
            {clipboardHint.text}
          </Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Dismiss clipboard suggestion"
          hitSlop={8}
          onPress={(e) => { e.stopPropagation?.(); setClipboardHint(null); }}
        >
          <Ionicons name="close" size={16} color={t.colors.text.tertiary} />
        </TouchableOpacity>
      </PressableScale>
    )}
    {renderField()}

    {target ? (
      <Animated.View entering={FadeInDown.duration(motion.duration.base)} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], marginTop: t.spacing[3], padding: t.spacing[3],
        borderRadius: t.borderRadius.lg, backgroundColor: t.colors.primary[50], borderWidth: 1, borderColor: t.colors.primary[500] }}>
        {iconChip(targetIcon(target.kind))}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ ...text, fontWeight: '600' }}>{KIND_LABEL[target.kind]}{fixedSat !== undefined ? ` · ${formatSats(fixedSat)}` : ''}</Text>
          <Text style={{ ...small, color: t.colors.text.secondary }} numberOfLines={2}>
            {[contactName ?? target.label, target.description && `“${target.description}”`, expiresIn !== undefined && `expires in ${expiresIn} min`].filter(Boolean).join(' · ') || (target.kind === 'rgb' ? rgbReading ? 'Reading asset and amount…' : rgbAsset ? `${rgbAsset.ticker} · ${rgbAsset.amount ? formatSpend(rgbAsset.amount, rgbAsset) : 'Enter amount'}` : 'Choose an asset below' : emptyWallet && !sparkToken ? 'Valid request' : 'Ready to pay')}
          </Text>
        </View>
        <Ionicons name="checkmark-circle" size={20} color={t.colors.primary[500]} />
      </Animated.View>
    ) : input.trim() && recovery !== 'replace-invoice' ? (
      <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], marginTop: t.spacing[3], padding: t.spacing[3], borderRadius: t.borderRadius.lg, backgroundColor: t.colors.warning[500] + '1A' }}>
        <Ionicons name="alert-circle-outline" size={18} color={t.colors.warning[500]} />
        <Text style={{ ...muted, color: t.colors.warning[500], flex: 1 }}>{decodeError}</Text>
      </View>
    ) : null}

    {target?.kind === 'rgb' && rgbChoices.length > 0 && <View style={{ gap: t.spacing[2], marginTop: t.spacing[3] }}>
      <Text style={caption}>Pay with</Text>
      {rgbChoices.map(asset => <Button key={asset.id} title={`${asset.ticker}${asset.available === undefined ? '' : ` · ${formatSpend(asset.available, asset)} available`}${rgbAsset?.id === asset.id ? ' ✓' : ''}`} variant={rgbAsset?.id === asset.id ? 'secondary' : 'ghost'} onPress={() => { setRgbAsset(asset); setAssetAmount(''); }} />)}
    </View>}
    {sparkAddressTarget && sparkTokenList.length > 0 && <View style={{ marginTop: t.spacing[4], gap: t.spacing[2] }}>
      <Text style={caption}>Pay in</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.spacing[2] }}>
        {[null, ...sparkTokenList].map(token => {
          const active = (token?.id ?? null) === (sparkToken?.id ?? null);
          const label = token ? token.ticker : 'Bitcoin';
          return (
            <PressableScale key={token?.id ?? 'btc'} scaleTo={0.96} accessibilityRole="radio" accessibilityState={{ checked: active }}
              accessibilityLabel={token ? `Pay in ${token.ticker}, ${formatSpend(token.available, token)} available` : 'Pay in bitcoin'}
              onPress={() => { if (!active) { feedback.select(); setSparkToken(token); setAssetAmount(''); } }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], minHeight: 44, paddingHorizontal: t.spacing[3], borderRadius: t.borderRadius.full,
                borderWidth: 1.5, borderColor: active ? t.colors.primary[500] : t.colors.border.light, backgroundColor: active ? t.colors.primary[50] : t.colors.surface.primary }}>
              <AssetIcon ticker={token ? token.ticker : 'BTC'} size={18} showBadge={false} />
              <Text style={{ ...text, fontWeight: '600', color: active ? t.colors.primary[500] : t.colors.text.primary }}>{label}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>}

    {sparkToken ? <View style={[card, { marginTop: t.spacing[3] }]}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Amount in ${sparkToken.ticker}${assetAmount ? `, ${assetAmount}. Change` : ''}`}
        onPress={() => { setAmountEditorFor('spark'); setShowAmountEditor(true); }} style={{ alignItems: 'center', gap: 2, paddingVertical: t.spacing[2] }}>
        <AmountText style={{ ...text, fontSize: t.typography.fontSize['3xl'], fontWeight: '700', color: assetAmount ? t.colors.text.primary : t.colors.text.tertiary }}>
          {assetAmount || '0'} <Text style={{ ...muted, fontSize: t.typography.fontSize.lg }}>{sparkToken.ticker}</Text>
        </AmountText>
        <Text style={{ ...small, color: t.colors.primary[500] }}>{assetAmount ? 'tap to change' : 'Tap to set an amount'}</Text>
      </TouchableOpacity>
      <Text style={small}>{formatSpend(sparkToken.available, sparkToken)} available · sent over Spark, no fee</Text>
    </View> : target?.kind === 'rgb' ? (rgbAsset ? <View style={[card, { marginTop: t.spacing[4], gap: t.spacing[3] }]}>
      <Text style={caption}>Asset to send · {rgbAsset.ticker}</Text>
      <Text style={text}>{rgbAsset.available === undefined ? 'Available balance could not be loaded' : `Available: ${formatSpend(rgbAsset.available, rgbAsset)}`}</Text>
      {rgbBitcoin !== undefined && <Text style={small}>Bitcoin available for fees: {formatSats(rgbBitcoin)}</Text>}
      {rgbAsset.amount ? <>
        <AmountText style={{ ...text, fontSize: t.typography.fontSize['3xl'] }}>{formatSpend(rgbAsset.amount, rgbAsset)}</AmountText>
        <Text style={small}>Amount set by the invoice</Text>
      </> : <>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Amount in ${rgbAsset.ticker}${assetAmount ? `, ${assetAmount}. Change` : ''}`}
          onPress={() => { setAmountEditorFor('rgb'); setShowAmountEditor(true); }} style={{ alignItems: 'center', gap: 2, paddingVertical: t.spacing[2] }}>
          <AmountText style={{ ...text, fontSize: t.typography.fontSize['3xl'], fontWeight: '700', color: assetAmount ? t.colors.text.primary : t.colors.text.tertiary }}>
            {assetAmount || '0'} <Text style={{ ...muted, fontSize: t.typography.fontSize.lg }}>{rgbAsset.ticker}</Text>
          </AmountText>
          <Text style={{ ...small, color: t.colors.primary[500] }}>{assetAmount ? 'tap to change' : 'Tap to set an amount'}</Text>
        </TouchableOpacity>
        <Text style={small}>Enter the amount to send. Bitcoin is needed separately for network fees.</Text>
      </>}
    </View> : null) : target && fixedSat === undefined && !emptyWallet ? (
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={shownSat ? `Amount, ${formatSats(shownSat)}. Change` : 'Add amount'} onPress={() => { setAmountEditorFor('btc'); setShowAmountEditor(true); }}
        style={{ alignItems: 'center', gap: 2, paddingVertical: t.spacing[5] }}>
        <AmountText style={{ ...text, fontSize: t.typography.fontSize['4xl'], fontWeight: '700', color: shownSat ? t.colors.text.primary : t.colors.text.tertiary }}>
          {shownSat ? formatBitcoinAmount(shownSat, bitcoinUnit) : '0'} <Text style={{ ...muted, fontSize: t.typography.fontSize.lg }}>{bitcoinUnit}</Text>
        </AmountText>
        <Text style={{ ...small, color: t.colors.primary[500] }}>{shownSat ? `${usdOf(shownSat)} · tap to change` : 'Tap to enter an amount'}</Text>
      </TouchableOpacity>
    ) : null}
      {/* What the user can pay with, visible from the moment the request is read. */}
      {target && !preview && !sparkToken && target.kind !== 'rgb' && emptyWallet && (
        <Callout tone="info" icon="wallet-outline" title="Your wallet is empty"
          message="Receive bitcoin first, then come back to pay this request." style={{ marginTop: t.spacing[4] }} />
      )}
      {target && !preview && !sparkToken && target.kind !== 'rgb' && !emptyWallet && (
        <View style={{ gap: t.spacing[1.5], paddingVertical: t.spacing[2] }}>
          <Text style={caption}>Your accounts</Text>
          {(['SPARK', 'ARKADE', 'BARK', 'RGB'] as PayAccountId[]).filter(k => balancesSat[k] !== undefined && balancesSat[k]! > 0).map(k => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
                <NetworkIcon network={k === 'RGB' ? 'rgb' : k.toLowerCase()} size={16} />
                <Text style={{ ...text, fontWeight: '600' }}>{k === 'RGB' ? 'RGB on-chain' : PAY_ACCOUNT_NAME[k]}</Text>
              </View>
              <AmountText style={small}>{formatSats(balancesSat[k]!)}</AmountText>
            </View>
          ))}
        </View>
      )}

    {!target && <View style={{ marginTop: t.spacing[5], gap: t.spacing[3] }}>
      {matchingContacts.length > 0 ? <View style={{ gap: t.spacing[2] }}>
        <Text style={caption}>Contacts</Text>
        {matchingContacts.map((c, i) => (
          <PressableScale key={c.id} accessibilityRole="button" accessibilityLabel={`Pay ${c.name}`}
            onPress={() => pickContact(c)} scaleTo={0.98}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], padding: t.spacing[3], borderRadius: t.borderRadius.lg, borderWidth: 1, borderColor: t.colors.border.light, backgroundColor: t.colors.surface.primary }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: avatarColors[i % avatarColors.length] }}>
              <Text style={{ color: t.colors.text.inverse, fontWeight: '700' }}>{initials(c.name)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ ...text, fontWeight: '600' }}>{c.name}</Text>
              <Text numberOfLines={1} style={{ ...small, fontFamily: t.typography.fontFamily.mono }}>{c.lightning_address || c.node_pubkey}</Text>
            </View>
            <Ionicons name="arrow-forward" size={16} color={t.colors.text.tertiary} />
          </PressableScale>
        ))}
      </View> : !input.trim() && <>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={caption}>{recentContacts.length ? 'Recent' : 'Contacts'}</Text>
          {socialOn && <TouchableOpacity accessibilityRole="button" onPress={() => setShowContacts(true)} hitSlop={8}>
            <Text style={{ ...small, color: t.colors.primary[500], fontWeight: '600' }}>All contacts</Text>
          </TouchableOpacity>}
        </View>
        {recentContacts.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.spacing[3] }}>
          {recentContacts.map((c, i) => (
            <PressableScale key={c.id} accessibilityRole="button" accessibilityLabel={`Pay ${c.name}`} onPress={() => pickContact(c)} style={{ alignItems: 'center', gap: t.spacing[1], width: 60 }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: avatarColors[i % avatarColors.length] }}>
                <Text style={{ color: t.colors.text.inverse, fontWeight: '700' }}>{initials(c.name)}</Text>
              </View>
              <Text numberOfLines={1} style={{ ...small, color: t.colors.text.secondary }}>{c.name.split(' ')[0]}</Text>
            </PressableScale>
          ))}
        </ScrollView> : <Text style={muted}>People you pay often will show here.</Text>}
      </>}
    </View>}

    {!target && !input.trim() && <View style={{ marginTop: t.spacing[5] }}><SendDestinationsHint /></View>}
  </>;

  const renderReview = () => {
    if (!preview) return null;
    const amountLabel = preview.request.asset ? formatSpend(preview.request.asset.amount, preview.request.asset) : formatSats(preview.request.amountSat);
    if (preview.code.kind === 'rgb') {
      const rgbTicker = preview.request.asset?.ticker ?? rgbAsset?.ticker ?? 'RGB';
      const rgbNet = selected ? paymentAccountNetwork(selected.route.sourceId) ?? preview.request.network : preview.request.network;
      const effectiveFeeSat = feeOption?.feeSat ?? quote?.feeSat;
      const feeFiat = effectiveFeeSat ? fiatOfSats(effectiveFeeSat) : '';
      const assetFiat = fiatOfAttempt({ recipient: amountLabel } as PaymentAttempt);
      const rgbInvoice = preview.code.rgbInvoice ?? target?.rgbInvoice;
      const invoiceDisplay = rgbDecoded?.invoice === rgbInvoice ? rgbDecoded?.display : undefined;
      const lowFeeBtc = effectiveFeeSat !== undefined && rgbBitcoin !== undefined && rgbBitcoin < effectiveFeeSat;
      const SPEED_ETA: Record<RgbFeeSpeed, string> = { slow: '~30 min', normal: '~10 min', fast: 'Next block' };
      return <View style={{ gap: t.spacing[4] }}>
        {/* Header bar: eyebrow + compact Edit pill */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={caption}>Review RGB transfer</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Edit amount or invoice"
            onPress={() => { feedback.select(); resetToInput(); }}
            hitSlop={8}
            style={{ paddingHorizontal: t.spacing[3], paddingVertical: t.spacing[1], borderRadius: t.borderRadius.full, backgroundColor: t.colors.primary[500] + '1A' }}
          >
            <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>Edit</Text>
          </TouchableOpacity>
        </View>

        {/* Centered Hero: asset badge + bold amount + fiat + recipient pill */}
        <View style={{ alignItems: 'center', gap: t.spacing[2], paddingVertical: t.spacing[1] }}>
          <AssetIcon ticker={rgbTicker} protocol="RGB" size={48} showBadge />
          <View style={{ alignItems: 'center', gap: 2 }}>
            <Text style={small}>You send</Text>
            <AmountText style={{ ...text, fontSize: t.typography.fontSize['3xl'], fontWeight: '700' }}>{amountLabel}</AmountText>
            {!!assetFiat && <Text style={{ ...small, fontWeight: '600' }}>{assetFiat}</Text>}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5], maxWidth: '100%', paddingHorizontal: t.spacing[3], paddingVertical: t.spacing[1.5], borderRadius: t.borderRadius.full, backgroundColor: t.colors.surface.primary, borderWidth: 1, borderColor: t.colors.border.light }}>
            <Text style={small}>To</Text>
            <Text style={{ ...small, color: t.colors.text.primary, fontFamily: t.typography.fontFamily.mono, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="middle">{recipientName}</Text>
          </View>
        </View>

        {rgbInvoice && <View style={[card, { gap: t.spacing[2.5] }]}>
          {!!invoiceDisplay?.expiresAt && <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[3] }}>
            <Text style={small}>Invoice expires</Text>
            <Text style={{ ...text, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>{new Date(invoiceDisplay.expiresAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</Text>
          </View>}
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: showInvoice }} hitSlop={8} onPress={() => setShowInvoice(v => !v)}
            style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[3] }}>
            <Text style={small}>Full invoice</Text>
            <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>{showInvoice ? 'Hide' : 'Show'}</Text>
          </TouchableOpacity>
          {showInvoice && <Text selectable style={{ ...small, color: t.colors.text.secondary, fontFamily: t.typography.fontFamily.mono }}>{rgbInvoice}</Text>}
        </View>}

        {/* Structured key-value summary card */}
        <View style={[card, { gap: t.spacing[2.5], padding: t.spacing[4] }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3] }}>
            <Text style={small}>From</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5], flexShrink: 1 }}>
              <NetworkIcon network="rgb" size={14} />
              <Text style={{ ...text, fontSize: t.typography.fontSize.sm, fontWeight: '600' }} numberOfLines={1}>
                {selected?.accountName || 'RGB wallet'}{rgbNet ? ` · ${rgbNet}` : ''}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3] }}>
            <Text style={small}>Asset balance</Text>
            <AmountText style={{ ...text, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>
              {rgbAsset?.available === undefined ? 'Unavailable' : formatSpend(rgbAsset.available, rgbAsset)}
            </AmountText>
          </View>
          <View style={{ height: 1, backgroundColor: t.colors.border.light, marginVertical: t.spacing[0.5] }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3] }}>
            <Text style={small}>{ESTIMATED_FEE_LABEL}</Text>
            <AmountText style={{ ...text, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>
              {effectiveFeeSat !== undefined ? `~${formatSats(effectiveFeeSat)}${feeFiat ? ` (${feeFiat})` : ''}` : 'Not available'}
            </AmountText>
          </View>
          {rgbBitcoin !== undefined && (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3] }}>
              <Text style={small}>BTC for fees</Text>
              <AmountText style={{ ...text, fontSize: t.typography.fontSize.sm, fontWeight: '600', color: lowFeeBtc ? t.colors.warning[500] : t.colors.success[500] }}>
                {formatSats(rgbBitcoin)}
              </AmountText>
            </View>
          )}
        </View>

        {/* Clean 3-card fee speed selector (no awkward wrapping) */}
        {feeOptions && (
          <View style={{ gap: t.spacing[2] }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={caption}>Fee speed</Text>
              <Text style={small}>Paid separately in BTC</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: t.spacing[2] }}>
              {feeOptions.map((o) => {
                const active = o.speed === feeSpeed;
                return (
                  <PressableScale
                    key={o.speed}
                    scaleTo={0.97}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={`${SPEED_LABEL[o.speed]}, ${formatSats(o.feeSat)}, ${SPEED_ETA[o.speed]}`}
                    onPress={() => chooseSpeed(o.speed)}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      paddingVertical: t.spacing[2.5],
                      paddingHorizontal: t.spacing[2],
                      borderRadius: t.borderRadius.lg,
                      borderWidth: 1.5,
                      borderColor: active ? t.colors.primary[500] : t.colors.border.light,
                      backgroundColor: active ? t.colors.primary[500] + '18' : t.colors.surface.primary,
                      gap: 2,
                    }}
                  >
                    <Text style={{ fontSize: t.typography.fontSize.xs, fontWeight: '700', color: active ? t.colors.primary[500] : t.colors.text.primary }}>
                      {SPEED_LABEL[o.speed]}
                    </Text>
                    <AmountText style={{ fontSize: t.typography.fontSize.xs, fontWeight: '600', color: t.colors.text.primary }}>
                      {formatSats(o.feeSat)}
                    </AmountText>
                    <Text style={{ fontSize: t.typography.fontSize.xs, color: t.colors.text.tertiary }}>
                      {SPEED_ETA[o.speed]}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        )}

        {!busy && lowFeeBtc && (
          <Callout
            tone="warning"
            icon="warning-outline"
            message={`${zeroRgbFeeBalance ? 'This RGB wallet has no bitcoin for fees.' : 'The estimated fee exceeds the bitcoin available in this RGB wallet.'} Add bitcoin to this RGB wallet on the network shown above.${!zeroRgbFeeBalance && feeOptions ? ' You can also try a lower fee.' : ''}`}
          />
        )}
        {expired && <Text style={[muted, { textAlign: 'center' }]}>Refresh the transfer details before sending.</Text>}
        {busy && <FlowVisual kind="rgb" state="active" size={112} />}
      </View>;
    }
    const via = selected?.route.kind === 'swap';
    return <>
      <View style={{ alignItems: 'center', gap: 2, paddingTop: t.spacing[2], paddingBottom: t.spacing[4] }}>
        <Text style={muted}>You send to {recipientName}</Text>
        <AmountText style={{ ...text, fontSize: t.typography.fontSize['4xl'], fontWeight: '700' }}>{amountLabel}</AmountText>
        {!preview.request.asset && !!usd && <Text style={small}>{usdOf(preview.request.amountSat)}{fixedSat !== undefined ? ' · set by the request' : ''}</Text>}
        {!!(preview.code.message || preview.code.description) && <Text style={{ ...muted, fontSize: t.typography.fontSize.sm }}>“{preview.code.message || preview.code.description}”</Text>}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: t.spacing[2] }}>
        <Text style={caption}>Pay from</Text>
        {options.length > 1 && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Change account" onPress={() => setShowProviders(true)} hitSlop={8}>
          <Text style={{ ...small, color: t.colors.primary[500], fontWeight: '600' }}>Change account ›</Text>
        </TouchableOpacity>}
      </View>

      <View style={{ gap: t.spacing[2] }}>
        {/* All accounts that can pay this request, with what each does.
            The selected one is highlighted; tap to switch. */}
        {choices.map((c, i) => {
          const active = c.account === selectedAccount;
          const shown = active && selected ? selected : c.best;
          const s = shown?.quote ? quoteSpend(shown.quote) : null;
          const blocked = !c.best;
          return (
            <Animated.View key={c.account} entering={FadeInDown.delay(i * motion.stagger).duration(motion.duration.base)}>
              <PressableScale scaleTo={0.98} disabled={blocked}                 onPress={() => { if (c.best && !active) { feedback.select(); selectOffer(c.best.id); } }}
                accessibilityRole="radio" accessibilityState={{ checked: active, disabled: blocked }}
                accessibilityLabel={`Pay from ${PAY_ACCOUNT_NAME[c.account]}${balancesSat[c.account] !== undefined ? `, balance ${formatSats(balancesSat[c.account]!)}` : ''}. ${blocked ? c.reason : s ? `Total ${displaySpend(s.total, s.asset)}` : ''}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], padding: t.spacing[3], borderRadius: t.borderRadius.lg, borderWidth: 1.5,
                  borderColor: active ? t.colors.primary[500] : t.colors.border.light, backgroundColor: active ? t.colors.primary[50] : t.colors.surface.primary, opacity: blocked ? 0.5 : 1 }}>
                {iconChip(c.account.toLowerCase(), 36)}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ ...text, fontWeight: '600' }}>{c.best?.accountName || PAY_ACCOUNT_NAME[c.account]}</Text>
                  {/* What actually happens: the rail the payment takes, and whether there's a swap. */}
                  {!!c.best && (
                    <Text style={{ ...small, color: t.colors.text.tertiary }} numberOfLines={1}>
                      {c.best.route.kind === 'swap' ? `${railLabel(c.best.route.to)}, through a swap` : `${railLabel(c.best.route.to)} direct`}
                    </Text>
                  )}
                  {balancesSat[c.account] !== undefined && <AmountText style={small}>{formatSats(balancesSat[c.account]!)}</AmountText>}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 2, maxWidth: '45%' }}>
                  {s ? <AmountText style={{ ...text, fontWeight: '600', color: s.fee === 0 ? t.colors.success[500] : t.colors.text.primary }}>{feeText(s.fee, s.asset)}</AmountText>
                    : <Text style={{ ...small, color: t.colors.warning[500] }} numberOfLines={2}>{c.reason}</Text>}
                  {!!s && shown?.id === best?.id && <Text style={{ ...small, color: t.colors.primary[500] }}>Best price</Text>}
                </View>
                {active && <Ionicons name="checkmark-circle" size={20} color={t.colors.primary[500]} />}
              </PressableScale>
            </Animated.View>
          );
        })}
      </View>

      {advanced && selected && selectedAccount && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: t.spacing[2], marginTop: t.spacing[3], padding: t.spacing[3], borderRadius: t.borderRadius.lg, borderWidth: 1, borderColor: t.colors.border.light }}>
        <NetworkIcon network={selectedAccount.toLowerCase()} size={16} /><Text style={{ ...small, color: t.colors.text.primary, fontWeight: '600' }}>{selected?.accountName || PAY_ACCOUNT_NAME[selectedAccount]}</Text>
        <Ionicons name="arrow-forward" size={12} color={t.colors.text.tertiary} />
        {via && <><Ionicons name="swap-horizontal" size={15} color={t.colors.text.secondary} /><Text style={{ ...small, color: t.colors.text.primary, fontWeight: '600' }}>{selected.provider}</Text>
          <Ionicons name="arrow-forward" size={12} color={t.colors.text.tertiary} /></>}
        <NetworkIcon network={railIcon(selected.route.to)} size={16} /><Text style={{ ...small, color: t.colors.text.primary, fontWeight: '600' }}>{railLabel(selected.route.to)}</Text>
        <Ionicons name="arrow-forward" size={12} color={t.colors.text.tertiary} />
        <Ionicons name="person-circle-outline" size={16} color={t.colors.text.secondary} /><Text style={{ ...small, color: t.colors.text.primary, fontWeight: '600' }} numberOfLines={1}>{recipientName}</Text>
      </View>}

      {spend && <View style={{ marginTop: t.spacing[3], gap: t.spacing[2], padding: t.spacing[4], backgroundColor: t.colors.surface.primary, borderRadius: t.borderRadius.lg }}>
        {/* The provider is named once, here, with the price it sets. */}
        {via && !!selected?.provider && <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[3] }}><Text style={muted}>Swap provider</Text><Text style={{ ...text, flexShrink: 1 }} numberOfLines={1}>{selected.provider}</Text></View>}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={muted}>Fee</Text><AmountText style={text}>{displaySpend(spend.fee, spend.asset)}</AmountText></View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={text}>Total you pay</Text><AmountText style={{ ...text, fontWeight: '700' }}>{total}</AmountText></View>
      </View>}

      {feeOptions && feeOption && <View style={{ marginTop: t.spacing[3], gap: t.spacing[2] }}>
        <Text style={caption}>Network fee</Text>
        <SegmentedTabs<RgbFeeSpeed> scrollable={false} fill value={feeSpeed} onChange={chooseSpeed}
          options={feeOptions.map(o => ({ key: o.speed, label: `${SPEED_LABEL[o.speed]} · ${formatSats(o.feeSat)}` }))} />
        <Text style={small}>{`About ${formatSats(feeOption.feeSat)} network fee${feeOption.live ? '' : ' (estimate)'}. Slower costs less, faster confirms sooner.`}</Text>
      </View>}

      <View style={{ gap: t.spacing[2], marginTop: t.spacing[3], alignItems: 'center' }}>
        {/* The total is in the box above and on the button. The clock shows only when the price is about to change. */}
        {spend && quote && (expired || quote.expiresAt * 1000 - now <= PRICE_WARNING_MS) && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="time-outline" size={14} color={expired ? t.colors.warning[500] : t.colors.text.secondary} />
          <Text accessibilityLiveRegion="polite" style={{ ...muted, fontSize: t.typography.fontSize.sm, color: expired ? t.colors.warning[500] : t.colors.text.secondary }}>
            {expired ? (autoRefreshes.current < 3 ? 'Price expired. Updating…' : 'Price expired. Refresh before paying.') : `Price valid for ${Math.max(0, Math.ceil((quote.expiresAt * 1000 - now) / 1000))}s`}
          </Text>
        </View>}
        {hasPayableOffer && !!selected?.unavailable && <Text accessibilityRole="alert" style={{ ...muted, color: t.colors.warning[500], textAlign: 'center' }}>{selected.unavailable}</Text>}
        {!busy && !moreQuotes && preview.plan.status === 'ready' && !shownOffers.some(o => o.quote) && !blockedReasons.length &&
          <Text style={{ ...muted, textAlign: 'center' }}>No price is available for this request yet. Refresh to check again.</Text>}
        {selected && !selected.executable && <Text style={{ ...muted, textAlign: 'center' }}>This account can quote but cannot pay yet.</Text>}
        {busy && (() => {
          const payVisual = resolvePaymentVisual(selected?.accountName || selectedAccount || undefined, selected?.route.to);
          return <FlowVisual kind={payVisual.kind} subNetwork={payVisual.subNetwork} state="active" size={112} />;
        })()}
        {!busy && moreQuotes && <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
          <ActivityIndicator size="small" color={t.colors.text.tertiary} />
          <Text style={small}>Checking other ways to pay…</Text>
        </View>}
      </View>
    </>;
  };

  const receiptText = (a: PaymentAttempt) => [paymentPresentation(a).title, paymentPresentation(a).detail, `Amount ${a.recipient}`, `Recipient ${a.recipientName || 'Not recorded'}`, `Quoted fees ${a.feeDisplay ?? 'Not recorded'}`, `Quoted total ${a.total}`, `From ${a.accountName || a.provider}`, `Requested ${new Date(a.createdAt).toLocaleString()}`, a.reference && `Reference ${a.reference}`].filter(Boolean).join('\n');
  const shareReceipt = (a: PaymentAttempt) => { void Share.share({ message: receiptText(a) }); };

  const renderResult = (a: PaymentAttempt) => {
    const done = a.status === 'completed';
    const chainWaiting = awaitingOnchainConfirmation(a);
    const failed = a.status === 'failed';
    const showVerify = (unresolvedAttempt(a) || chainWaiting) && !busy && !statusChecking;
    return <View style={{ gap: t.spacing[4] }}>
      <PaymentOutcome attempt={a} fiatLabel={fiatOfAttempt(a)} busy={busy} statusChecking={statusChecking} statusTimedOut={statusTimedOut} error={error} nextCheckAt={nextCheckAt} demo={KALEIDOPAY_DEMO} expanded={receiptExpanded} onExpandedChange={setReceiptExpanded} />
      <View style={{ gap: t.spacing[2.5] }}>
        {showVerify && <Button title={chainWaiting ? 'Check confirmation' : a.lastCheckedAt ? 'Check again' : 'Verify payment'}
          variant="secondary" fullWidth onPress={() => void checkStatus()} />}
        {done && receiptExpanded && <Button title="Share receipt" variant="ghost" onPress={() => shareReceipt(a)} />}
        {failed ? <Button
          title={a.recovery === 'replace-invoice' ? 'Replace invoice'
            : a.recovery === 'retry-price' && preview ? 'Refresh price'
            : a.sourceId === 'rgb-asset' ? 'Review transfer' : 'Check for a new price'}
          onPress={a.recovery === 'replace-invoice' ? replaceInvoice
            : () => { setAttempt(null); if (preview) void getOffers(true); }} />
          : <Button title="Done" fullWidth onPress={() => navigation.goBack()} />}
      </View>
    </View>;
  };

  const payLabel = total ? `${target?.kind === 'rgb' ? 'Send' : 'Pay'} ${total}` : 'Pay';
  const confirmationKey = quote && selected ? JSON.stringify([walletId, offerRevision, selected.id, quote]) : undefined;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.colors.background.primary }} edges={['left', 'right', 'bottom']}>
      <ScreenHeader title={headerTitle} onBack={onBack}
        rightAction={attempt && unresolvedAttempt(attempt) && !busy ? <PaymentRecordMenu text={receiptText(attempt)} removable={statusTimedOut}
          onShare={() => shareReceipt(attempt)} onRemove={removeFromActivity} /> : undefined} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {crossChain && !attempt && !preview ? (
          <CrossChainSendPanel key={JSON.stringify([walletId, crossChain.normalized])} address={crossChain.normalized} family={crossChain.family} walletId={walletId} bitcoinUnit={bitcoinUnit}
            header={renderField()} onOpenAddress={a => { setInput(a); setContactName(undefined); }} onDone={() => navigation.goBack()} />
        ) : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.spacing[5] }}>
          {KALEIDOPAY_DEMO && <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], padding: t.spacing[3], borderRadius: t.borderRadius.lg, backgroundColor: t.colors.warning[500] + '22', marginBottom: t.spacing[4] }}>
            <Ionicons name="flask-outline" size={16} color={t.colors.warning[500]} />
            <Text style={{ ...muted, color: t.colors.warning[500], flex: 1, fontSize: t.typography.fontSize.sm }}>Demo build: quotes are live, the payment step is simulated. No funds move.</Text>
          </View>}
          {!attempt && (error && !recovery
            ? (target?.kind === 'rgb' && !/ERR_|Error:|undefined is not|Cannot read/i.test(error)
              ? <Callout tone="warning" icon="alert-circle-outline" title="Transfer could not be sent" message={error} style={{ marginBottom: t.spacing[3] }} />
              : <ActionableError message={error} context="send" />)
            : renderSendBlocker())}
          {journalUnreadable && !attempt && <Button title="Start a new payment" variant="secondary" onPress={startNewPayment} style={{ marginBottom: t.spacing[4] }} />}
          {attempt ? renderResult(attempt) : preview ? renderReview() : renderInput()}
        </ScrollView>}
        {!crossChain && !attempt && <View style={{ padding: t.spacing[5], gap: t.spacing[3], backgroundColor: t.colors.background.primary }}>
          {recovery === 'replace-invoice' ? null : !preview
            ? target && target.kind !== 'rgb' && !sparkToken && emptyWallet
              ? <Button title="Receive bitcoin" onPress={() => navigation.navigate('Receive')} />
            : <Button title={busy ? (target?.kind === 'rgb' ? 'Checking transfer…' : 'Getting quotes…') : (target?.kind === 'rgb' ? 'Review transfer' : 'Continue')} disabled={!target || busy || !journalReady || rgbReading || (target?.kind === 'rgb' && !rgbAsset) || (target?.kind !== 'rgb' && balancesKnown && !anySpendable)} onPress={review} />
            : !quote || quote.expiresAt * 1000 <= now || selected?.unavailable || zeroRgbFeeBalance
              ? <Button title={busy ? (target?.kind === 'rgb' ? 'Checking transfer…' : 'Updating price…') : (target?.kind === 'rgb' ? 'Refresh transfer' : 'Refresh price')} disabled={busy} onPress={() => void getOffers(true)} />
              : priceChanged && reviewedPrice && currentPrice ? <>
                <Text accessibilityLiveRegion="polite" style={text}>Price updated from {reviewedPrice.label} to {currentPrice.label}.</Text>
                <Button title="Review updated price" disabled={busy} onPress={() => setReviewedPrice(currentPrice)} />
              </> : <HoldToConfirm label={payLabel} loading={busy} disabled={!selected?.executable || !walletId || !journalReady}
                confirmationKey={confirmationKey} onConfirm={pay} />}
          {preview && !walletId && <Text style={{ ...muted, textAlign: 'center' }}>Set up a wallet to pay.</Text>}
        </View>}
      </KeyboardAvoidingView>
      <ProviderSheet visible={showProviders} options={options} selectedId={selectedId} onSelect={selectOffer}
        onClose={() => setShowProviders(false)} now={now} title="Change account" intro="Choose an account for this payment. Available balances and totals include the quoted fees." />
      <AmountEditorModal visible={showAmountEditor}
        onClose={() => { continueAfterAmount.current = false; setAmountEditorFor('btc'); setShowAmountEditor(false); }}
        initialSats={amountEditorFor === 'btc' ? amountSat : undefined}
        initialAssetValue={amountEditorFor !== 'btc' ? assetAmount || undefined : undefined}
        asset={amountEditorFor === 'spark' && sparkToken
          ? { unit: sparkToken.ticker, maxUnits: sparkToken.available / 10 ** sparkToken.precision, availableLabel: `${formatSpend(sparkToken.available, sparkToken)} available`, decimals: sparkToken.precision }
          : amountEditorFor === 'rgb' && rgbAsset
            ? rgbAsset.available === undefined ? { unit: rgbAsset.ticker, decimals: rgbAsset.precision } : { unit: rgbAsset.ticker, maxUnits: rgbAsset.available / 10 ** rgbAsset.precision, availableLabel: `${formatSpend(rgbAsset.available, rgbAsset)} available`, decimals: rgbAsset.precision }
            : undefined}
        maxSats={amountEditorFor === 'btc' ? totalSpendable : undefined}
        sourceLabel={amountEditorFor === 'btc' ? spendableSummary.sourceLabel : undefined}
        rates={rates} bitcoinUnit={bitcoinUnit}
        onConfirm={sats => { continueNow.current = continueAfterAmount.current && sats > 0; setAmountSat(sats > 0 ? sats : undefined); setShowAmountEditor(false); }}
        onConfirmAssetUnits={u => { setAssetAmount(u > 0 ? String(u) : ''); setShowAmountEditor(false); }} />
      <NostrContactsSelector visible={showContacts} onClose={() => setShowContacts(false)} onConnectNostr={() => navigation.navigate('NostrSettings')}
        onSelectContact={c => { setShowContacts(false); const dest = c.lightning_address || c.node_pubkey; if (dest) { setInput(dest); setContactName(c.name); } }} />
      {(() => {
        const sentVisual = target?.kind === 'rgb'
          ? { kind: 'rgb' as const, subNetwork: undefined }
          : resolvePaymentVisual(celebrateAttempt?.accountName || celebrateAttempt?.provider, celebrateAttempt?.destinationRail);
        return (
          <PaymentSuccessOverlay
            visible={!!celebrateAttempt}
            visual={sentVisual.kind}
            visualSubNetwork={sentVisual.subNetwork}
            title="Sent"
            amountLabel={celebrateAttempt?.recipient}
            fiatLabel={fiatOfAttempt(celebrateAttempt)}
            subtitle={celebrateAttempt?.recipientName ? `to ${celebrateAttempt.recipientName}` : undefined}
            rows={celebrateAttempt ? [
              { label: 'From', value: celebrateAttempt.accountName || celebrateAttempt.provider || '' },
              { label: 'Total', value: celebrateAttempt.total },
              ...(celebrateAttempt.feeDisplay ? [{ label: feeLabel(celebrateAttempt), value: celebrateAttempt.feeDisplay }] : []),
            ] : []}
            onDone={() => { setCelebrateAttempt(null); navigation.goBack(); }}
            secondary={{ label: 'See receipt', onPress: () => { setCelebrateAttempt(null); setReceiptExpanded(true); } }}
          />
        );
      })()}
    </SafeAreaView>
  );
}
