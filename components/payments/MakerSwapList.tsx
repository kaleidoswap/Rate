import React from 'react';
import { Text, View } from 'react-native';
import { useAppTheme } from '../../theme/ThemeProvider';
import type { MakerSwapRow } from '../../utils/maker-swap-progress';
import { CopyButton } from '../CopyButton';

/** The wallet's maker swaps and where each one is. Renders nothing without any. */
export function MakerSwapList({ swaps }: { swaps: MakerSwapRow[] }) {
  const t = useAppTheme();
  if (!swaps.length) return null;
  const small = { color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs };
  return (
    <View style={{ marginTop: t.spacing[5], gap: t.spacing[2] }}>
      <Text accessibilityRole="header" style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>Your swaps</Text>
      {swaps.map(({ id, label, detail, tone, summary, txid, error }) => {
        const color = tone === 'done' ? t.colors.success[500] : tone === 'attention' ? t.colors.warning[500] : t.colors.primary[500];
        return (
          <View key={id} style={{ gap: t.spacing[1], padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.primary }}>
            <Text accessibilityLiveRegion="polite" style={{ color, fontSize: t.typography.fontSize.base }}>{label}</Text>
            <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm }}>{summary}</Text>
            {!!detail && <Text style={small}>{detail}</Text>}
            {!!error && tone !== 'done' && <Text accessibilityRole="alert" style={{ ...small, color: t.colors.warning[500] }}>{error}</Text>}
            {!!txid && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
                <Text style={small}>Transaction {txid.slice(0, 12)}…</Text>
                <CopyButton value={txid} />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
