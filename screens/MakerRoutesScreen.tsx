import { useForegroundClock } from '../hooks/useForegroundClock';
import { MakerRouteList } from '../components/payments/MakerRouteList';
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { ScreenHeader } from '../components/ScreenHeader';
import { ReceiveRequestActions } from '../components/receive/ReceiveRequestActions';
import { useAppTheme } from '../theme/ThemeProvider';
import { useAppSelector } from '../store/hooks';
import { arkadeReceiveOptions, receiveAccountChain, kaleidoswapMakerUrl } from '../services/kaleidoPay/connect';
import { getPayOptions } from '../services/kaleidoPay/payOptions';
import { createArkadeLightningReceive, claimArkadeLightningReceive, type ArkadeLightningReceive } from '../services/kaleidoPay/arkadeIntents';
import { loadMakerCatalog, parseMakerReceiveReceipt, type MakerCatalog, type MakerRoute } from '../services/makerRoutes';
import {
  classifyMakerV2Status,
  createMakerV2ReverseSwap,
  createMakerV2SubmarineSwap,
  estimateMakerRouteOutput,
  fetchMakerV2SwapStatus,
  loadMakerV2Swaps,
  normalizeMakerV2Url,
  resolveDefaultMakerV2Url,
  resumePendingMakerV2Swaps,
  updateMakerV2SwapStatus,
  type MakerV2SwapRecord,
} from '../services/makerV2';
import { LOCKUP_CONFIRMATIONS } from '../services/makerV2Settlement';
import { settleMakerSwapsNow } from '../services/makerV2SettlementLive';
import { protocolManager, rgbAccountAdapter } from '../services/protocols';
import DatabaseService from '../services/DatabaseService';
import { Button } from '../components/Button';

function makerSwapError(error: unknown, fallback = 'Could not create Maker v2 swap.'): string {
  const message = error instanceof Error ? error.message : '';
  const detail = message.replace(/^Maker swap rejected:\s*/i, '');
  if (/invoice_no_route/i.test(message)) {
    return `The maker cannot pay this Lightning invoice. ${detail}`;
  }
  if (/amountless_invoice/i.test(message)) return 'The maker needs a Lightning invoice that includes an amount.';
  if (/invalid_invoice/i.test(message)) return `The maker rejected this invoice. ${detail}`;
  if (/abort/i.test(message)) return 'The maker did not answer in time. Try again.';
  return message || fallback;
}

const PRESET_MAKERS = [
  { label: 'Signet / Mutinynet', url: 'https://maker.signet.kaleidoswap.com' },
  { label: 'Mutinynet Next', url: 'https://maker-next.mutinynet.kaleidoswap.com' },
];


export default function MakerRoutesScreen({ navigation, route }: { navigation: any; route?: { params?: { initialRouteId?: string; initialAmount?: string; network?: MakerCatalog['network'] } } }) {
  const walletId = useAppSelector(s => s.wallet.activeWallet?.id);
  const opts = arkadeReceiveOptions();
  const network = route?.params?.network ?? opts?.network ?? receiveAccountChain('RGB') ?? receiveAccountChain('SPARK') ?? 'mutinynet';
  const url = (opts && opts.network === network ? opts.makerUrl : undefined) ?? kaleidoswapMakerUrl(network, getPayOptions().makerUrl) ?? resolveDefaultMakerV2Url(network);
  // Remount on account/network changes so an old invoice cannot appear for a new wallet.
  return <MakerRoutesSession key={`${walletId}:${network}:${url}`} walletId={walletId} network={network} url={url ?? undefined} initialRouteId={route?.params?.initialRouteId} initialAmount={route?.params?.initialAmount} navigation={navigation} />;
}

