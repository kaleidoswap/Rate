import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Alert } from '../utils/appAlert';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  Easing,
  ReduceMotion,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useAppTheme } from '../theme/ThemeProvider';
import { useSafeAppLanguage } from '../localization/useSafeAppLanguage';
import { feedback } from '../utils/feedback';
import { haptic } from '../utils/haptics';

export interface HoldToConfirmProps {
  label: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  loading?: boolean;
  /** Identity of the reviewed transaction, including the quote and account. */
  confirmationKey?: string | number;
  testID?: string;
  /** Optional label shown while busy (defaults to localized "Processing…"). */
  busyLabel?: string;
  /**
   * When true, assistive-tech `activate` confirms directly instead of opening
   * an Alert dialog (used inside PaymentConfirmationModal, which is already a
   * dedicated confirmation sheet).
   */
  directAccessibilityConfirm?: boolean;
}

export const HOLD_MS = 850;
const RELEASE_MS = 220;
const HEIGHT = 60;
/** How far the finger may drift before the hold is dropped. */
const MAX_DRIFT = 40;

function formatHoldLabel(label: string, language: string): string {
  const lowered = label.length > 0 ? `${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;
  return language === 'it' ? `Tieni premuto per ${lowered}` : `Hold to ${lowered}`;
}

/** The button that sends money: it fills while pressed and confirms only when full. */
export function HoldToConfirm({
  label,
  onConfirm,
  disabled,
  loading,
  confirmationKey,
  testID,
  busyLabel,
  directAccessibilityConfirm = false,
}: HoldToConfirmProps) {
  const t = useAppTheme();
  const styles = useMemo(() => createStyles(t), [t]);
  const { language, t: tr } = useSafeAppLanguage();
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [holding, setHolding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);

  const prompt = useRef<symbol | null>(null);
  const committed = useRef(false);
  const mounted = useRef(false);
  const busy = !!loading || submitting;
  const inactive = !!disabled || busy || needsStatusCheck;

  const progress = useSharedValue(0);
  const holdValid = useSharedValue(false);

  const invalidate = useCallback(() => {
    holdValid.value = false;
    progress.value = 0;
    prompt.current = null;
    setHolding(false);
  }, [holdValid, progress]);

  // A refresh, new route or disabled state invalidates both confirmation paths.
  useLayoutEffect(() => invalidate, [confirmationKey, label, inactive, invalidate]);

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState?.addEventListener?.('change', state => {
      if (state !== 'active') invalidate();
    });
    return () => {
      mounted.current = false;
      subscription?.remove();
    };
  }, [invalidate]);

  const confirm = useCallback(async () => {
    if (inactive || committed.current) return;
    committed.current = true;
    prompt.current = null;
    setHolding(false);
    setSubmitting(true);
    feedback.tap();
    try {
      await onConfirm();
      committed.current = false;
    } catch {
      // An unexpected rejection does not prove that the payment was unsent.
      if (mounted.current) setNeedsStatusCheck(true);
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }, [inactive, onConfirm]);

  // The gesture outlives renders (a quote countdown re-renders every second), so it calls the latest confirm.
  const latestConfirm = useRef(confirm);
  useLayoutEffect(() => { latestConfirm.current = confirm; }, [confirm]);
  const confirmHeld = useCallback(() => {
    void haptic.medium?.()?.catch?.(() => {});
    void latestConfirm.current();
  }, []);
  const beginHold = useCallback(() => {
    setHolding(true);
    void haptic.light?.()?.catch?.(() => {});
  }, []);
  const endHold = useCallback(() => setHolding(false), []);

  const openConfirmation = useCallback(() => {
    if (inactive || committed.current || prompt.current) return;
    if (directAccessibilityConfirm) {
      void confirm();
      return;
    }
    const token = Symbol();
    prompt.current = token;
    const close = () => {
      if (prompt.current === token) prompt.current = null;
    };
    Alert.alert(
      tr('Confirm transaction'),
      label,
      [
        { text: tr('Cancel'), style: 'cancel', onPress: close },
        {
          text: tr('Confirm'),
          onPress: () => {
            if (prompt.current === token) void confirm();
          },
        },
      ],
      { cancelable: true, onDismiss: close },
    );
  }, [confirm, directAccessibilityConfirm, inactive, label, tr]);

  const hold = useMemo(
    () => {
      const release = () => {
        'worklet';
        holdValid.value = false;
        progress.value = withTiming(0, { duration: RELEASE_MS });
        runOnJS(endHold)();
      };
      return Gesture.LongPress()
        .enabled(!inactive)
        .minDuration(HOLD_MS)
        .maxDistance(MAX_DRIFT)
        .onBegin(() => {
          holdValid.value = true;
          // The fill is the feedback for the hold itself, so it runs under Reduce Motion too.
          progress.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
          runOnJS(beginHold)();
        })
        .onStart(() => {
          if (!holdValid.value) return;
          holdValid.value = false;
          progress.value = 1;
          runOnJS(confirmHeld)();
        })
        // iOS can end a hold released early without finalizing it, so the lifted finger counts too.
        .onTouchesUp(release)
        .onTouchesCancelled(release)
        .onFinalize(release);
    },
    [beginHold, confirmHeld, endHold, holdValid, inactive, progress],
  );

  const fillStyle = useAnimatedStyle(() => ({ width: progress.value * width }));
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reduceMotion ? 1 : interpolate(progress.value, [0, 1], [1, 0.97]) }],
  }));

  const text = busy
    ? busyLabel || tr('Processing…')
    : needsStatusCheck
      ? tr('Check Activity before trying again.')
      : holding
        ? (language === 'it' ? 'Continua a premere' : 'Keep holding')
        : formatHoldLabel(label, language);
  const face = (color: string) => (
    <View style={[styles.face, width > 0 && { width }]}>
      {busy && !reduceMotion ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Ionicons
          name={busy ? 'hourglass-outline' : needsStatusCheck ? 'alert-circle-outline' : 'finger-print'}
          size={22}
          color={color}
        />
      )}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.label, { color }]}>{text}</Text>
    </View>
  );

  return (
    <GestureDetector gesture={hold}>
      <Animated.View
        testID={testID}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="button"
        accessibilityLabel={needsStatusCheck ? tr('Check Activity before trying again.') : label}
        accessibilityHint={language === 'it' ? 'Tieni premuto per confermare, oppure attiva per confermare.' : 'Hold to confirm, or activate to confirm.'}
        accessibilityState={{ disabled: inactive, busy }}
        accessibilityActions={[{ name: 'activate', label: tr('Confirm') }]}
        onAccessibilityTap={openConfirmation}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'activate') openConfirmation();
        }}
        style={[styles.track, inactive && styles.trackInactive, pressStyle]}
      >
        {face(inactive && !busy ? t.colors.text.tertiary : t.colors.text.primary)}
        {/* The same face in dark on the fill, so the text stays readable as the colour passes under it. */}
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.fill, submitting ? styles.fillFull : fillStyle]}
        >
          {(holding || submitting) && face(t.colors.text.inverse)}
        </Animated.View>
        <View pointerEvents="none" style={[styles.ring, inactive && !submitting && styles.ringInactive]} />
      </Animated.View>
    </GestureDetector>
  );
}

const createStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    track: {
      height: HEIGHT,
      borderRadius: theme.borderRadius.full,
      backgroundColor: theme.colors.surface.elevated,
      overflow: 'hidden',
    },
    trackInactive: { backgroundColor: theme.colors.surface.secondary },
    ring: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: theme.borderRadius.full,
      borderWidth: 1.5,
      borderColor: theme.colors.primary[500],
    },
    ringInactive: { borderColor: theme.colors.border.light },
    fill: {
      position: 'absolute',
      left: 0,
      top: 0,
      height: HEIGHT,
      overflow: 'hidden',
      backgroundColor: theme.colors.primary[500],
    },
    fillFull: { width: '100%' },
    face: {
      height: HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing[2],
      paddingHorizontal: theme.spacing[5],
    },
    label: {
      flexShrink: 1,
      fontSize: theme.typography.fontSize.base,
      fontWeight: theme.typography.fontWeight.bold,
    },
  });
