import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';

export interface SwapRouteSummaryProps {
  provider: string;
  route: string;
  fee: string;
  rate: string;
  secondsLeft: number | null;
  offerCount: number;
  onCompare: () => void;
}

/**
 * Collapsible quote & route summary (parity with rate-extension 1.0.2).
 * Shows rate + fee at a glance and expands in place to reveal provider, route, and timer.
 */
export function SwapRouteSummary({ provider, route, fee, rate, secondsLeft, offerCount, onCompare }: SwapRouteSummaryProps) {
  const t = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const styles = useMemo(() => StyleSheet.create({
    card: {
      backgroundColor: t.colors.surface.primary,
      borderRadius: t.borderRadius['2xl'],
      borderWidth: 1,
      borderColor: t.colors.border.light,
      padding: t.spacing[4],
      gap: t.spacing[2.5],
      marginTop: t.spacing[3],
    },
    headerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: t.spacing[2],
      minHeight: 36,
    },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[3], flexWrap: 'wrap' },
    label: { color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs },
    value: { color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600', flexShrink: 1 },
    summaryRate: { color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600', flex: 1 },
    feeChip: {
      paddingHorizontal: t.spacing[2],
      paddingVertical: 3,
      borderRadius: t.borderRadius.full,
      backgroundColor: t.colors.surface.secondary,
    },
    feeChipText: { color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' },
    action: { minHeight: 36, justifyContent: 'center' },
    link: { color: t.colors.primary[500], fontSize: t.typography.fontSize.xs, fontWeight: '600' },
    details: {
      gap: t.spacing[2],
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.colors.border.light,
      paddingTop: t.spacing[2.5],
    },
  }), [t]);

  return (
    <View style={styles.card}>
      <View style={styles.headerBtn}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={expanded ? 'Hide quote details' : 'Quote details'}
          onPress={() => setExpanded(!expanded)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], flex: 1 }}
        >
          <Text style={styles.summaryRate} numberOfLines={1}>{rate}</Text>
          <View style={styles.feeChip}>
            <Text style={styles.feeChipText}>Fee {fee}</Text>
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={t.colors.text.secondary} />
        </TouchableOpacity>
        {offerCount > 1 && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Compare swap providers" style={styles.action} onPress={onCompare}>
            <Text style={styles.link}>Compare ({offerCount})</Text>
          </TouchableOpacity>
        )}
      </View>

      {expanded && (
        <View style={styles.details}>
          <View style={styles.row}>
            <Text style={styles.label}>Provider</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
              <Text style={styles.value}>{provider}</Text>
            </View>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Route</Text>
            <Text style={styles.value}>{route}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Swap fee</Text>
            <Text style={styles.value}>{fee}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Quote validity</Text>
            <Text style={styles.label}>
              {secondsLeft == null ? 'Checking quote expiry…' : secondsLeft > 0 ? `Valid for ${secondsLeft}s` : 'Expired — refresh before confirming'}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