function MakerRoutesSession({ walletId, network, url, initialRouteId, initialAmount, navigation }: { walletId?: number; network: MakerCatalog['network']; url?: string; initialRouteId?: string; initialAmount?: string; navigation: any }) {
  const t = useAppTheme(); const focused = useIsFocused();
  const now = useForegroundClock(focused);
  const [customMakerUrl, setCustomMakerUrl] = useState<string | null>(null);
  const [editingMaker, setEditingMaker] = useState(false);
  const [makerDraft, setMakerDraft] = useState('');
  const activeUrl = customMakerUrl ?? url;
  const [catalog, setCatalog] = useState<MakerCatalog>();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  // The Swap screen hands over the route and the amount already chosen there.
  const [amount, setAmount] = useState(initialAmount && /^\d+$/.test(initialAmount) ? initialAmount : ''); const [selection, setSelection] = useState<MakerRoute>();
  const [receipt, setReceipt] = useState<ArkadeLightningReceive>(); const [phase, setPhase] = useState('');
  const [makerSwap, setMakerSwap] = useState<MakerV2SwapRecord>();
  const [savedSwaps, setSavedSwaps] = useState<MakerV2SwapRecord[]>([]);
  const [payingSpark, setPayingSpark] = useState(false);
  const [fundingSubmarine, setFundingSubmarine] = useState(false);
  const [journalReady, setJournalReady] = useState(false);
  const flight = useRef(false); const alive = useRef(true);
  const key = `rate-maker-receive:${walletId}:${network}:${url}`;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key).then(raw => {
      if (!active) return;
      if (raw) { setReceipt(parseMakerReceiveReceipt(raw)); }
      setJournalReady(true);
    }).catch(() => { if (active) setError('Could not restore the previous request. Reopen this screen before creating another.'); });
    return () => { active = false; };
  }, [key]);
  const refresh = async (overrideUrl?: string) => {
    const target = overrideUrl ?? activeUrl;
    if (!target) { setError('Configure a maker for this wallet network in Settings.'); return; }
    setBusy(true); setError(''); setCatalog(undefined);
    try {
      const next = await loadMakerCatalog(target, network);
      if (alive.current) {
        setCatalog(next);
        if (initialRouteId) {
          const matched = next.routes.find(r => r.id === initialRouteId && r.action);
          if (matched) setSelection(prev => prev ?? matched);
        }
      }
    }
    catch (e) { if (alive.current) setError(makerSwapError(e, 'Could not load maker routes.')); }
    finally { if (alive.current) setBusy(false); }
  };
  useEffect(() => { if (focused) void refresh(); }, [focused, activeUrl, network]);
  useEffect(() => {
    if (!receipt || !focused) return;
    let stopped = false, running = false;
    const tick = async () => {
      if (stopped || running) return;
      const opts = arkadeReceiveOptions();
      if (!opts || opts.network !== network || opts.makerUrl !== url) return;
      running = true;
      try {
        const next = await claimArkadeLightningReceive(opts.wallet, opts.arkServerUrl, receipt.rfqId);
        if (!stopped && next) { setPhase(next); if (['settled', 'failed', 'refunded', 'cancelled'].includes(next)) stopped = true; }
      } catch { if (!stopped) setPhase('checking'); } finally { running = false; }
    };
    void tick(); const timer = setInterval(() => void tick(), 5000);
    return () => { stopped = true; clearInterval(timer); };
  }, [receipt, focused, network, url]);
  useEffect(() => {
    let active = true;
    const loader = focused ? resumePendingMakerV2Swaps() : loadMakerV2Swaps();
    void loader.then((list) => { if (active) setSavedSwaps(list); });
    return () => { active = false; };
  }, [focused, makerSwap?.id]);

  useEffect(() => {
    if (!makerSwap || !focused) return;
    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await fetchMakerV2SwapStatus(makerSwap.makerUrl, makerSwap.id);
        if (stopped) return;
        setMakerSwap((prev) => (prev && prev.id === makerSwap.id ? { ...prev, status: res.status, txid: res.txid ?? prev.txid } : prev));
        await updateMakerV2SwapStatus(makerSwap.id, res.status, res.txid);
        // Claiming and refunding happen in the wallet's own pass; show what it has done so far.
        void settleMakerSwapsNow();
        const saved = (await loadMakerV2Swaps()).find((sw) => sw.id === makerSwap.id);
        if (saved && !stopped) setMakerSwap((prev) => (prev && prev.id === saved.id ? ({ ...prev, ...saved } as MakerV2SwapRecord) : prev));
        if (['transaction.claimed', 'invoice.settled', 'swap.expired', 'transaction.refunded', 'transaction.failed'].includes(res.status)) {
          stopped = true;
        }
      } catch { /* transient poll failure */ }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => { stopped = true; clearInterval(timer); };
  }, [makerSwap?.id, makerSwap?.makerUrl, focused]);

  const generateMakerV2 = async () => {
    if (flight.current || !activeUrl || !selection) return;
    const rawAmt = /^\d+$/.test(amount.trim()) ? Number(amount.trim()) : NaN;
    if (!Number.isSafeInteger(rawAmt) || rawAmt < selection.min || rawAmt > selection.max) {
      setError(`Enter a whole amount between ${selection.min.toLocaleString('en-US')} and ${selection.max.toLocaleString('en-US')}.`);
      return;
    }
    flight.current = true; setBusy(true); setError('');
    try {
      const wallet = await DatabaseService.getInstance().getActiveWallet().catch(() => null);
      const mnemonic = wallet?.encrypted_mnemonic ?? null;
      if (selection.action === 'reverse-v2') {
        const created = await createMakerV2ReverseSwap({
          makerUrl: activeUrl,
          from: selection.rawFrom,
          to: selection.rawTo,
          invoiceAmount: rawAmt,
          pairHash: selection.pairHash,
          mnemonic,
          network,
        });
        if (alive.current) setMakerSwap(created);
      } else if (selection.action === 'submarine-v2') {
        // Where the Lightning side lands: Spark when it is on the maker's network, else Arkade
        // (through a swap provider, whose invoice asks the maker for slightly more).
        let invoice = '';
        const spark: any = protocolManager.getAdapterIfAvailable('SPARK');
        if (spark?.isConnected?.() && typeof spark.createInvoice === 'function' && receiveAccountChain('SPARK') === network) {
          // Spark's adapter treats a missing BTC_LN layer as a Spark address invoice.
          // The maker only accepts a BOLT11 Lightning invoice.
          const invResult = await spark.createInvoice({
            layer: 'BTC_LN',
            amount: rawAmt,
            description: `KaleidoSwap ${selection.from} → ${selection.to}`,
          });
          invoice = typeof invResult === 'string' ? invResult : (invResult?.invoice ?? invResult?.paymentRequest ?? '');
        } else {
          const arkade = arkadeReceiveOptions();
          if (!arkade || arkade.network !== network) {
            throw new Error('This swap pays out over Lightning, and no account on this network can receive it. Connect Arkade first.');
          }
          invoice = (await createArkadeLightningReceive(arkade, rawAmt)).invoice;
        }
        if (!invoice) throw new Error('Could not create the Lightning invoice for this swap.');
        if (!/^(lnbc|lntbs|lntb|lnbcrt)/i.test(invoice.trim())) {
          throw new Error('The receiving account did not return a Lightning invoice for this swap.');
        }
        const created = await createMakerV2SubmarineSwap({
          makerUrl: activeUrl,
          from: selection.rawFrom,
          to: selection.rawTo,
          invoice,
          pairHash: selection.pairHash,
          mnemonic,
          network,
        });
        if (alive.current) setMakerSwap(created);
      }
    } catch (e) {
      if (alive.current) setError(makerSwapError(e));
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const fundSubmarineOnchain = async () => {
    if (!makerSwap || makerSwap.kind !== 'submarine' || fundingSubmarine) return;
    if (makerSwap.from !== 'BTC') {
      setError(`Send ${makerSwap.from} to the lockup address using your RGB wallet.`);
      return;
    }
    const rgb: any = rgbAccountAdapter();
    if (!rgb?.isConnected?.() || typeof rgb.sendBtcOnchain !== 'function') {
      setError('RGB on-chain wallet is not connected. Fund the lockup address from any on-chain wallet.');
      return;
    }
    setFundingSubmarine(true); setError('');
    try {
      // The wallet adapters send bitcoin with sendBtcOnchain; sendTransaction is the native account's, one layer below.
      const sent = await rgb.sendBtcOnchain({ address: makerSwap.address, amount: makerSwap.expectedAmount });
      const txid = typeof sent === 'string' ? sent : sent?.txid;
      if (alive.current && typeof txid === 'string' && txid) {
        setMakerSwap((prev) => (prev && prev.id === makerSwap.id ? { ...prev, txid, status: 'transaction.mempool' } : prev));
        await updateMakerV2SwapStatus(makerSwap.id, 'transaction.mempool', txid);
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'On-chain funding failed.');
    } finally {
      if (alive.current) setFundingSubmarine(false);
    }
  };

  const payReverseWithSpark = async () => {
    if (!makerSwap || makerSwap.kind !== 'reverse' || payingSpark) return;
    const spark: any = protocolManager.getAdapterIfAvailable('SPARK');
    if (!spark?.isConnected?.() || typeof spark.payInvoice !== 'function') {
      setError('Spark is not connected. Pay the invoice from any Lightning wallet.');
      return;
    }
    setPayingSpark(true); setError('');
    try {
      await spark.payInvoice({ invoice: makerSwap.invoice });
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Spark payment failed.');
    } finally {
      if (alive.current) setPayingSpark(false);
    }
  };

  const choose = (r: MakerRoute) => {
    if (receipt || makerSwap) { setError('Check the existing request before creating another.'); return; }
    if (r.action === 'send-arkade') navigation.navigate('Send', { makerNetwork: network, makerUrl: url });
    else setSelection(r);
  };
  const generate = async () => {
    if (flight.current || receipt || !journalReady || !url || !selection || walletId == null) return;
    const sats = /^\d+$/.test(amount) ? Number(amount) : NaN;
    if (!Number.isSafeInteger(sats) || sats < selection.min || sats > selection.max) { setError('Enter a whole-satoshi amount within the published range.'); return; }
    flight.current = true; setBusy(true); setError('');
    try {
      const current = await loadMakerCatalog(url, network);
      const fresh = current.routes.find(r => r.id === selection.id && r.action === 'receive-arkade');
      if (!fresh) throw new Error('This route is no longer available.');
      if (sats < fresh.min || sats > fresh.max) throw new Error('The maker changed its limits. Refresh routes and review the amount.');
      const opts = arkadeReceiveOptions();
      if (!opts || opts.network !== network || opts.makerUrl !== url) throw new Error('The Arkade wallet or maker changed. Reopen this screen.');
      const next = await createArkadeLightningReceive({ ...opts, providerId: 'kaleidoswap' }, sats);
      // SDK persists recovery before it returns; retain the public invoice for UI restoration too.
      if (alive.current) { setReceipt(next); setPhase('prepared'); }
      await AsyncStorage.setItem(key, JSON.stringify(next));
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Could not create the request.'); }
    finally { flight.current = false; if (alive.current) setBusy(false); }
  };
  const connected = !!arkadeReceiveOptions() && walletId != null;
  const text = { color: t.colors.text.primary, fontSize: t.typography.fontSize.base };
  return <SafeAreaView style={{ flex: 1, backgroundColor: t.colors.background.primary }}>
    <ScreenHeader title="Maker routes" subtitle={`KaleidoSwap · ${network}`} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.spacing[4], gap: t.spacing[4] }}>
      <Text style={{ ...text, fontSize: t.typography.fontSize['2xl'], fontWeight: '700' }}>Move between networks</Text>
      <Text style={{ color: t.colors.text.secondary }}>Choose an available route. Review the complete total before paying.</Text>
      {!receipt && !makerSwap && (
        <View style={{ gap: t.spacing[2], padding: t.spacing[3], borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface.primary }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}>
            <Text style={{ color: t.colors.text.secondary, flex: 1 }} numberOfLines={1}>Maker: {activeUrl ?? 'Not set'}</Text>
            <TouchableOpacity accessibilityRole="button" onPress={() => { setMakerDraft(activeUrl ?? ''); setEditingMaker((v) => !v); }}>
              <Text style={{ color: t.colors.primary[500], fontWeight: '600' }}>{editingMaker ? 'Close' : 'Switch'}</Text>
            </TouchableOpacity>
          </View>
          {editingMaker && (
            <View style={{ gap: t.spacing[2] }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing[2] }}>
                {PRESET_MAKERS.map((p) => (
                  <TouchableOpacity key={p.url} accessibilityRole="button" onPress={() => { setCustomMakerUrl(p.url); setEditingMaker(false); }} style={{ paddingHorizontal: t.spacing[3], paddingVertical: 6, borderRadius: t.borderRadius.full, backgroundColor: t.colors.background.primary }}>
                    <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>{p.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                accessibilityLabel="Custom maker HTTPS URL"
                autoCapitalize="none"
                autoCorrect={false}
                value={makerDraft}
                onChangeText={setMakerDraft}
                placeholder="https://maker.signet.kaleidoswap.com"
                placeholderTextColor={t.colors.text.tertiary}
                style={{ ...text, minHeight: 44, padding: t.spacing[2.5], backgroundColor: t.colors.background.primary, borderRadius: t.borderRadius.md }}
              />
              <Button title="Use maker URL" variant="secondary" onPress={() => {
                try {
                  const normalized = normalizeMakerV2Url(makerDraft).replace(/\/v2$/, '');
                  setCustomMakerUrl(normalized);
                  setEditingMaker(false);
                  setError('');
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Invalid maker URL.');
                }
              }} />
            </View>
          )}
        </View>
      )}
      {!!error && <Text accessibilityRole="alert" style={{ color: t.colors.error[500] }}>{error}</Text>}
      {busy && <ActivityIndicator accessibilityLabel="Loading maker" />}
      {!receipt && !makerSwap && !selection && catalog && <MakerRouteList catalog={catalog} connected={connected} onChoose={choose} />}
      {!receipt && !makerSwap && selection && <View style={{ gap: t.spacing[3], padding: t.spacing[4], borderRadius: t.borderRadius.xl, backgroundColor: t.colors.surface.primary }}>
        <Text style={{ ...text, fontWeight: '700' }}>{selection.from} → {selection.to}</Text>
        <Text style={{ color: t.colors.text.secondary }}>
          {selection.action === 'receive-arkade'
            ? 'Amount to receive in Arkade (sats)'
            : selection.action === 'reverse-v2'
              ? `Lightning amount to swap (sats, ${selection.min.toLocaleString('en-US')}–${selection.max.toLocaleString('en-US')})`
              : `Lightning amount to receive (sats, ${selection.min.toLocaleString('en-US')}–${selection.max.toLocaleString('en-US')})`}
        </Text>
        <TextInput accessibilityLabel={selection.action === 'receive-arkade' ? 'Amount to receive in Arkade sats' : 'Swap amount'} keyboardType="number-pad" value={amount} onChangeText={setAmount} placeholder={String(selection.min)} placeholderTextColor={t.colors.text.tertiary} style={{ ...text, minHeight: 48, padding: t.spacing[3], backgroundColor: t.colors.background.primary, borderRadius: t.borderRadius.lg }} />
        {/^\d+$/.test(amount.trim()) && Number(amount.trim()) > 0 && (() => {
          const est = estimateMakerRouteOutput(Number(amount.trim()), selection.rate, selection.feePercent);
          return <Text style={{ color: t.colors.text.secondary }}>Estimated receive: {est.receive.toFixed(selection.rawTo === 'USDT-RGB' ? 2 : 0)} {selection.rawTo === 'BTC' || selection.rawTo === 'ARKD' || selection.rawTo === 'L-BTC' ? 'sats' : selection.rawTo} · Maker fee {selection.feePercent}%</Text>;
        })()}
        <Button
          title={selection.action === 'receive-arkade' ? 'Generate Lightning request' : 'Create swap'}
          loading={busy}
          disabled={busy || (selection.action === 'receive-arkade' && !journalReady)}
          onPress={() => void (selection.action === 'receive-arkade' ? generate() : generateMakerV2())}
        />
        <TouchableOpacity accessibilityRole="button" onPress={() => { setSelection(undefined); setAmount(''); setError(''); }} style={{ minHeight: 40, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: t.colors.text.secondary }}>Choose another route</Text>
        </TouchableOpacity>
      </View>}
      {makerSwap && (() => {
        const swapPhase = classifyMakerV2Status(makerSwap.kind, makerSwap.status);
        const phaseColor = swapPhase === 'settled'
          ? t.colors.success[500]
          : swapPhase === 'ready_to_claim' || swapPhase === 'refundable'
            ? t.colors.warning[500]
            : swapPhase === 'failed'
              ? t.colors.error[500]
              : t.colors.primary[500];
        return <View style={{ gap: t.spacing[3], padding: t.spacing[4], borderRadius: t.borderRadius.xl, backgroundColor: t.colors.surface.primary }}>
          <Text style={{ ...text, fontWeight: '700' }}>{makerSwap.kind === 'reverse' ? `Reverse swap · ${makerSwap.from} → ${makerSwap.to}` : `Submarine swap · ${makerSwap.from} → ${makerSwap.to}`}</Text>
          <Text style={{ color: phaseColor, fontWeight: '600' }}>Status: {makerSwap.status} ({swapPhase.replace(/_/g, ' ')})</Text>
          <Text style={{ color: t.colors.text.secondary }}>Swap ID: {makerSwap.id} · Key #{makerSwap.keyIndex}</Text>
          {makerSwap.kind === 'reverse' ? (
            <>
              <Text style={text}>Pay {makerSwap.invoiceAmount.toLocaleString('en-US')} sats → receive {makerSwap.onchainAmount.toLocaleString('en-US')} ({makerSwap.to})</Text>
              <ReceiveRequestActions value={makerSwap.invoice} network={network} showValue />
              {swapPhase === 'pending' && receiveAccountChain('SPARK') === network && <Button title="Pay invoice with Spark" loading={payingSpark} onPress={() => void payReverseWithSpark()} />}
              {swapPhase === 'pending' && <Button title="Pay from this wallet" variant={receiveAccountChain('SPARK') === network ? 'secondary' : 'primary'} onPress={() => navigation.navigate('Send', { prefilledAddress: makerSwap.invoice })} />}
              {makerSwap.claimTxid
                ? <Text style={{ color: t.colors.success[500] }}>Claimed to your on-chain wallet. It shows in your balance once confirmed.</Text>
                : swapPhase === 'ready_to_claim'
                  ? <Text style={{ color: t.colors.text.secondary }}>The maker locked the bitcoin. This wallet claims it after {LOCKUP_CONFIRMATIONS} confirmations; keep the app open or come back later.</Text>
                  : null}
              {!!makerSwap.claimTxid && <Text style={{ color: t.colors.text.secondary }}>Claim: {makerSwap.claimTxid}</Text>}
            </>
          ) : (
            <>
              <Text style={text}>Send {makerSwap.expectedAmount.toLocaleString('en-US')} to lockup address:</Text>
              <ReceiveRequestActions value={makerSwap.address} network={network} showValue />
              {makerSwap.from === 'BTC' && swapPhase === 'pending' && (
                <Button title="Fund lockup from on-chain wallet" loading={fundingSubmarine} onPress={() => void fundSubmarineOnchain()} />
              )}
              {makerSwap.refundTxid
                ? <Text style={{ color: t.colors.success[500] }}>Taken back to your on-chain wallet. It shows in your balance once confirmed.</Text>
                : swapPhase === 'refundable' && !!makerSwap.txid
                  ? <Text style={{ color: t.colors.warning[500] }}>The maker did not pay. This wallet takes the bitcoin back by itself from block {makerSwap.timeoutBlockHeight || '—'}.</Text>
                  : swapPhase === 'refundable'
                    ? <Text style={{ color: t.colors.text.secondary }}>This swap ended without a payment. Nothing was locked.</Text>
                    : null}
              {!!makerSwap.refundTxid && <Text style={{ color: t.colors.text.secondary }}>Refund: {makerSwap.refundTxid}</Text>}
            </>
          )}
          {!!makerSwap.settleError && <Text accessibilityRole="alert" style={{ color: t.colors.error[500] }}>{makerSwap.settleError}</Text>}
          {!!makerSwap.txid && <Text style={{ color: t.colors.text.secondary }}>Txid: {makerSwap.txid}</Text>}
          <Button title="Close swap view" variant="secondary" onPress={() => { setMakerSwap(undefined); setSelection(undefined); setAmount(''); }} />
        </View>;
      })()}
      {!receipt && !makerSwap && savedSwaps.length > 0 && <View style={{ gap: t.spacing[2] }}>
        <Text style={{ color: t.colors.text.secondary, fontWeight: '600' }}>Recent Maker v2 swaps</Text>
        {savedSwaps.slice(0, 5).map((sw) => (
          <TouchableOpacity key={sw.id} accessibilityRole="button" onPress={() => setMakerSwap(sw)} style={{ padding: t.spacing[3], borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface.primary, gap: 4 }}>
            <Text style={{ color: t.colors.text.primary, fontWeight: '600' }}>{sw.from} → {sw.to} ({sw.kind})</Text>
            <Text style={{ color: t.colors.text.secondary }}>{sw.status} · {sw.id}</Text>
          </TouchableOpacity>
        ))}
      </View>}
      {receipt && <View style={{ gap: t.spacing[3] }}>
        <Text style={text}>{phase === 'settled' ? 'Received in Arkade' : phase === 'funded' ? 'Payment received · claiming' : phase === 'checking' ? 'Connection interrupted · checking saved request' : ['failed', 'refunded', 'cancelled'].includes(phase) ? 'Request closed' : 'Waiting for payment or confirmation'}</Text>
        <Text style={text}>You receive {receipt.amountSats.toLocaleString('en-US')} sats · sender pays {receipt.payAmountSats.toLocaleString('en-US')} sats</Text>
        <Text style={{ color: t.colors.text.secondary }}>Provider: {receipt.provider}. Requests are restored after reopening.</Text>
        {receipt.expiresAt * 1000 <= now && phase !== 'settled' && <Text style={{ color: t.colors.text.secondary }}>Payment window closed. Checking the existing swap; do not pay this invoice again.</Text>}
        {receipt.expiresAt * 1000 > now && phase !== 'settled' && !['failed', 'refunded', 'cancelled'].includes(phase) && <ReceiveRequestActions value={receipt.invoice} network={network} showValue />}
        {['settled', 'failed', 'refunded', 'cancelled'].includes(phase) && <TouchableOpacity accessibilityRole="button" onPress={() => { void AsyncStorage.removeItem(key).then(() => { setReceipt(undefined); setSelection(undefined); setPhase(''); }).catch(() => setError('Could not close the saved request.')); }} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={{ color: t.colors.primary[500] }}>Done</Text></TouchableOpacity>}
      </View>}
      {!busy && !receipt && <TouchableOpacity accessibilityRole="button" onPress={() => void refresh()} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={{ color: t.colors.primary[500] }}>Refresh routes</Text></TouchableOpacity>}
    </ScrollView>
  </SafeAreaView>;
}
