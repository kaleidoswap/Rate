import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';
import { NetworkIcon } from './NetworkIcon';

export interface NetworkFilterOption {
  id: string;
  label: string;
  networkIcon?: string;
}

interface NetworkFilterStripProps {
  options: NetworkFilterOption[];
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel?: string;
}

/**
 * Compact 1-tap horizontal layer filter strip (parity with rate-extension 1.0.3).
 * Only renders when there are at least 2 concrete layers besides "All".
 */
export function NetworkFilterStrip({
  options,
  value,
  onChange,
  accessibilityLabel = 'Filter assets by layer',
}: NetworkFilterStripProps) {
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  if (options.length <= 2) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      contentContainerStyle={styles.row}
      style={styles.strip}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <TouchableOpacity
            key={option.id}
            activeOpacity={0.75}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.id)}
            style={[
              styles.pill,
              selected ? styles.pillSelected : styles.pillIdle,
            ]}
          >
            {option.networkIcon ? (
              <View style={styles.iconWrap}>
                <NetworkIcon network={option.networkIcon} size={13} />
              </View>
            ) : null}
            <Text style={[styles.label, selected && styles.labelSelected]}>
              {option.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    strip: {
      marginBottom: theme.spacing[2.5],
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing[1.5],
      paddingHorizontal: theme.spacing[1],
    },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: theme.spacing[3],
      paddingVertical: 6,
      borderRadius: theme.borderRadius.full,
      borderWidth: 1,
    },
    pillSelected: {
      backgroundColor: theme.colors.primary[500] + '24',
      borderColor: theme.colors.primary[500] + '66',
    },
    pillIdle: {
      backgroundColor: theme.colors.surface.secondary,
      borderColor: theme.colors.border.light,
    },
    iconWrap: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    label: {
      fontSize: theme.typography.fontSize.xs,
      fontWeight: theme.typography.fontWeight.semibold,
      color: theme.colors.text.secondary,
    },
    labelSelected: {
      color: theme.colors.text.primary,
    },
  });
