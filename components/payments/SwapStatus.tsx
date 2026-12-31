import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  Easing, FadeInDown, FadeInLeft, FadeInRight, ZoomIn, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import { motion } from '../../theme';
import { useAppTheme } from '../../theme/ThemeProvider';
import type { MakerSwapRow, SwapSide } from '../../utils/maker-swap-progress';
import { AssetCoin } from '../AssetCoin';
import { Button } from '../Button';
import { CopyButton } from '../CopyButton';

const TRACK = 116;

/** A 0 → 1 loop, still under Reduce Motion or while `on` is false. */
function useLoop(on: boolean, duration: number) {
  const reduceMotion = useReducedMotion();
  const value = useSharedValue(0);
  useEffect(() => {
    if (!on || reduceMotion) { value.value = 0; return; }
    value.value = withRepeat(withTiming(1, { duration, easing: Easing.inOut(Easing.ease) }), -1, false);
    return () => cancelAnimation(value);
  }, [on, reduceMotion, duration, value]);
  return value;
}

/** The two coins with a light travelling from what is paid to what arrives. */
export function SwapFlow({ pay, receive, part }: { pay: SwapSide; receive: SwapSide; part: number }) {
  const t = useAppTheme();
  const run = useLoop(true, 1500);
  const filled = useSharedValue(0);
  useEffect(() => { filled.value = withTiming(part, { duration: 900 }); }, [filled, part]);
  const fill = useAnimatedStyle(() => ({ width: filled.value * TRACK }));
  const light = useAnimatedStyle(() => ({ transform: [{ translateX: run.value * (TRACK - 12) }] }));
  return (
    <View style={styles.flow} accessible={false}>
      <AssetCoin ticker={pay.ticker} network={pay.network} size={52} ring={t.colors.surface.primary} />
      <View style={[styles.track, { backgroundColor: t.colors.border.medium }]}>
        <Animated.View style={[styles.trackFill, { backgroundColor: t.colors.primary[500] }, fill]} />
        <Animated.View style={[styles.light, { backgroundColor: t.colors.primary[500], shadowColor: t.colors.primary[500] }, light]} />
      </View>
      <AssetCoin ticker={receive.ticker} network={receive.network} size={52} ring={t.colors.surface.primary} />
    </View>
  );
}

/** What was paid and what arrived, one above the other. */
export function SwapSides({ pay, receive, done, returned }: { pay: SwapSide; receive: SwapSide; done?: boolean; returned?: boolean }) {
  const t = useAppTheme();
  const side = (label: string, { ticker, network, text }: SwapSide) => (
    <View style={[styles.side, { gap: t.spacing[4] }]}>
      <AssetCoin ticker={ticker} network={network} size={44} />
      <View style={styles.fill}>
        <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>{label}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize['2xl'], fontWeight: '600' }}>{text}</Text>
        {!!network && <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>{network}</Text>}
      </View>
    </View>
  );
  return (
    <View style={{ gap: t.spacing[3], padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.elevated }}>
      {side(returned ? 'You paid, now returned' : done ? 'You paid' : 'You pay', pay)}
      <View style={{ height: 1, backgroundColor: t.colors.border.light }} />
      {side(returned ? 'Not received' : done ? 'You received' : 'You receive', receive)}
    </View>
  );
}

/** Both coins meeting around a tick. */
export function SwapCompleted({ pay, receive, title = 'Swap completed' }: { pay: SwapSide; receive: SwapSide; title?: string }) {
  const t = useAppTheme();
  const reduceMotion = useReducedMotion();
  const burst = useSharedValue(0);
  useEffect(() => { if (!reduceMotion) burst.value = withTiming(1, { duration: 900, easing: Easing.out(Easing.ease) }); }, [burst, reduceMotion]);
  const ring = useAnimatedStyle(() => ({ opacity: burst.value > 0 ? 0.8 * (1 - burst.value) : 0, transform: [{ scale: 1 + burst.value * 1.6 }] }));
  const green = t.colors.primary[500];
  return (
    <View style={{ alignItems: 'center', gap: t.spacing[4], paddingVertical: t.spacing[3] }}>
      <View style={styles.flow}>
        <Animated.View entering={FadeInLeft.springify().damping(motion.springSnappy.damping)}>
          <AssetCoin ticker={pay.ticker} network={pay.network} size={68} ring={t.colors.surface.primary} />
        </Animated.View>
        <View>
          <Animated.View pointerEvents="none" style={[styles.badge, StyleSheet.absoluteFill, { borderWidth: 2, borderColor: green }, ring]} />
          <Animated.View entering={ZoomIn.delay(150).springify().damping(motion.springSnappy.damping)} style={[styles.badge, { backgroundColor: green }]}>
            <Ionicons name="checkmark" size={24} color={t.colors.text.inverse} />
          </Animated.View>
        </View>
        <Animated.View entering={FadeInRight.springify().damping(motion.springSnappy.damping)}>
          <AssetCoin ticker={receive.ticker} network={receive.network} size={68} ring={t.colors.surface.primary} />
        </Animated.View>
      </View>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize['2xl'], fontWeight: '600' }}>{title}</Text>
    </View>
  );
}

