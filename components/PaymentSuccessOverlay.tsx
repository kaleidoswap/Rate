import React, { useEffect, useRef } from 'react';
import { Animated, ScrollView, Share, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
  /** A muted line under the amount, e.g. "to Mario". */
  subtitle?: string;
  /** Detail lines between the amount and the buttons. */
  rows?: SuccessRow[];
  onDone: () => void;
  /** Defaults to the localized "Done". */
  doneLabel?: string;
  /** The second button, e.g. "View in Activity" or "See receipt". */
  secondary?: { label: string; onPress: () => void };
  /** Optional on-topic animated protocol visual (spark, rgb, swap, bridge). */
  visual?: FlowVisualKind;
}

/**
 * The one celebratory overlay: a payment or deposit lands, the check marks
 * the moment, the amount stands big in the middle, the details follow. Used
 * by both Receive (a deposit arrives) and Send (the payment completes).
 */
export default function PaymentSuccessOverlay({ visible, title, amountLabel, subtitle, rows = [], onDone, doneLabel, secondary, visual }: Props) {
  const theme = useAppTheme();
  const { language, t: translateFn } = useAppLanguage();
  const t = translateFn ?? ((text: string) => translate(language, text));
  const fade = useRef(new Animated.Value(0)).current;
  const checkScale = useRef(new Animated.Value(0.6)).current;

  useEffect(() => {
    if (visible) {
      checkScale.setValue(0.6);
      const animation = Animated.parallel([
        Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(checkScale, { toValue: 1, friction: 6, tension: 120, useNativeDriver: true }),
      ]);
      animation?.start?.();
      return () => animation?.stop?.();
    }
    const animation = Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: true });
    animation?.start?.();
    return () => animation?.stop?.();
  }, [visible, fade, checkScale]);

  if (!visible) return null;

  const canShareReceipt = Boolean(amountLabel || rows.length > 0);
  const handleShareReceipt = () => {
    feedback.select();
    const lines = [
      title,
      amountLabel,
      subtitle,
      ...rows.map((r) => `${r.label}: ${r.value}`),
    ].filter(Boolean);
    void Share.share({ message: lines.join('\n') }).catch(() => {});
  };

  const row = (label: string, value: string) => <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing[4] }}>
    <Text style={{ flex: 1, color: theme.colors.text.secondary }}>{label}</Text>
    <Text selectable style={{ flex: 2, textAlign: 'right', color: theme.colors.text.primary, fontWeight: '600' }}>{value}</Text>
  </View>;

  return <Animated.View accessibilityViewIsModal style={{ position: 'absolute', inset: 0, zIndex: 2000, backgroundColor: theme.colors.background.backdrop, justifyContent: 'center', padding: theme.spacing[5], opacity: fade }}>
    <ScrollView bounces={false} style={{ flexGrow: 0, maxHeight: '95%', borderRadius: theme.borderRadius.xl, backgroundColor: theme.colors.surface.primary }} contentContainerStyle={{ padding: theme.spacing[6], gap: theme.spacing[5] }}>
      <View style={{ alignItems: 'center', gap: theme.spacing[3] }}>
        {visual ? (
          <FlowVisual kind={visual} state="done" size={120} />
        ) : (
          <Animated.View style={{ width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.success[500], transform: [{ scale: checkScale }] }}>
            <Ionicons name="checkmark" size={32} color={theme.colors.text.inverse} />
          </Animated.View>
        )}
        <Text accessibilityRole="header" style={{ color: theme.colors.text.primary, fontSize: theme.typography.fontSize.xl, fontWeight: '600' }}>{title}</Text>
        {!!amountLabel && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.text.primary, fontSize: theme.typography.fontSize['3xl'], fontWeight: '700', textAlign: 'center' }}>{amountLabel}</Text>}
        {!!subtitle && <Text style={{ color: theme.colors.text.secondary, textAlign: 'center' }}>{subtitle}</Text>}
      </View>
      {rows.length > 0 && <View style={{ padding: theme.spacing[4], gap: theme.spacing[3], borderRadius: theme.borderRadius.lg, backgroundColor: theme.colors.background.primary }}>
        {rows.map(r => row(r.label, r.value))}
      </View>}
      <View style={{ gap: theme.spacing[2] }}>
        <Button title={doneLabel ?? t('Done')} fullWidth onPress={onDone} />
        {!!secondary && <Button title={secondary.label} variant="ghost" fullWidth onPress={secondary.onPress} />}
        {canShareReceipt && <Button title={t('Share receipt')} variant="ghost" fullWidth onPress={handleShareReceipt} />}
      </View>
    </ScrollView>
  </Animated.View>;
}
