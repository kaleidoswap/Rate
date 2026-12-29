import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { BrandMark } from './BrandMark';

const BRAND_BG = ['#13213B', '#0A1326', '#06101F'] as const;

interface BrandLoadingProps {
  /** Size of the kaleidoscope mark (px). */
  markSize?: number;
  /** Optional status line under the wordmark. */
  message?: string;
  /** Show the KaleidoSwap wordmark + tagline (default true). */
  showWordmark?: boolean;
  accessibilityLabel?: string;
}

const DOTS = [0, 1, 2];
const GLOW = 320; // diameter of the soft radial halo behind the mark

/**
 * Steady-state branded loading screen: dark kaleidoscope background, the mark
 * over a breathing glow, and three softly pulsing dots.
 */
export const BrandLoading: React.FC<BrandLoadingProps> = ({
  markSize = 132,
  message,
  // Mark-only by default: there's no proper "KaleidoSwap" wordmark logo to set
  // under the mark, and the hand-typed name rendered incompletely — so skip the
  // letters and show just the (correct) kaleidoscope-K mark.
  showWordmark = false,
  accessibilityLabel = message ?? 'Opening Rate',
}) => {
  const glow = useSharedValue(0);
  const t = useSharedValue(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (reduceMotion) return;
    glow.value = withRepeat(
      withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.quad) }),
      -1,
      true
    );
    t.value = withRepeat(withTiming(1, { duration: 1080, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(glow);
      cancelAnimation(t);
    };
  }, [glow, reduceMotion, t]);

  const glowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(glow.value, [0, 1], [0.22, 0.5]),
    transform: [{ scale: interpolate(glow.value, [0, 1], [0.9, 1.16]) }],
  }));

  // A small helper that returns the animated style for dot `i`, pulsing on a
  // staggered triangle wave so the three dots ripple left→right.
  const useDotStyle = (i: number) =>
    useAnimatedStyle(() => {
      'worklet';
      if (reduceMotion) return { opacity: 0.55 };
      const phase = (t.value + i * 0.18) % 1;
      const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2; // 0→1→0
      return {
        opacity: 0.3 + tri * 0.7,
        transform: [{ scale: 0.85 + tri * 0.35 }],
      };
    });

  const dot0 = useDotStyle(0);
  const dot1 = useDotStyle(1);
  const dot2 = useDotStyle(2);
  const dotStyles = [dot0, dot1, dot2];

  return (
    <View
      style={styles.root}
      onLayout={() => {
        // Keep the native splash up until this screen has painted. Hiding on
        // layout alone can reveal one empty frame before the mark is drawn.
        requestAnimationFrame(() => {
          setTimeout(() => { void SplashScreen.hideAsync(); }, 80);
        });
      }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy: true }}
    >
      <LinearGradient colors={BRAND_BG} start={{ x: 0.2, y: 0 }} end={{ x: 0.85, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.center}>
        <View style={styles.markWrap}>
          {/* Soft radial halo: bright-green center fading to fully transparent at
              the edge, so it reads as a diffuse glow that melts into the page
              rather than a hard disc with a visible background box. */}
          <Animated.View style={[styles.glowWrap, glowStyle]} pointerEvents="none">
            <Svg width={GLOW} height={GLOW}>
              <Defs>
                <RadialGradient id="brandGlow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#15E99A" stopOpacity={0.55} />
                  <Stop offset="55%" stopColor="#15E99A" stopOpacity={0.16} />
                  <Stop offset="100%" stopColor="#15E99A" stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle cx={GLOW / 2} cy={GLOW / 2} r={GLOW / 2} fill="url(#brandGlow)" />
            </Svg>
          </Animated.View>
          <BrandMark size={markSize} />
        </View>

        {showWordmark && (
          <View style={styles.words}>
            <Text style={styles.wordmark}>
              Kaleido<Text style={styles.wordmarkAccent}>Swap</Text>
            </Text>
            <Text style={styles.tagline}>Bitcoin · Lightning · RGB</Text>
          </View>
        )}

        <View style={styles.dots}>
          {DOTS.map((i) => (
            <Animated.View key={i} style={[styles.dot, dotStyles[i]]} />
          ))}
        </View>

        {!!message && <Text style={styles.message}>{message}</Text>}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#06101F' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  markWrap: { alignItems: 'center', justifyContent: 'center' },
  glowWrap: {
    position: 'absolute',
    width: GLOW,
    height: GLOW,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { marginTop: 36, alignItems: 'center' },
  wordmark: { fontSize: 30, fontWeight: '800', letterSpacing: 0.3, color: '#F4FFF9' },
  wordmarkAccent: { color: '#2BEE79' },
  tagline: {
    marginTop: 8,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 1.4,
    color: 'rgba(190, 240, 215, 0.72)',
    textTransform: 'uppercase',
  },
  dots: { flexDirection: 'row', gap: 9, marginTop: 40 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2BEE79' },
  message: {
    marginTop: 20,
    fontSize: 13,
    fontWeight: '500',
    color: 'rgba(190, 240, 215, 0.6)',
  },
});

export default BrandLoading;
