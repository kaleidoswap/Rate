import React from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';

/** Brand-green pull spinner. The native iOS indicator stays dark on this background. */
export function RefreshSpinner({ visible }: { visible: boolean }) {
  const theme = useAppTheme();
  if (!visible || Platform.OS !== 'ios') return null;
  return (
    <View
      pointerEvents="none"
      accessibilityRole="progressbar"
      accessibilityLabel="Refreshing"
      style={{ position: 'absolute', top: 12, left: 0, right: 0, alignItems: 'center', zIndex: 2 }}
    >
      <ActivityIndicator color={theme.colors.primary[500]} />
    </View>
  );
}
