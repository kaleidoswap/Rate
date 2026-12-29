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
});
