import React, { useEffect, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { motion } from '../theme';
import { useAppTheme } from '../theme/ThemeProvider';
import { useAppLanguage } from '../localization/useAppLanguage';
import { translate } from '../localization/language';
import { feedback } from '../utils/feedback';
import { Button } from './Button';
import { FlowVisual, type FlowVisualKind } from './FlowVisual';

export interface SuccessRow { label: string; value: string }

interface Props {
  visible: boolean;
  title: string;
  /** The big line under the title, e.g. "+12,000 sats" or "2,100 sats". */
  amountLabel?: string;
  /** Optional fiat equivalent shown directly under amountLabel, e.g. "≈ $5.20 USD". */
  fiatLabel?: string;
  /** A muted line under the amount, e.g. "to Mario". */
  subtitle?: string;
  /** Detail lines between the amount and the buttons. */
  rows?: SuccessRow[];
  onDone: () => void;
  /** Defaults to the localized "Done". */
  doneLabel?: string;
  /** The second button, e.g. "View in Activity" or "See receipt". */
  secondary?: { label: string; onPress: () => void };
  /** Optional on-topic animated protocol visual (spark, arkade, bark, rgb, lightning, onchain, swap, bridge). */
  visual?: FlowVisualKind;
  /** Optional rail sub-badge on the visual (e.g. 'lightning' or 'onchain'). */
  visualSubNetwork?: string;
}

/**
 * Celebratory receipt overlay: animates in with a calm spring settle, animates
 * out cleanly before unmounting, and arranges secondary actions side-by-side
 * above the primary Done CTA.
 */
export default function PaymentSuccessOverlay({
  visible,
  title,
  amountLabel,
  fiatLabel,
  subtitle,
  rows = [],
  onDone,
  doneLabel,
  secondary,
  visual,
  visualSubNetwork,
}: Props) {
  const theme = useAppTheme();
  const reduceMotion = useReducedMotion();
  const { language, t: translateFn } = useAppLanguage();
  const t = translateFn ?? ((text: string) => translate(language, text));

  const [mounted, setMounted] = useState(visible);
  const fade = useSharedValue(visible ? 1 : 0);
  const cardScale = useSharedValue(visible ? 1 : 0.94);
  const checkScale = useSharedValue(visible ? 1 : 0.6);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      fade.value = reduceMotion ? 1 : withTiming(1, { duration: motion.duration.base });
      cardScale.value = reduceMotion ? 1 : withSpring(1, motion.spring);
      checkScale.value = 0.6;
      checkScale.value = reduceMotion ? 1 : withSpring(1, motion.springSnappy);
    } else if (mounted) {
      fade.value = withTiming(0, { duration: motion.duration.fast }, finished => {
        if (finished) runOnJS(setMounted)(false);
      });
      if (!reduceMotion) {
        cardScale.value = withTiming(0.95, { duration: motion.duration.fast });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const cardAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: cardScale.value }],
  }));
  const checkAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
  }));

  if (!mounted) return null;

  const canShareReceipt = Boolean(amountLabel || rows.length > 0);
  const handleShareReceipt = () => {
    feedback.select();
    const lines = [
      title,
      amountLabel,
      fiatLabel,
      subtitle,
      ...rows.map(r => `${r.label}: ${r.value}`),
    ].filter(Boolean);
    void Share.share({ message: lines.join('\n') }).catch(() => {});
  };

  const row = (label: string, value: string) => (
    <View key={label} style={styles.row}>
      <Text style={[styles.rowLabel, { color: theme.colors.text.secondary }]}>{label}</Text>
      <Text selectable style={[styles.rowValue, { color: theme.colors.text.primary }]}>
        {value}
      </Text>
    </View>
  );

  return (
    <Animated.View
      accessibilityViewIsModal
      style={[
        styles.backdrop,
        { backgroundColor: theme.colors.background.backdrop, padding: theme.spacing[5] },
        backdropStyle,
      ]}
    >
      <Animated.View
        style={[
          styles.cardWrap,
          {
            borderRadius: theme.borderRadius['2xl'],
            backgroundColor: theme.colors.surface.primary,
            borderColor: theme.colors.border.light,
          },
          cardAnimStyle,
        ]}
      >
        <ScrollView
          bounces={false}
          style={styles.scroll}
          contentContainerStyle={{ padding: theme.spacing[6], gap: theme.spacing[5] }}
        >
          <View style={{ alignItems: 'center', gap: theme.spacing[3] }}>
            {visual ? (
              <FlowVisual kind={visual} subNetwork={visualSubNetwork} state="done" size={116} />
            ) : (
              <Animated.View
                style={[
                  styles.checkBadge,
                  { backgroundColor: theme.colors.success[500] },
                  checkAnimStyle,
                ]}
              >
                <Ionicons name="checkmark" size={32} color={theme.colors.text.inverse} />
              </Animated.View>
            )}
            <Text
              accessibilityRole="header"
              style={{
                color: theme.colors.text.primary,
                fontSize: theme.typography.fontSize.xl,
                fontWeight: '700',
              }}
            >
              {title}
            </Text>
            {!!amountLabel && (
              <View style={{ alignItems: 'center', gap: theme.spacing[1] }}>
                <Text
                  accessibilityLiveRegion="polite"
                  style={{
                    color: theme.colors.text.primary,
                    fontSize: theme.typography.fontSize['3xl'],
                    fontWeight: '700',
                    textAlign: 'center',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {amountLabel}
                </Text>
                {!!fiatLabel && (
                  <Text
                    style={{
                      color: theme.colors.text.secondary,
                      fontSize: theme.typography.fontSize.lg,
                      fontWeight: '600',
                      textAlign: 'center',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {fiatLabel}
                  </Text>
                )}
              </View>
            )}
            {!!subtitle && (
              <Text style={{ color: theme.colors.text.secondary, textAlign: 'center' }}>
                {subtitle}
              </Text>
            )}
          </View>

          {rows.length > 0 && (
            <View
              style={{
                padding: theme.spacing[4],
                gap: theme.spacing[3],
                borderRadius: theme.borderRadius.xl,
                backgroundColor: theme.colors.surface.secondary,
                borderWidth: 1,
                borderColor: theme.colors.border.light,
              }}
            >
              {rows.map(r => row(r.label, r.value))}
            </View>
          )}

          <View style={{ gap: theme.spacing[2.5] }}>
            {(secondary || canShareReceipt) && (
              <View style={styles.secondaryRow}>
                {canShareReceipt && (
                  <Button
                    title={t('Share receipt')}
                    variant="secondary"
                    size="sm"
                    style={styles.flex}
                    onPress={handleShareReceipt}
                  />
                )}
                {!!secondary && (
                  <Button
                    title={secondary.label}
                    variant="secondary"
                    size="sm"
                    style={styles.flex}
                    onPress={secondary.onPress}
                  />
                )}
              </View>
            )}
            <Button title={doneLabel ?? t('Done')} fullWidth onPress={onDone} />
          </View>
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    inset: 0,
    zIndex: 2000,
    justifyContent: 'center',
  },
  cardWrap: {
    maxHeight: '92%',
    borderWidth: 1,
    overflow: 'hidden',
  },
  scroll: {
    flexGrow: 0,
  },
  checkBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  rowLabel: {
    flex: 1,
  },
  rowValue: {
    flex: 2,
    textAlign: 'right',
    fontWeight: '600',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
});
