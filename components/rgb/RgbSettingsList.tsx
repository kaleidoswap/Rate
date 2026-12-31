import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';

export function RgbSettingsGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  const t = useAppTheme();
  return (
    <View style={{ gap: t.spacing[1.5] }}>
      {!!title && <Text accessibilityRole="header" style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs,
        fontWeight: '600', paddingHorizontal: t.spacing[1], paddingTop: t.spacing[2] }}>{title}</Text>}
      <View style={{ backgroundColor: t.colors.surface.primary, borderRadius: t.borderRadius.lg, borderWidth: 1,
        borderColor: t.colors.border.light, overflow: 'hidden' }}>
        {/* Every row draws its own top divider; the first one is clipped. */}
        <View style={{ marginTop: -StyleSheet.hairlineWidth }}>{children}</View>
      </View>
    </View>
  );
}

export interface RgbSettingsRowProps {
  label: string;
  detail?: string;
  /** Current value, on the right. */
  value?: React.ReactNode;
  warning?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  iconNode?: React.ReactNode;
  /** Replaces the chevron with a text action. */
  action?: string;
  actionIcon?: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  selected?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress?: () => void;
}

export function RgbSettingsRow({ label, detail, value, warning, icon, iconNode, action, actionIcon, danger, busy, disabled,
  selected, expanded, accessibilityLabel, accessibilityHint, onPress }: RgbSettingsRowProps) {
  const t = useAppTheme();
  const tint = danger ? t.colors.error[500] : warning ? t.colors.warning[500] : t.colors.text.secondary;
  const end = actionIcon ?? (selected ? 'checkmark-circle' : expanded == null ? 'chevron-forward' : expanded ? 'chevron-up' : 'chevron-down');
  const content = (
    <>
      {iconNode ?? (icon && <Ionicons name={icon} size={18} color={tint} />)}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: danger ? t.colors.error[500] : t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>{label}</Text>
        {!!detail && <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, marginTop: 2 }}>{detail}</Text>}
      </View>
      {typeof value === 'string'
        ? <Text style={{ color: warning ? t.colors.warning[500] : t.colors.text.secondary, fontSize: t.typography.fontSize.sm, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
        : value != null && <View>{value}</View>}
      {busy ? <ActivityIndicator size="small" color={t.colors.primary[500]} />
        : action ? <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.sm, fontWeight: '600', maxWidth: '40%', textAlign: 'right' }}>{action}</Text>
        : onPress && <Ionicons name={end} size={selected ? 20 : 16} color={selected ? t.colors.primary[500] : t.colors.text.tertiary} />}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: t.spacing[2.5], minHeight: 52,
    paddingHorizontal: t.spacing[3.5], paddingVertical: t.spacing[2.5], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.border.light };
  if (!onPress) return <View style={style}>{content}</View>;
  return (
    <TouchableOpacity accessible accessibilityRole="button" activeOpacity={0.7} style={style} onPress={onPress} disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? (typeof value === 'string' ? `${label}: ${value}` : label)}
      accessibilityHint={accessibilityHint ?? detail} accessibilityState={{ selected, expanded, disabled: disabled || undefined, busy: busy || undefined }}>
      {content}
    </TouchableOpacity>
  );
}
