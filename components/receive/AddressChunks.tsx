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
  // A left-aligned block, itself centred: the rows share their column edges.
  groupRows: {
    alignSelf: 'center',
    alignItems: 'flex-start',
    gap: 2,
  },
  groupRow: {
    flexDirection: 'row',
    gap: 8,
  },
  closed: {
    fontSize: 12,
    lineHeight: 18,
    letterSpacing: 0.2,
  },
  // Four monospace characters at 12px, so groups sit in columns.
  group: {
    fontSize: 12,
    lineHeight: 18,
    width: 30,
  },
});

/** The part of a request a person checks by eye: the address, without scheme or parameters. */
export function addressOf(value: string): string {
  return value.replace(/^[a-z][a-z0-9+.-]*:/i, '').split('?')[0];
}

/** Groups per row when the address is open: rows line up as a block. */
const GROUPS_PER_ROW = 4;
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
  const rows = Array.from({ length: Math.ceil(groups.length / GROUPS_PER_ROW) }, (_, r) => groups.slice(r * GROUPS_PER_ROW, (r + 1) * GROUPS_PER_ROW));
  return (
    <View accessible accessibilityLabel={address} style={styles.groupRows}>
      {rows.map((row, r) => (
        <View key={r} style={styles.groupRow}>
          {row.map((group, i) => {
            const edge = r * GROUPS_PER_ROW + i === 0 || r * GROUPS_PER_ROW + i === groups.length - 1;
            return (
              <Text key={i} style={[styles.group, { fontFamily: mono, color: edge ? theme.colors.text.primary : theme.colors.text.secondary }]}>
                {group}
              </Text>
            );
          })}
        </View>
      ))}
    </View>
  );
}
