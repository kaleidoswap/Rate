import React from 'react';
import { View } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';
import { AssetIcon } from './AssetIcon';
import { NetworkIcon, networkIconForLabel } from './NetworkIcon';

/** An asset's coin with the icon of the network it is on. `ring` is the colour behind it. */
export function AssetCoin({ ticker, network, size = 36, ring }: { ticker: string; network?: string; size?: number; ring?: string }) {
  const t = useAppTheme();
  const icon = networkIconForLabel(network);
  const badge = Math.max(16, Math.round(size * 0.44));
  return (
    <View style={{ width: size, height: size }}>
      <AssetIcon ticker={ticker} size={size} showBadge={false} />
      {!!icon && (
        <View
          style={{
            position: 'absolute', right: -5, bottom: -4, width: badge + 4, height: badge + 4, borderRadius: badge,
            alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
            backgroundColor: ring ?? t.colors.surface.elevated,
          }}
        >
          <NetworkIcon network={icon} size={badge} />
        </View>
      )}
    </View>
  );
}
