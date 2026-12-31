import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Button } from '../components/Button';
import { Callout } from '../components/Callout';
import { PressableScale } from '../components/PressableScale';
import { ScreenHeader } from '../components/ScreenHeader';
import { Sheet } from '../components/Sheet';
import { AssetCoin } from '../components/AssetCoin';
import { HoldToConfirm } from '../components/HoldToConfirm';
import { NetworkIcon } from '../components/NetworkIcon';
import { SwapAssetSheet } from '../components/payments/SwapAssetSheet';
import { SwapStatus } from '../components/payments/SwapStatus';
import { usePayAccounts } from '../services/kaleidoPay/connect';
import {
  estimateMove, followMoves, isMoveOpen, loadMoves, maxMove, moveAccounts, moveRoute, moveTargets, quoteMove, startMove, MOVE_ACCOUNT_NAME,
  type Move, type MoveAccount, type MoveBalance, type MoveQuote,
} from '../services/moveFunds';
import { useAppSelector } from '../store/hooks';
import { motion } from '../theme';
import { useAppTheme } from '../theme/ThemeProvider';
import { feedback } from '../utils/feedback';
import { moveRow } from '../utils/move-progress';
import { makerMinutes } from '../utils/maker-swap-progress';

const DEBOUNCE_MS = 600;
const POLL_MS = 5_000;
const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export default function MoveFundsScreen({ navigation, route: screen }: { navigation: any; route?: { params?: { from?: MoveAccount } } }) {
  const t = useAppTheme();
  const styles = useMemo(() => createStyles(t), [t]);
  const walletId = useAppSelector(s => s.wallet.activeWallet?.id);
  usePayAccounts(walletId); // Spark's on-chain withdrawal pays only while this is open

  const [accounts, setAccounts] = useState<MoveBalance[] | null>(null);
  const [from, setFrom] = useState<MoveAccount | null>(null);
  const [to, setTo] = useState<MoveAccount | null>(null);
  const [typed, setTyped] = useState('');
  const [cost, setCost] = useState<{ key: string; feeSat?: number; estimated?: boolean; error?: string } | null>(null);
  const [filling, setFilling] = useState(false);
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const [review, setReview] = useState<{ quote?: MoveQuote; error?: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [moves, setMoves] = useState<Move[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const address = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    const [nextAccounts, nextMoves] = await Promise.all([moveAccounts(), loadMoves().catch(() => null)]);
    if (!alive.current) return;
    setAccounts(nextAccounts);
    if (nextMoves) setMoves(nextMoves);
  }, []);
  useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false; }; }, [refresh, walletId]);

  const open = moves.some(isMoveOpen);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => { void followMoves().then(refresh).catch(() => undefined); }, POLL_MS);
    return () => clearInterval(timer);
  }, [open, refresh]);

  // Start from the account that holds the most, unless the screen was opened for one.
  useEffect(() => {
    if (!accounts || (from && accounts.some(a => a.account === from))) return;
    const usable = accounts.filter(a => moveTargets(accounts, a.account).length);
    const first = usable.find(a => a.account === screen?.params?.from) ?? [...usable].sort((a, b) => (b.sats ?? 0) - (a.sats ?? 0))[0];
    setFrom(first?.account ?? null);
    setTo(first ? moveTargets(accounts, first.account)[0].account : null);
  }, [accounts, from, screen?.params?.from]);

  const balanceOf = (account: MoveAccount | null) => accounts?.find(a => a.account === account)?.sats ?? null;
  const route = from && to ? moveRoute(from, to) : undefined;
  const amount = /^\d+$/.test(typed) ? Number(typed) : 0;
  const held = balanceOf(from);
  const tooMuch = held !== null && amount > held;
  const key = `${from}:${to}:${amount}`;
  const price = cost?.key === key ? cost : null;
  const network = accounts?.find(a => a.account === from)?.network ?? 'mainnet';
  const wait = route?.instant ? 'a few seconds' : `about ${makerMinutes(from === 'onchain' && to === 'spark' ? 3 : 1, network)} min`;

  useEffect(() => {
    if (!from || !to || !amount || tooMuch) return;
    let closed = false;
    const timer = setTimeout(() => {
      estimateMove({ from, to, sats: amount, onchainAddress: address.current }).then(
        found => { if (!closed) setCost({ key, ...found }); },
        error => { if (!closed) setCost({ key, error: message(error, 'The cost could not be read. Try again.') }); },
      );
    }, DEBOUNCE_MS);
    return () => { closed = true; clearTimeout(timer); };
  }, [from, to, amount, tooMuch, key]);

  const fill = async (part: number) => {
    if (!from || !to || !held) return;
    feedback.tap();
    const mine = ++asked.current;
    setFilling(true);
    try {
      const most = await maxMove(from, to, held, address.current);
      if (alive.current && mine === asked.current) setTyped(String(Math.floor(most * part)));
    } catch (error) {
      if (alive.current && mine === asked.current) setCost({ key, error: message(error, 'The most you can move could not be read.') });
    } finally { if (alive.current && mine === asked.current) setFilling(false); }
  };

  const turns = useSharedValue(0);
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${turns.value * 180}deg` }] }));
  const flip = () => {
    if (!from || !to) return;
    feedback.tap();
    turns.value = withSpring(turns.value + 1, motion.springSnappy);
    asked.current += 1;
    setFilling(false);
    setFrom(to); setTo(from); setTyped('');
  };

  const choose = (account: MoveAccount) => {
    feedback.tap();
    asked.current += 1;
    setFilling(false);
    if (picker === 'to') setTo(account);
    else {
      const targets = moveTargets(accounts!, account);
      setFrom(account);
      if (!targets.some(a => a.account === to)) setTo(targets[0]?.account ?? null);
      if (account !== from) setTyped('');
    }
    setPicker(null);
  };

  const reviewing = useRef(0);
  const openReview = async () => {
    if (!from || !to || !amount) return;
    Keyboard.dismiss();
    const mine = ++reviewing.current;
    const current = () => alive.current && mine === reviewing.current;
    setReview({});
    try {
      const quote = await quoteMove({ from, to, sats: amount, onchainAddress: address.current, binding: true });
      if (to === 'onchain') address.current = quote.address;
      if (current()) setReview({ quote });
    } catch (error) { if (current()) setReview({ error: message(error, 'This move is not available right now.') }); }
  };
  const closeReview = () => { if (!sending) { reviewing.current += 1; setReview(null); } };

  const confirm = async () => {
    const quote = review?.quote;
    if (!quote || sending) return;
    setSending(true);
    try {
      const move = await startMove(quote, { from: balanceOf(quote.from) ?? 0, to: balanceOf(quote.to) ?? 0 });
      feedback.swap();
      setMoves(known => [move, ...known.filter(m => m.id !== move.id)]);
      setShown(move.id);
      setTyped('');
    } catch (error) {
      feedback.error();
      setReview({ error: message(error, 'The move did not start.') });
      setSending(false);
      return;
    }
    address.current = undefined; // the next move gets an address of its own
    setReview(null);
    setSending(false);
    void refresh();
  };

  const row = (label: string, value: string, strong = false) => (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, strong && { fontWeight: '700' }]}>{value}</Text>
    </View>
  );
  const through = route && (
    <View style={styles.row}>
      <Text style={styles.label}>Goes through</Text>
      <View style={styles.through}><NetworkIcon network={route.icon} size={18} /><Text style={styles.value}>{route.via}</Text></View>
    </View>
  );
  const costLabel = route?.instant ? 'Cost' : 'Network fee';

  const accountRow = (side: 'from' | 'to', account: MoveAccount | null) => {
    const balance = balanceOf(account);
    return (
      <PressableScale scaleTo={0.98} style={styles.account} onPress={() => { feedback.tap(); setPicker(side); }} accessibilityRole="button"
        accessibilityLabel={`${side === 'from' ? 'From' : 'To'} ${account ? MOVE_ACCOUNT_NAME[account] : ''}. Change account`}>
        {!!account && <Animated.View key={account} entering={FadeIn}><AssetCoin ticker="BTC" network={MOVE_ACCOUNT_NAME[account]} size={42} /></Animated.View>}
        <View style={styles.fill}>
          <Text style={styles.small}>{side === 'from' ? 'From' : 'To'}</Text>
          <Text style={styles.name}>{account ? MOVE_ACCOUNT_NAME[account] : 'Choose'}</Text>
        </View>
        <Text style={styles.label}>{balance === null ? '—' : sats(balance)}</Text>
        <Ionicons name="chevron-down" size={16} color={t.colors.text.secondary} />
      </PressableScale>
    );
  };

  const visible = moves.find(m => m.id === shown);
  const recent = moves.filter(isMoveOpen);
  const options = accounts && picker ? (picker === 'from' ? accounts.filter(a => moveTargets(accounts, a.account).length) : from ? moveTargets(accounts, from) : []) : [];
  const quote = review?.quote;
  const quotedRoute = quote && moveRoute(quote.from, quote.to);
  const short = held !== null && !!price?.feeSat && amount + price.feeSat > held;

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <ScreenHeader title="Move funds" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
        {!accounts ? <ActivityIndicator color={t.colors.primary[500]} accessibilityLabel="Loading your accounts" />
          : !from ? <>
            <Callout tone="info" message="Moving funds needs two bitcoin accounts on the same network. Turn on another one in Settings." />
            <Button title="Open Settings" variant="secondary" fullWidth size="lg" onPress={() => navigation.navigate('Settings')} />
          </> : <>
            <View style={styles.card}>
              {accountRow('from', from)}
              <View style={styles.split}>
                <View style={styles.line} />
                <PressableScale scaleTo={0.9} style={styles.flip} onPress={flip} accessibilityRole="button" accessibilityLabel="Flip direction">
                  <Animated.View style={turned}><Ionicons name="swap-vertical" size={20} color={t.colors.primary[500]} /></Animated.View>
                </PressableScale>
              </View>
              {accountRow('to', to)}
            </View>

            <View style={[styles.card, { gap: t.spacing[3] }]}>
              <View style={styles.row}>
                <Text style={styles.label}>Amount</Text>
                {!!held && <View style={styles.presets}>
                  {([['25%', 0.25], ['50%', 0.5], ['MAX', 1]] as const).map(([label, part]) => (
                    <PressableScale key={label} scaleTo={0.92} hitSlop={8} disabled={filling} style={styles.preset} onPress={() => { void fill(part); }}
                      accessibilityRole="button" accessibilityLabel={`Move ${label}`}>
                      <Text style={styles.presetText}>{label}</Text>
                    </PressableScale>
                  ))}
                </View>}
              </View>
              <View style={styles.amountRow}>
                <TextInput value={typed} onChangeText={text => { asked.current += 1; setFilling(false); if (/^\d{0,10}$/.test(text)) setTyped(text); }}
                  placeholder="0" placeholderTextColor={t.colors.text.tertiary} keyboardType="number-pad" accessibilityLabel="Amount to move in sats" style={styles.amount} />
                {filling ? <ActivityIndicator size="small" color={t.colors.primary[500]} /> : <Text style={styles.label}>sats</Text>}
              </View>
              {(tooMuch || short) && <Text style={[styles.small, { color: t.colors.warning[500] }]}>
                {tooMuch ? `You have ${sats(held!)} in ${MOVE_ACCOUNT_NAME[from]}.` : `This move needs ${sats(amount + price!.feeSat!)} with its cost. You have ${sats(held!)}.`}
              </Text>}
            </View>

            {!!route && <Animated.View key={`${from}:${to}`} entering={FadeInDown.springify().damping(motion.spring.damping)} style={[styles.card, { gap: t.spacing[3] }]}>
              {through}
              {!!amount && !tooMuch && !price?.error && row(costLabel, price?.feeSat === undefined ? 'Checking…' : `${price.estimated ? '≈ ' : ''}${sats(price.feeSat)}`)}
              {price?.feeSat !== undefined && row(`Leaves ${MOVE_ACCOUNT_NAME[from]}`, `${price.estimated ? '≈ ' : ''}${sats(amount + price.feeSat)}`)}
              {row('Arrives in', wait)}
            </Animated.View>}
            {!!price?.error && <Callout tone="warning" message={price.error} />}

            <Button title={amount ? 'Review' : 'Enter amount'} variant="primary" fullWidth size="lg" disabled={!amount || !to || tooMuch || short || price?.feeSat === undefined} onPress={() => { void openReview(); }} />

            {recent.map(move => (
              <PressableScale key={move.id} scaleTo={0.98} style={[styles.card, styles.open]} onPress={() => { feedback.tap(); setShown(move.id); }}
                accessibilityRole="button" accessibilityLabel={`Move in progress, ${sats(move.sats)} from ${MOVE_ACCOUNT_NAME[move.from]} to ${MOVE_ACCOUNT_NAME[move.to]}`}>
                <AssetCoin ticker="BTC" network={MOVE_ACCOUNT_NAME[move.to]} size={36} />
                <View style={styles.fill}>
                  <Text style={styles.value}>{MOVE_ACCOUNT_NAME[move.from]} → {MOVE_ACCOUNT_NAME[move.to]}</Text>
                  <Text style={styles.small}>{moveRow(move).label}</Text>
                </View>
                <Text style={styles.value}>{sats(move.sats)}</Text>
              </PressableScale>
            ))}
          </>}
      </ScrollView>

      <SwapAssetSheet visible={!!picker} title={picker === 'to' ? 'Where to?' : 'From which account?'} onClose={() => setPicker(null)}
        selectedId={(picker === 'to' ? to : from) ?? undefined} onSelect={id => choose(id as MoveAccount)}
        options={options.map(a => {
          const way = picker === 'to' && from ? moveRoute(from, a.account) : undefined;
          return { id: a.account, ticker: 'BTC', name: MOVE_ACCOUNT_NAME[a.account], badge: MOVE_ACCOUNT_NAME[a.account],
            network: way ? (way.instant ? 'Seconds, small cost' : 'Minutes, network fee') : undefined, balance: a.sats === null ? undefined : sats(a.sats) };
        })} />

      <Sheet visible={!!review} title="Review move" onClose={closeReview}>
        <View style={{ gap: t.spacing[4], flexShrink: 1 }}>
          {review?.error ? <>
            <Callout tone="warning" message={review.error} />
            <Button title="Check again" variant="secondary" fullWidth size="lg" onPress={() => { void openReview(); }} />
          </> : !quote || !quotedRoute ? (
            <View style={styles.checking}><ActivityIndicator color={t.colors.primary[500]} /><Text style={styles.label}>Checking the price…</Text></View>
          ) : <>
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: t.spacing[4] }} showsVerticalScrollIndicator={false}>
            <View style={styles.card}>
              {([[quote.from, 'From', -quote.totalSat], [quote.to, 'To', quote.sats]] as const).map(([account, label, change], i) => (
                <View key={account}>
                  {i > 0 && <View style={[styles.line, { marginVertical: t.spacing[3] }]} />}
                  <View style={styles.account}>
                    <AssetCoin ticker="BTC" network={MOVE_ACCOUNT_NAME[account]} size={42} />
                    <View style={styles.fill}>
                      <Text style={styles.small}>{label} {MOVE_ACCOUNT_NAME[account]}</Text>
                      <Text style={styles.name}>{change < 0 ? '−' : '+'}{sats(Math.abs(change))}</Text>
                      {balanceOf(account) !== null && <Text style={styles.small}>Then {sats(Math.max(0, balanceOf(account)! + change))}</Text>}
                    </View>
                  </View>
                </View>
              ))}
            </View>
            <View style={[styles.card, { gap: t.spacing[3] }]}>
              {through}
              {row(costLabel, sats(quote.feeSat), true)}
              {row('Arrives in', wait)}
            </View>
            {!!quotedRoute.later && <Text style={styles.small}>{quotedRoute.later}</Text>}
            {quotedRoute.instant && <View style={styles.tip}>
              <Ionicons name="shield-checkmark-outline" size={18} color={t.colors.primary[500]} />
              <Text style={[styles.small, styles.fill]}>If the move does not complete, your bitcoin comes back to {MOVE_ACCOUNT_NAME[quote.from]}.</Text>
            </View>}
            </ScrollView>
            <HoldToConfirm label="Move" confirmationKey={`${quote.offer.id}:${quote.totalSat}:${quote.expiresAt}`} loading={sending} onConfirm={confirm} />
          </>}
        </View>
      </Sheet>

      <Sheet visible={!!visible} title={visible && isMoveOpen(visible) ? 'Your move' : undefined} onClose={() => setShown(null)}>
        {!!visible && <SwapStatus swap={moveRow(visible)} title={`${sats(visible.sats)} moved`} onDone={() => { setShown(null); navigation.goBack(); }} onLeave={() => { setShown(null); navigation.goBack(); }}>
          {visible.state === 'arrived' && <View style={[styles.card, { gap: t.spacing[3] }]}>
            <Text style={styles.label}>Your balances now</Text>
            {([[visible.from, visible.before?.from], [visible.to, visible.before?.to]] as const).map(([account, was]) => (
              <View key={account} style={styles.account}>
                <AssetCoin ticker="BTC" network={MOVE_ACCOUNT_NAME[account]} size={34} />
                <View style={styles.fill}>
                  <Text style={styles.value}>{MOVE_ACCOUNT_NAME[account]}</Text>
                  {was !== undefined && <Text style={styles.small}>It was {sats(was)}</Text>}
                </View>
                <Text style={styles.value}>{balanceOf(account) === null ? '—' : sats(balanceOf(account)!)}</Text>
              </View>
            ))}
          </View>}
        </SwapStatus>}
      </Sheet>
    </SafeAreaView>
  );
}

const createStyles = (t: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.colors.background.primary },
  body: { padding: t.spacing[4], gap: t.spacing[4] },
  fill: { flex: 1 },
  card: { padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.elevated },
  account: { flexDirection: 'row', alignItems: 'center', gap: t.spacing[4] },
  split: { height: 52, justifyContent: 'center' },
  line: { height: 1, backgroundColor: t.colors.border.light },
  flip: {
    position: 'absolute', right: t.spacing[4], width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
    backgroundColor: t.colors.surface.primary, borderWidth: 1, borderColor: t.colors.border.medium,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3] },
  through: { flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] },
  small: { color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs },
  label: { color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm },
  value: { color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600' },
  name: { color: t.colors.text.primary, fontSize: t.typography.fontSize.lg, fontWeight: '600' },
  presets: { flexDirection: 'row', gap: t.spacing[2] },
  preset: { paddingHorizontal: t.spacing[3], paddingVertical: t.spacing[1.5], borderRadius: t.borderRadius.full, borderWidth: 1, borderColor: t.colors.border.medium },
  presetText: { color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '600' },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] },
  amount: { flex: 1, padding: 0, color: t.colors.text.primary, fontSize: t.typography.fontSize['4xl'], fontWeight: '600' },
  open: { flexDirection: 'row', alignItems: 'center', gap: t.spacing[3] },
  checking: { alignItems: 'center', gap: t.spacing[3], paddingVertical: t.spacing[6] },
  tip: { flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] },
});
