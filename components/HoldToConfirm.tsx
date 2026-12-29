import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { motion } from '../theme';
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
  /** Optional testID on the interactive slider container. */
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

export type SlideToConfirmProps = HoldToConfirmProps;

const TRACK_HEIGHT = 58;
const TRACK_PADDING = 4;
const THUMB_SIZE = TRACK_HEIGHT - TRACK_PADDING * 2;
const CONFIRM_THRESHOLD = 0.78;
const UNARM_THRESHOLD = 0.7;

function formatSlideLabel(label: string, language: string): string {
  const lowered = label.length > 0 ? `${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;
  return language === 'it' ? `Scorri per ${lowered}` : `Slide to ${lowered}`;
}

export function SlideToConfirm({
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
  const { language, t: tr } = useSafeAppLanguage();
  const reduceMotion = useReducedMotion();
  const [submitting, setSubmitting] = useState(false);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);

  const prompt = useRef<symbol | null>(null);
  const committed = useRef(false);
  const mounted = useRef(false);
  const busy = !!loading || submitting;
  const inactive = !!disabled || busy || needsStatusCheck;

  const maxTravel = useSharedValue(0);
  const translateX = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const armed = useSharedValue(false);
  const gestureValid = useSharedValue(true);
  const chevronPulse = useSharedValue(0);

  const resetThumb = useCallback(
    (animate: boolean) => {
      gestureValid.value = false;
      isDragging.value = false;
      armed.value = false;
      translateX.value = animate && !reduceMotion ? withSpring(0, motion.spring) : 0;
    },
    [armed, gestureValid, isDragging, reduceMotion, translateX],
  );

  const invalidate = useCallback(() => {
    resetThumb(false);
    prompt.current = null;
  }, [resetThumb]);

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

  // Subtle directional chevron hint when idle and active.
  useEffect(() => {
    if (inactive || reduceMotion) {
      cancelAnimation(chevronPulse);
      chevronPulse.value = 0;
      return;
    }
    chevronPulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1100, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(chevronPulse);
  }, [inactive, reduceMotion, chevronPulse]);

  const triggerPickupHaptic = useCallback(() => {
    void haptic.light?.()?.catch?.(() => {});
  }, []);

  const triggerArmedHaptic = useCallback(() => {
    void haptic.medium?.()?.catch?.(() => {});
  }, []);

  const confirm = useCallback(async () => {
    if (inactive || committed.current) return;
    committed.current = true;
    prompt.current = null;
    setSubmitting(true);
    feedback.tap();
    try {
      await onConfirm();
      committed.current = false;
    } catch {
      // An unexpected rejection does not prove that the payment was unsent.
      if (mounted.current) setNeedsStatusCheck(true);
    } finally {
      if (mounted.current) {
        setSubmitting(false);
        resetThumb(true);
      }
    }
  }, [inactive, onConfirm, resetThumb]);

  const openConfirmation = useCallback(() => {
    if (inactive || committed.current || prompt.current) return;
    if (directAccessibilityConfirm) {
      void confirm();
      return;
    }
    resetThumb(false);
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
  }, [confirm, directAccessibilityConfirm, inactive, label, resetThumb, tr]);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const width = e.nativeEvent.layout.width;
      const travel = Math.max(0, width - TRACK_PADDING * 2 - THUMB_SIZE);
      maxTravel.value = travel;
      if (translateX.value > travel) {
        translateX.value = travel;
      }
    },
    [maxTravel, translateX],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!inactive)
        .activeOffsetX([-6, 6])
        .failOffsetY([-24, 24])
        .onStart(() => {
          gestureValid.value = true;
          isDragging.value = true;
          armed.value = false;
          runOnJS(triggerPickupHaptic)();
        })
        .onUpdate(e => {
          if (!gestureValid.value || maxTravel.value <= 0) return;
          const clamped = Math.max(0, Math.min(e.translationX, maxTravel.value));
          translateX.value = clamped;
          const ratio = clamped / maxTravel.value;
          if (ratio >= CONFIRM_THRESHOLD && !armed.value) {
            armed.value = true;
            runOnJS(triggerArmedHaptic)();
          } else if (ratio < UNARM_THRESHOLD && armed.value) {
            armed.value = false;
          }
        })
        .onEnd(() => {
          isDragging.value = false;
          const canCommit =
            gestureValid.value &&
            maxTravel.value > 0 &&
            translateX.value / maxTravel.value >= CONFIRM_THRESHOLD;
          if (canCommit) {
            translateX.value = reduceMotion
              ? maxTravel.value
              : withSpring(maxTravel.value, motion.springSnappy);
            runOnJS(confirm)();
          } else {
            armed.value = false;
            translateX.value = reduceMotion ? 0 : withSpring(0, motion.spring);
          }
        })
        .onFinalize(() => {
          isDragging.value = false;
        }),
    [
      armed,
      confirm,
      gestureValid,
      inactive,
      isDragging,
      maxTravel,
      reduceMotion,
      translateX,
      triggerArmedHaptic,
      triggerPickupHaptic,
    ],
  );

  const thumbStyle = useAnimatedStyle(() => {
    const scale = reduceMotion
      ? 1
      : withSpring(isDragging.value ? 1.05 : 1, motion.springSnappy);
    return {
      transform: [{ translateX: translateX.value }, { scale }],
    };
  });

  const fillStyle = useAnimatedStyle(() => {
    const ratio = maxTravel.value > 0 ? translateX.value / maxTravel.value : 0;
    const opacity = interpolate(ratio, [0, 0.08, 0.78, 1], [0, 0.22, 0.42, 0.55], Extrapolation.CLAMP);
    return {
      width: THUMB_SIZE + translateX.value,
      opacity,
    };
  });

  const labelStyle = useAnimatedStyle(() => {
    const ratio = maxTravel.value > 0 ? translateX.value / maxTravel.value : 0;
    return {
      opacity: interpolate(ratio, [0, 0.45], [1, 0], Extrapolation.CLAMP),
      transform: [{ translateX: interpolate(ratio, [0, 0.45], [0, 10], Extrapolation.CLAMP) }],
    };
  });

  const releaseLabelStyle = useAnimatedStyle(() => {
    const ratio = maxTravel.value > 0 ? translateX.value / maxTravel.value : 0;
    return {
      opacity: isDragging.value
        ? interpolate(ratio, [0.65, 0.82], [0, 1], Extrapolation.CLAMP)
        : 0,
    };
  });

  const chevronsStyle = useAnimatedStyle(() => {
    const ratio = maxTravel.value > 0 ? translateX.value / maxTravel.value : 0;
    const dragFade = interpolate(ratio, [0, 0.2], [1, 0], Extrapolation.CLAMP);
    return {
      opacity: dragFade * (0.35 + chevronPulse.value * 0.45),
      transform: [{ translateX: chevronPulse.value * 4 }],
    };
  });

  const styles = useMemo(() => createStyles(t), [t]);
  const primaryText = busy
    ? busyLabel || tr('Processing…')
    : needsStatusCheck
      ? tr('Check Activity before trying again.')
      : formatSlideLabel(label, language);
  const releaseText = language === 'it' ? 'Rilascia per confermare' : 'Release to confirm';

  return (
    <GestureDetector gesture={pan}>
      <View
        testID={testID}
        onLayout={handleLayout}
        accessible
        accessibilityRole="button"
        accessibilityLabel={needsStatusCheck ? tr('Check Activity before trying again.') : label}
        accessibilityHint={
          language === 'it'
            ? 'Scorri verso destra per confermare, oppure attiva per confermare.'
            : 'Slide right to confirm, or activate to confirm.'
        }
        accessibilityState={{ disabled: inactive, busy }}
        accessibilityActions={[{ name: 'activate', label: tr('Confirm') }]}
        onAccessibilityTap={openConfirmation}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'activate') openConfirmation();
        }}
        style={[
          styles.track,
          inactive ? styles.trackInactive : styles.trackActive,
        ]}
      >
        {/* Sliding tinted trail behind the thumb */}
        <Animated.View
          pointerEvents="none"
          style={[styles.fill, { backgroundColor: t.colors.primary[500] }, fillStyle]}
        />

        {/* Centered idle / status label */}
        <Animated.View pointerEvents="none" style={[styles.labelLayer, labelStyle]}>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.labelText,
              { color: inactive && !busy ? t.colors.text.tertiary : t.colors.text.primary },
            ]}
          >
            {primaryText}
          </Text>
        </Animated.View>

        {/* Armed state prompt when dragged past threshold */}
        {!inactive && (
          <Animated.View pointerEvents="none" style={[styles.releaseLayer, releaseLabelStyle]}>
            <Text numberOfLines={1} style={[styles.releaseText, { color: t.colors.primary[300] }]}>
              {releaseText}
            </Text>
          </Animated.View>
        )}

        {/* Right directional affordance chevrons */}
        {!inactive && (
          <Animated.View pointerEvents="none" style={[styles.chevrons, chevronsStyle]}>
            <Ionicons name="chevron-forward" size={14} color={t.colors.primary[400]} />
            <Ionicons
              name="chevron-forward"
              size={14}
              color={t.colors.primary[400]}
              style={styles.secondChevron}
            />
          </Animated.View>
        )}

        {/* Draggable circular thumb */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              backgroundColor:
                inactive && !busy ? t.colors.surface.tertiary : t.colors.primary[500],
            },
            thumbStyle,
          ]}
        >
          {busy && !reduceMotion ? (
            <ActivityIndicator size="small" color={t.colors.text.inverse} />
          ) : (
            <Ionicons
              name={
                busy
                  ? 'hourglass-outline'
                  : needsStatusCheck
                    ? 'alert-circle-outline'
                    : 'arrow-forward'
              }
              size={22}
              color={inactive && !busy ? t.colors.text.tertiary : t.colors.text.inverse}
            />
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Backwards-compatible export for screens importing HoldToConfirm. */
export const HoldToConfirm = SlideToConfirm;

const createStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    track: {
      height: TRACK_HEIGHT,
      borderRadius: theme.borderRadius.full,
      borderWidth: 1,
      padding: TRACK_PADDING,
      justifyContent: 'center',
      overflow: 'hidden',
      position: 'relative',
    },
    trackActive: {
      backgroundColor: theme.colors.surface.elevated,
      borderColor: theme.colors.primary[600],
    },
    trackInactive: {
      backgroundColor: theme.colors.surface.secondary,
      borderColor: theme.colors.border.light,
    },
    fill: {
      position: 'absolute',
      left: TRACK_PADDING,
      top: TRACK_PADDING,
      height: THUMB_SIZE,
      borderRadius: THUMB_SIZE / 2,
    },
    labelLayer: {
      position: 'absolute',
      left: THUMB_SIZE + TRACK_PADDING + 10,
      right: 34,
      alignItems: 'center',
      justifyContent: 'center',
    },
    labelText: {
      fontSize: theme.typography.fontSize.base,
      fontWeight: theme.typography.fontWeight.bold,
      textAlign: 'center',
    },
    releaseLayer: {
      position: 'absolute',
      left: 20,
      right: THUMB_SIZE + TRACK_PADDING + 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    releaseText: {
      fontSize: theme.typography.fontSize.sm,
      fontWeight: theme.typography.fontWeight.bold,
      textAlign: 'center',
    },
    chevrons: {
      position: 'absolute',
      right: 16,
      flexDirection: 'row',
      alignItems: 'center',
    },
    secondChevron: {
      marginLeft: -6,
    },
    thumb: {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: THUMB_SIZE / 2,
      alignItems: 'center',
      justifyContent: 'center',
      ...theme.shadows.sm,
    },
  });
