import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeProvider';
import { NetworkIcon } from './NetworkIcon';

export type FlowVisualKind = 'spark' | 'arkade' | 'bark' | 'rgb' | 'lightning' | 'onchain' | 'swap' | 'bridge';
export type FlowVisualState = 'active' | 'done';

export interface FlowVisualProps {
  kind: FlowVisualKind;
  state?: FlowVisualState;
  /** Optional rail sub-badge shown in the bottom-right corner (e.g. 'lightning' or 'onchain'). */
  subNetwork?: string;
  /** Source protocol/chain for swap or bridge (e.g. 'btc', 'spark', 'ethereum'). */
  fromNetwork?: string;
  /** Destination protocol/chain for swap or bridge (e.g. 'rgb', 'spark'). */
  toNetwork?: string;
  /** Stage size in dp (default 136). */
  size?: number;
}

/**
 * Resolve the primary protocol visual and optional rail sub-badge from a
 * payment's account name (Spark, Arkade, Bark, RGB…) and transport/rail
 * (Ark, Lightning, Bitcoin L1, Spark, RGB…).
 */
export function resolvePaymentVisual(
  account?: string | null,
  network?: string | null,
): { kind: FlowVisualKind; subNetwork?: string } {
  const acc = String(account ?? '').trim();
  const net = String(network ?? '').trim();

  const matchKind = (text: string): FlowVisualKind | null => {
    if (!text) return null;
    if (/rgb/i.test(text)) return 'rgb';
    if (/arkade|\bark\b|^ark:/i.test(text)) return 'arkade';
    if (/bark/i.test(text)) return 'bark';
    if (/spark/i.test(text)) return 'spark';
    if (/lightning|\bln\b|^ln:/i.test(text)) return 'lightning';
    if (/on-?chain|bitcoin|\bbtc\b|\bl1\b|^btc:/i.test(text)) return 'onchain';
    return null;
  };

  const kind: FlowVisualKind = matchKind(acc) ?? matchKind(net) ?? 'onchain';

  let subNetwork: string | undefined;
  const isLightningRail = /lightning|\bln\b|^ln:/i.test(net) || (/rgb/i.test(acc) && /lightning|node/i.test(acc) && /lightning|\bln\b|^ln:/i.test(net));
  const isOnchainRail = /on-?chain|bitcoin\s*l1|\bl1\b|^btc:/i.test(net);
  if (isLightningRail && kind !== 'lightning') {
    subNetwork = 'lightning';
  } else if (isOnchainRail && kind !== 'onchain') {
    subNetwork = 'onchain';
  }

  return { kind, subNetwork };
}

const RGB_MAGENTA = '#EC4899';
const RGB_EMERALD = '#10B981';
const RGB_CYAN = '#38BDF8';
const SPARK_AMBER = '#F59E0B';
const SPARK_GOLD = '#FACC15';

/**
 * Reusable on-topic motion visual using the app's official protocol icons
 * (RGB, Spark, Bitcoin, Lightning, and external bridge chains).
 */
