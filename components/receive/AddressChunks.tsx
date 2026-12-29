import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { useAppTheme } from '../../theme/ThemeProvider';

interface AddressChunksProps {
  value: string;
  /** Number of leading characters highlighted at full contrast (default 14). */
  head?: number;
  /** Number of trailing characters highlighted at full contrast (default 10). */
  tail?: number;
  numberOfLines?: number;
}

/**
 * Renders a long payment URI or invoice with high-contrast start and end chunks
 * and a muted middle so users can verify addresses at a glance (parity with
 * rate-extension's AddressChunks).
 */
export function AddressChunks({
  value,
  head = 14,
  tail = 10,
  numberOfLines = 1,
}: AddressChunksProps) {
  const theme = useAppTheme();
  const mono = theme.typography.fontFamily.mono;
  if (value.length <= head + tail + 3) {
    return (
      <Text
        numberOfLines={numberOfLines}
        style={[styles.base, { fontFamily: mono, color: theme.colors.text.primary }]}
      >
        {value}
      </Text>
    );
  }
  const start = value.slice(0, head);
  const end = value.slice(-tail);
  return (
    <Text numberOfLines={numberOfLines} style={[styles.base, { fontFamily: mono }]}>
      <Text style={{ color: theme.colors.text.primary, fontWeight: '600' }}>{start}</Text>
      <Text style={{ color: theme.colors.text.tertiary }}>{'…'}</Text>
      <Text style={{ color: theme.colors.text.primary, fontWeight: '600' }}>{end}</Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  base: {
    fontSize: 12,
    letterSpacing: 0.2,
  },
  groups: {
    fontSize: 14,
    lineHeight: 22,
    letterSpacing: 0.3,
  },
});

/** The part of a request a person checks by eye: the address, without scheme or parameters. */
export function addressOf(value: string): string {
  return value.replace(/^[a-z][a-z0-9+.-]*:/i, '').split('?')[0];
}

/** Groups shown in full; longer values (invoices) keep their first and last groups. */
const MAX_GROUPS = 24;
const EDGE_GROUPS = 6;

/**
 * The whole address in groups of four characters, the way the browser
 * extension shows it: every group can be read back and compared. Alternate
 * groups dim slightly so the eye keeps its place across lines.
 */
export function AddressGroups({ value, align = 'center' }: { value: string; align?: 'center' | 'left' }) {
  const theme = useAppTheme();
  const groups = addressOf(value).match(/.{1,4}/g) ?? [];
  const shown = groups.length > MAX_GROUPS
    ? [...groups.slice(0, EDGE_GROUPS), '…', ...groups.slice(-EDGE_GROUPS)]
    : groups;
  return (
    <Text
      accessibilityLabel={addressOf(value)}
      style={[styles.groups, { fontFamily: theme.typography.fontFamily.mono, textAlign: align }]}
    >
      {shown.map((group, i) => (
        <Text key={i} style={{ color: group === '…' ? theme.colors.text.tertiary : i % 2 ? theme.colors.text.secondary : theme.colors.text.primary }}>
          {group}{i < shown.length - 1 ? ' ' : ''}
        </Text>
      ))}
    </Text>
  );
}
