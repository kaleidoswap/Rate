import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { motion } from '../../theme';
import { useAppTheme } from '../../theme/ThemeProvider';
import { AssetCoin } from '../AssetCoin';
import { PressableScale } from '../PressableScale';
import { Sheet } from '../Sheet';

export interface SwapAssetOption { id: string; ticker: string; name: string; network?: string; balance?: string }

/** One tile per asset and network; a tap chooses it. */
export function SwapAssetSheet({ visible, title, options, selectedId, onSelect, onClose }: {
  visible: boolean; title: string; options: SwapAssetOption[]; selectedId?: string; onSelect: (id: string) => void; onClose: () => void;
}) {
  const t = useAppTheme();
  const small = { color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm };
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <ScrollView contentContainerStyle={[styles.grid, { gap: t.spacing[3] }]}>
        {!options.length && <Text style={small}>Nothing to swap right now.</Text>}
        {options.map((option, i) => {
          const selected = option.id === selectedId;
          return (
            <Animated.View key={option.id} style={styles.cell} entering={FadeInDown.delay(i * motion.stagger).springify().damping(motion.spring.damping)}>
              <PressableScale
                scaleTo={0.96}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={[option.name, option.network, option.balance].filter(Boolean).join(', ')}
                onPress={() => onSelect(option.id)}
                style={[styles.tile, {
                  padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.elevated,
                  borderColor: selected ? t.colors.primary[500] : 'transparent',
                }]}
              >
                <AssetCoin ticker={option.ticker} network={option.network} size={48} />
                {selected && (
                  <Animated.View entering={ZoomIn} style={[styles.tick, { backgroundColor: t.colors.primary[500] }]}>
                    <Ionicons name="checkmark" size={15} color={t.colors.text.inverse} />
                  </Animated.View>
                )}
                <View>
                  <Text numberOfLines={1} style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.lg, fontWeight: '700' }}>{option.name}</Text>
                  {!!option.network && <Text numberOfLines={1} style={small}>{option.network}</Text>}
                  {!!option.balance && <Text numberOfLines={1} adjustsFontSizeToFit style={small}>{option.balance}</Text>}
                </View>
              </PressableScale>
            </Animated.View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  cell: { width: '48%' },
  tile: { minHeight: 164, borderWidth: 2, justifyContent: 'space-between', gap: 14 },
  tick: { position: 'absolute', top: 12, right: 12, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