export const FlowVisual: React.FC<FlowVisualProps> = ({
  kind,
  state = 'active',
  subNetwork,
  fromNetwork,
  toNetwork,
  size = 136,
}) => {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const isDone = state === 'done';

  const rotA = useSharedValue(0);
  const rotB = useSharedValue(360);
  const rotC = useSharedValue(0);
  const pulse = useSharedValue(0);
  const floatY = useSharedValue(0);
  const orbit = useSharedValue(0);
  const travel = useSharedValue(0);
  const checkScale = useSharedValue(isDone ? 1 : 0.4);

  useEffect(() => {
    if (reducedMotion) {
      checkScale.value = isDone ? 1 : 0;
      return;
    }

    if (isDone) {
      // Settle cleanly in the done state: no infinite spinning or floating loops.
      cancelAnimation(rotA);
      cancelAnimation(rotB);
      cancelAnimation(rotC);
      cancelAnimation(pulse);
      cancelAnimation(floatY);
      cancelAnimation(orbit);
      cancelAnimation(travel);
      floatY.value = withSpring(0, { damping: 18, stiffness: 240 });
      pulse.value = 0;
      travel.value = 0;
      checkScale.value = 0.5;
      checkScale.value = withSpring(1, { damping: 14, stiffness: 220 });
    } else {
      checkScale.value = 0;
      rotA.value = withRepeat(withTiming(360, { duration: 5400, easing: Easing.linear }), -1, false);
      rotB.value = withRepeat(withTiming(0, { duration: 7200, easing: Easing.linear }), -1, false);
      rotC.value = withRepeat(withTiming(360, { duration: 10500, easing: Easing.linear }), -1, false);
      pulse.value = withRepeat(withTiming(1, { duration: 2200, easing: Easing.out(Easing.cubic) }), -1, false);
      floatY.value = withRepeat(withTiming(-4, { duration: 1800, easing: Easing.inOut(Easing.ease) }), -1, true);
      orbit.value = withRepeat(withTiming(Math.PI * 2, { duration: 3200, easing: Easing.linear }), -1, false);
      travel.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.ease) }), -1, false);
    }

    return () => {
      cancelAnimation(rotA);
      cancelAnimation(rotB);
      cancelAnimation(rotC);
      cancelAnimation(pulse);
      cancelAnimation(floatY);
      cancelAnimation(orbit);
      cancelAnimation(travel);
      cancelAnimation(checkScale);
    };
  }, [isDone, reducedMotion, rotA, rotB, rotC, pulse, floatY, orbit, travel, checkScale]);

  const spinAStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotA.value}deg` }],
    opacity: isDone ? 0.45 : 1,
  }));

  const spinBStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotB.value}deg` }],
    opacity: isDone ? 0.35 : 1,
  }));

  const spinCStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotC.value}deg` }],
    opacity: isDone ? 0.35 : 1,
  }));

  const rippleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.65 + pulse.value * 0.95 }],
    opacity: isDone ? 0 : (1 - pulse.value) * 0.65,
  }));

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatY.value }],
  }));

  const checkBadgeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
    opacity: isDone ? 1 : 0,
  }));

  const swapRadiusX = Math.round(size * 0.32);
  const swapRadiusY = Math.round(size * 0.14);

  const orbitAStyle = useAnimatedStyle(() => {
    const x = Math.cos(orbit.value) * swapRadiusX;
    const y = Math.sin(orbit.value) * swapRadiusY;
    const scale = 0.94 + Math.sin(orbit.value) * 0.1;
    return {
      transform: [{ translateX: isDone ? -swapRadiusX * 0.65 : x }, { translateY: isDone ? 0 : y }, { scale: isDone ? 1 : scale }],
    };
  });

  const orbitBStyle = useAnimatedStyle(() => {
    const angle = orbit.value + Math.PI;
    const x = Math.cos(angle) * swapRadiusX;
    const y = Math.sin(angle) * swapRadiusY;
    const scale = 0.94 + Math.sin(angle) * 0.1;
    return {
      transform: [{ translateX: isDone ? swapRadiusX * 0.65 : x }, { translateY: isDone ? 0 : y }, { scale: isDone ? 1 : scale }],
    };
  });

  const bridgeSpan = Math.round(size * 0.64);
  const bridgeParticleStyle = useAnimatedStyle(() => {
    const t = travel.value;
    // Quadratic Bezier from (-bridgeSpan/2, 12) via (0, -28) to (+bridgeSpan/2, 12)
    const x = (t - 0.5) * bridgeSpan;
    const y = (1 - t) * (1 - t) * 12 + 2 * (1 - t) * t * -28 + t * t * 12;
    return {
      transform: [{ translateX: x }, { translateY: y }],
      opacity: isDone ? 0 : 1,
    };
  });

  const styles = useMemo(() => createStyles(theme, size), [theme, size]);

  if (kind === 'swap') {
    const fromIcon = fromNetwork || 'btc';
    const toIcon = toNetwork || 'rgb';
    return (
      <View style={styles.stage} accessibilityLabel={isDone ? 'Swap completed' : 'Swap in progress'}>
        <Svg width={size} height={size * 0.8} viewBox="0 0 160 120" style={styles.svgOverlay}>
          <Defs>
            <LinearGradient id="swapTrackGrad" x1="20" y1="60" x2="140" y2="60" gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={SPARK_AMBER} />
              <Stop offset="1" stopColor={RGB_EMERALD} />
            </LinearGradient>
          </Defs>
          <Path d="M 26 60 A 54 24 0 1 0 134 60 A 54 24 0 1 0 26 60" stroke="url(#swapTrackGrad)" strokeWidth="2" strokeDasharray="7 6" fill="none" opacity={0.75} />
        </Svg>
        <Animated.View style={[styles.orbitCoin, { borderColor: SPARK_AMBER + '88' }, orbitAStyle]}>
          <NetworkIcon network={fromIcon} size={28} />
        </Animated.View>
        <Animated.View style={[styles.orbitCoin, { borderColor: RGB_EMERALD + '88' }, orbitBStyle]}>
          <NetworkIcon network={toIcon} size={28} />
        </Animated.View>
        {isDone && (
          <Animated.View style={[styles.centerCheck, checkBadgeStyle]}>
            <Ionicons name="checkmark" size={20} color={theme.colors.text.inverse} />
          </Animated.View>
        )}
      </View>
    );
  }

  if (kind === 'bridge') {
    const src = fromNetwork || 'ethereum';
    const dst = toNetwork || 'spark';
    return (
      <View style={[styles.stage, { width: size * 1.45 }]} accessibilityLabel={isDone ? 'Bridge completed' : 'Bridge in progress'}>
        <Svg width={size * 1.45} height={size * 0.85} viewBox="0 0 200 116" style={styles.svgOverlay}>
          <Defs>
            <LinearGradient id="bridgeArcGrad" x1="36" y1="72" x2="164" y2="72" gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={RGB_CYAN} />
              <Stop offset="1" stopColor={RGB_EMERALD} />
            </LinearGradient>
          </Defs>
          <Path d="M 36 72 Q 100 14 164 72" stroke="url(#bridgeArcGrad)" strokeWidth="2.5" strokeDasharray="6 6" strokeLinecap="round" fill="none" />
        </Svg>
        <Animated.View style={[styles.bridgeParticle, bridgeParticleStyle]} />
        <View style={styles.bridgeNodesRow}>
          <Animated.View style={[styles.bridgeNode, { borderColor: RGB_CYAN + '77' }, floatStyle]}>
            <NetworkIcon network={src} size={28} />
          </Animated.View>
          <Animated.View style={[styles.bridgeNode, { borderColor: RGB_EMERALD + '77' }, floatStyle]}>
            <NetworkIcon network={dst} size={28} />
          </Animated.View>
        </View>
        {isDone && (
          <Animated.View style={[styles.centerCheck, { top: size * 0.18 }, checkBadgeStyle]}>
            <Ionicons name="checkmark" size={18} color={theme.colors.text.inverse} />
          </Animated.View>
        )}
      </View>
    );
  }

  if (kind === 'rgb') {
    return (
      <View style={styles.stage} accessibilityLabel={isDone ? 'RGB transfer completed' : 'RGB transfer in progress'}>
        <Animated.View style={[styles.ringWrap, spinAStyle]}>
          <Svg width={size} height={size} viewBox="0 0 140 140" fill="none">
            <Circle cx="70" cy="70" r="62" stroke={RGB_MAGENTA} strokeOpacity="0.6" strokeWidth="2" strokeDasharray="30 56" strokeLinecap="round" />
            <Circle cx="70" cy="8" r="3" fill={RGB_MAGENTA} />
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.ringWrap, spinBStyle]}>
          <Svg width={size} height={size} viewBox="0 0 140 140" fill="none">
            <Circle cx="70" cy="70" r="51" stroke={RGB_EMERALD} strokeOpacity="0.6" strokeWidth="2" strokeDasharray="26 48" strokeLinecap="round" />
            <Circle cx="70" cy="19" r="3" fill={RGB_EMERALD} />
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.ringWrap, spinCStyle]}>
          <Svg width={size} height={size} viewBox="0 0 140 140" fill="none">
            <Circle cx="70" cy="70" r="41" stroke={RGB_CYAN} strokeOpacity="0.6" strokeWidth="1.8" strokeDasharray="20 38" strokeLinecap="round" />
            <Circle cx="70" cy="29" r="2.6" fill={RGB_CYAN} />
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.coreBadge, { borderColor: RGB_MAGENTA + '55' }, floatStyle]}>
          <NetworkIcon network="rgb" size={40} />
          {!!subNetwork && (
            <View style={[styles.railSubBadge, { borderColor: subNetwork === 'lightning' ? theme.colors.networks.lightning : theme.colors.networks.bitcoin }]}>
              <NetworkIcon network={subNetwork} size={14} />
            </View>
          )}
          {isDone && (
            <Animated.View style={[styles.cornerCheck, checkBadgeStyle]}>
              <Ionicons name="checkmark" size={15} color={theme.colors.text.inverse} />
            </Animated.View>
          )}
        </Animated.View>
      </View>
    );
  }

  // Single-protocol payment visual (Spark, Arkade, Bark, Lightning, Bitcoin on-chain)
  const protocolMeta: Record<'spark' | 'arkade' | 'bark' | 'lightning' | 'onchain', { icon: string; ringColor: string; label: string }> = {
    spark: { icon: 'spark', ringColor: theme.colors.networks.spark, label: 'Spark payment' },
    arkade: { icon: 'arkade', ringColor: theme.colors.networks.arkade, label: 'Arkade payment' },
    bark: { icon: 'bark', ringColor: theme.colors.networks.arkade, label: 'Bark payment' },
    lightning: { icon: 'lightning', ringColor: theme.colors.networks.lightning, label: 'Lightning payment' },
    onchain: { icon: 'btc', ringColor: theme.colors.networks.bitcoin, label: 'Bitcoin payment' },
  };
  const meta = protocolMeta[kind];
  const subBadgeColor = subNetwork === 'lightning' ? theme.colors.networks.lightning : theme.colors.networks.bitcoin;

  return (
    <View style={styles.stage} accessibilityLabel={isDone ? `${meta.label} completed` : `${meta.label} in progress`}>
      <Animated.View style={[styles.rippleRing, { borderColor: meta.ringColor }, rippleStyle]} />
      <Animated.View style={[styles.ringWrap, spinAStyle]}>
        <Svg width={size} height={size} viewBox="0 0 140 140" fill="none">
          <Circle cx="70" cy="70" r="56" stroke={meta.ringColor} strokeOpacity="0.45" strokeWidth="2" strokeDasharray="26 16 8 16" strokeLinecap="round" />
          <Circle cx="70" cy="14" r="3.4" fill={meta.ringColor} />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.coreBadge, { borderColor: meta.ringColor + '66' }, floatStyle]}>
        <NetworkIcon network={meta.icon} size={38} />
        {!!subNetwork && (
          <View style={[styles.railSubBadge, { borderColor: subBadgeColor }]}>
            <NetworkIcon network={subNetwork} size={14} />
          </View>
        )}
        {isDone && (
          <Animated.View style={[styles.cornerCheck, checkBadgeStyle]}>
            <Ionicons name="checkmark" size={15} color={theme.colors.text.inverse} />
          </Animated.View>
        )}
      </Animated.View>
    </View>
  );
};

const createStyles = (theme: ReturnType<typeof useAppTheme>, size: number) =>
  StyleSheet.create({
    stage: {
      width: size,
      height: size,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'center',
      position: 'relative',
    },
    svgOverlay: {
      position: 'absolute',
    },
    ringWrap: {
      position: 'absolute',
      width: size,
      height: size,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rippleRing: {
      position: 'absolute',
      width: size * 0.62,
      height: size * 0.62,
      borderRadius: size * 0.31,
      borderWidth: 2,
      borderColor: SPARK_AMBER,
    },
    coreBadge: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: theme.colors.surface.elevated,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    railSubBadge: {
      position: 'absolute',
      bottom: -2,
      right: -2,
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: theme.colors.background.primary,
      borderWidth: 1.5,
      borderColor: SPARK_AMBER,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cornerCheck: {
      position: 'absolute',
      top: -4,
      right: -4,
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: theme.colors.success[500],
      borderWidth: 2,
      borderColor: theme.colors.surface.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    centerCheck: {
      position: 'absolute',
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: theme.colors.success[500],
      borderWidth: 3,
      borderColor: theme.colors.surface.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    orbitCoin: {
      position: 'absolute',
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: theme.colors.surface.elevated,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bridgeNodesRow: {
      width: '100%',
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing[2],
      marginTop: theme.spacing[4],
    },
    bridgeNode: {
      width: 50,
      height: 50,
      borderRadius: theme.borderRadius.xl,
      backgroundColor: theme.colors.surface.elevated,
      borderWidth: 1.5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bridgeParticle: {
      position: 'absolute',
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: RGB_CYAN,
    },
  });

export default FlowVisual;
