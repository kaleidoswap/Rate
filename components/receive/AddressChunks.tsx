import React from 'react';
import { Text, View, StyleSheet } from 'react-native';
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
  // Full-width wrapping flex container so 4-char groups fill the box horizontally.
  groupRows: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 4,
  },
  closed: {
    fontSize: 12,
    lineHeight: 18,
    letterSpacing: 0.2,
  },
  // Four monospace characters at 12px.
  group: {
    fontSize: 12,
    lineHeight: 18,
  },
});

/** The part of a request a person checks by eye: the address, without scheme or parameters. */
export function addressOf(value: string): string {
  return value.replace(/^[a-z][a-z0-9+.-]*:/i, '').split('?')[0];
}

/** Characters kept at each end when it is closed. */
const EDGE_CHARS = 8;

/**
 * An address to glance at or to check. Closed, it is one quiet line: its start
 * and its end. Open, the whole address in groups of four characters, in
 * aligned rows, the way the browser extension shows it; the first and last
 * group, the ones people compare, stand out and the rest stays calm.
 */
export function AddressGroups({ value, collapsed = false }: { value: string; collapsed?: boolean }) {
  const theme = useAppTheme();
  const address = addressOf(value);
  const mono = theme.typography.fontFamily.mono;
  if (collapsed && address.length > EDGE_CHARS * 2 + 1) {
    return (
      <Text accessibilityLabel={address} numberOfLines={1} style={[styles.closed, { fontFamily: mono, color: theme.colors.text.secondary }]}>
        {address.slice(0, EDGE_CHARS)}…{address.slice(-EDGE_CHARS)}
      </Text>
    );
  }
  const groups = address.match(/.{1,4}/g) ?? [];
  return (
    <View accessible accessibilityLabel={address} style={styles.groupRows}>
      {groups.map((group, i) => {
        const edge = i === 0 || i === groups.length - 1;
        return (
          <Text key={i} style={[styles.group, { fontFamily: mono, color: edge ? theme.colors.text.primary : theme.colors.text.secondary }]}>
            {group}
          </Text>
        );
      })}
    </View>
  );
}
