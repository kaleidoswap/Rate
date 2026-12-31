import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import type { MakerSwapRow } from '../../utils/maker-swap-progress';
import { AssetCoin } from '../AssetCoin';
import { PressableScale } from '../PressableScale';

/** The wallet's maker swaps and where each one is. Renders nothing without any. */
export function MakerSwapList({ swaps, onOpen }: { swaps: MakerSwapRow[]; onOpen: (id: string) => void }) {
  const t = useAppTheme();
  if (!swaps.length) return null;
  return (
    <View style={{ marginTop: t.spacing[5], gap: t.spacing[2] }}>
      <Text accessibilityRole="header" style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>Your swaps</Text>
      {swaps.map(({ id, label, tone, summary, pay, receive }) => {
        const color = tone === 'done' ? t.colors.success[500] : tone === 'attention' ? t.colors.warning[500] : t.colors.primary[500];
        return (
          <PressableScale key={id} scaleTo={0.98} accessibilityRole="button" accessibilityLabel={`${summary}, ${label}`} onPress={() => onOpen(id)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[4], padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.primary }}>
            <View style={{ flexDirection: 'row', gap: t.spacing[2] }}>
              <AssetCoin ticker={pay.ticker} network={pay.network} size={32} ring={t.colors.surface.primary} />
              <AssetCoin ticker={receive.ticker} network={receive.network} size={32} ring={t.colors.surface.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>{summary}</Text>
              <Text accessibilityLiveRegion="polite" style={{ color, fontSize: t.typography.fontSize.xs }}>{label}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={t.colors.text.tertiary} />
          </PressableScale>
        );
      })}
    </View>
  );
}
