import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';
import { protocolColor } from '../theme';
import { NetworkIcon } from './NetworkIcon';
import { Sheet } from './Sheet';
import { Button } from './Button';

export interface NetworkStatusItem {
  id: string;
  label: string;
  networkIcon: string;
  connected: boolean;
  attention?: {
    tone: 'warning' | 'danger';
    message: string;
  };
  balanceLabel?: string;
}

interface NetworkStatusHeaderProps {
  items: NetworkStatusItem[];
  onOpenSettings?: () => void;
}

/**
 * Compact header status chips for Advanced mode (parity with rate-extension 1.0.3).
 * Carries status by exception: a dot only appears when a layer needs attention.
 */
export function NetworkStatusHeader({ items, onOpenSettings }: NetworkStatusHeaderProps) {
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const selected = selectedId ? items.find((item) => item.id === selectedId) ?? null : null;

  return (
    <>
      <View style={styles.row} accessibilityLabel="Connected layers">
        {items.slice(0, 4).map((item) => {
          const accent = protocolColor(item.id);
          const dotColor =
            item.attention?.tone === 'danger'
              ? theme.colors.error[500]
              : item.attention?.tone === 'warning'
                ? theme.colors.warning[500]
                : null;
          return (
            <TouchableOpacity
              key={item.id}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`${item.label} status: ${item.connected ? 'connected' : 'offline'}`}
              onPress={() => setSelectedId(item.id)}
              style={[
                styles.chip,
                {
                  backgroundColor: accent + '1C',
                  borderColor: dotColor ? dotColor + '88' : accent + '44',
                },
              ]}
            >
              <NetworkIcon network={item.networkIcon} size={15} color={accent} />
              {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
            </TouchableOpacity>
          );
        })}
      </View>

      <Sheet
        visible={!!selected}
        onClose={() => setSelectedId(null)}
        title={selected?.label ?? 'Layer status'}
      >
        {selected ? (
          <View style={styles.sheetBody}>
            <View style={styles.sheetStatusRow}>
              <View
                style={[
                  styles.sheetIcon,
                  { backgroundColor: protocolColor(selected.id) + '1F' },
                ]}
              >
                <NetworkIcon network={selected.networkIcon} size={20} color={protocolColor(selected.id)} />
              </View>
              <View style={styles.sheetMeta}>
                <Text style={styles.sheetTitle}>{selected.label}</Text>
                <Text
                  style={[
                    styles.sheetState,
                    {
                      color: selected.connected
                        ? theme.colors.success[500]
                        : theme.colors.warning[500],
                    },
                  ]}
                >
                  {selected.connected ? 'Connected' : 'Offline'}
                </Text>
              </View>
              {selected.balanceLabel ? (
                <Text style={styles.sheetBalance}>{selected.balanceLabel}</Text>
              ) : null}
            </View>

            {selected.attention ? (
              <View
                style={[
                  styles.attentionBox,
                  {
                    borderColor:
                      (selected.attention.tone === 'danger'
                        ? theme.colors.error[500]
                        : theme.colors.warning[500]) + '55',
                    backgroundColor:
                      (selected.attention.tone === 'danger'
                        ? theme.colors.error[500]
                        : theme.colors.warning[500]) + '14',
                  },
                ]}
              >
                <Text style={styles.attentionText}>{selected.attention.message}</Text>
              </View>
            ) : null}

            {onOpenSettings ? (
              <Button
                title="Manage accounts in Settings"
                variant="secondary"
                onPress={() => {
                  setSelectedId(null);
                  onOpenSettings();
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

const createStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    chip: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    dot: {
      position: 'absolute',
      top: -1,
      right: -1,
      width: 8,
      height: 8,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: theme.colors.background.primary,
    },
    sheetBody: {
      gap: theme.spacing[4],
      paddingBottom: theme.spacing[2],
    },
    sheetStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing[3],
    },
    sheetIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sheetMeta: {
      flex: 1,
    },
    sheetTitle: {
      fontSize: theme.typography.fontSize.base,
      fontWeight: theme.typography.fontWeight.semibold,
      color: theme.colors.text.primary,
    },
    sheetState: {
      fontSize: theme.typography.fontSize.xs,
      fontWeight: theme.typography.fontWeight.semibold,
      marginTop: 2,
    },
    sheetBalance: {
      fontSize: theme.typography.fontSize.sm,
      fontWeight: theme.typography.fontWeight.semibold,
      color: theme.colors.text.primary,
    },
    attentionBox: {
      padding: theme.spacing[3],
      borderRadius: theme.borderRadius.lg,
      borderWidth: 1,
    },
    attentionText: {
      fontSize: theme.typography.fontSize.xs,
      color: theme.colors.text.secondary,
      lineHeight: 18,
    },
  });