export function Step({ title, detail, state, last }: { title: string; detail?: string; state: 'done' | 'now' | 'next'; last: boolean }) {
  const t = useAppTheme();
  const green = t.colors.primary[500];
  const pulse = useLoop(state === 'now', 1400);
  const halo = useAnimatedStyle(() => ({ opacity: 0.8 * (1 - pulse.value), transform: [{ scale: 1 + pulse.value * 0.8 }] }));
  return (
    <View style={{ flexDirection: 'row', gap: t.spacing[3] }} accessible accessibilityLabel={`${title}, ${state === 'done' ? 'done' : state === 'now' ? 'in progress' : 'to do'}`}>
      <View style={{ alignItems: 'center' }}>
        <View style={[styles.dot, { borderColor: state === 'next' ? t.colors.border.medium : green, backgroundColor: state === 'done' ? green : 'transparent' }]}>
          {state === 'done' && <Animated.View entering={ZoomIn}><Ionicons name="checkmark" size={15} color={t.colors.text.inverse} /></Animated.View>}
          {state === 'now' && <>
            <Animated.View style={[styles.halo, { borderColor: green }, halo]} />
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: green }} />
          </>}
        </View>
        {!last && <View style={{ width: 2, flex: 1, backgroundColor: state === 'done' ? green : t.colors.border.medium }} />}
      </View>
      <View style={[styles.fill, { paddingTop: 2, paddingBottom: last ? 0 : t.spacing[4] }]}>
        <Text style={{ color: state === 'next' ? t.colors.text.secondary : t.colors.text.primary, fontSize: t.typography.fontSize.base, fontWeight: '600' }}>{title}</Text>
        {!!detail && <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>{detail}</Text>}
      </View>
    </View>
  );
}

export const minutes = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min${seconds < 600 && seconds % 60 ? ` ${seconds % 60} s` : ''}`;
};

/** One of the wallet's swaps, from the payment to what arrived. */
export function SwapStatus({ swap, onDone, onLeave, title, children }: {
  swap: MakerSwapRow; onDone: () => void; onLeave: () => void;
  /** Shown once completed; `children` then stand in for the two amounts. */
  title?: string; children?: React.ReactNode;
}) {
  const t = useAppTheme();
  const completed = swap.tone === 'done' && swap.completed;
  const small = { color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm };
  const row = (label: string, value: string) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[3] }}>
      <Text style={small}>{label}</Text>
      <Text style={{ ...small, color: t.colors.text.primary, fontWeight: '600' }}>{value}</Text>
    </View>
  );
  const card = { gap: t.spacing[3], padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.elevated };
  return (
    <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: t.spacing[4] }}>
      {completed ? <SwapCompleted pay={swap.pay} receive={swap.receive} title={title} /> : (
        <View style={{ alignItems: 'center', gap: t.spacing[3] }}>
          {swap.tone === 'active' && <SwapFlow pay={swap.pay} receive={swap.receive} part={(swap.step ?? 1) / (swap.steps?.length ?? 4)} />}
          <Text accessibilityLiveRegion="polite" style={{ color: swap.tone === 'attention' ? t.colors.warning[500] : t.colors.text.primary, fontSize: t.typography.fontSize['2xl'], fontWeight: '600', textAlign: 'center' }}>
            {swap.minutesLeft ? `About ${swap.minutesLeft} min left` : swap.label}
          </Text>
          {swap.steps ? <Text style={small}>{swap.summary}</Text> : !!swap.detail && <Text style={[small, { textAlign: 'center' }]}>{swap.detail}</Text>}
        </View>
      )}
      {!completed && swap.steps ? (
        <View style={{ ...card, gap: 0 }}>
          {swap.steps.map((step, i) => (
            <Step key={step.title} title={step.title} detail={step.detail} last={i === swap.steps!.length - 1}
              state={i < swap.step! ? 'done' : i === swap.step ? 'now' : 'next'} />
          ))}
        </View>
      ) : <Animated.View entering={FadeInDown}>{completed && children ? children : <SwapSides pay={swap.pay} receive={swap.receive} done={completed} returned={swap.tone === 'done' && !completed} />}</Animated.View>}
      {!!swap.error && swap.tone !== 'done' && <Text accessibilityRole="alert" style={{ ...small, color: t.colors.warning[500] }}>{swap.error}</Text>}
      {((completed && (!!swap.costSat || !!swap.tookMs)) || !!swap.txid) && (
        <View style={card}>
          {completed && !!swap.costSat && row('Total cost', `about ${swap.costSat.toLocaleString('en-US')} sats`)}
          {completed && !!swap.tookMs && row('Time', minutes(swap.tookMs))}
          {!!swap.txid && (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={small}>Transaction {swap.txid.slice(0, 12)}…</Text>
              <CopyButton value={swap.txid} />
            </View>
          )}
        </View>
      )}
      <Button title={swap.tone === 'active' ? 'Back to wallet' : 'Done'} variant={completed ? 'primary' : 'secondary'} fullWidth size="lg" onPress={swap.tone === 'active' ? onLeave : onDone} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, paddingVertical: 8 },
  track: { width: TRACK, height: 3, borderRadius: 2, justifyContent: 'center' },
  trackFill: { position: 'absolute', left: 0, height: 3, borderRadius: 2 },
  light: { width: 12, height: 12, borderRadius: 6, shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  side: { flexDirection: 'row', alignItems: 'center' },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 26, height: 26, borderRadius: 13, borderWidth: 2 },
});
