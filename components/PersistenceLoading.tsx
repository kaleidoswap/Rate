import React, { useEffect, useSyncExternalStore } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaView } from 'react-native-safe-area-context';
import { theme } from '../theme';
import { BrandLoading } from './brand/BrandLoading';
import { revealStartup } from './brand/StartupCover';
import { getPersistenceRecoveryState, subscribePersistenceRecovery, retryPersistence } from '../store/persistenceRecovery';

export function PersistenceLoading() {
  const needsRetry = useSyncExternalStore(subscribePersistenceRecovery, getPersistenceRecoveryState);
  useEffect(() => {
    if (needsRetry) {
      void SplashScreen.hideAsync();
      revealStartup();
    }
  }, [needsRetry]);
  if (!needsRetry) return null;
  return (
    <SafeAreaView style={{ flex: 1, justifyContent: 'center', backgroundColor: theme.colors.background.primary, padding: theme.spacing[6] }}>
      <View style={{ gap: theme.spacing[4] }}>
        <Text accessibilityRole="header" style={{ color: theme.colors.text.primary, fontSize: theme.typography.fontSize.xl }}>Secure storage unavailable</Text>
        <Text style={{ color: theme.colors.text.secondary, fontSize: theme.typography.fontSize.base }}>Your saved data has been kept. Unlock your device, then try again to finish the security update.</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry security update" onPress={retryPersistence} style={{ padding: theme.spacing[4], borderRadius: theme.borderRadius.lg, backgroundColor: theme.colors.primary[500] }}>
          <Text style={{ color: theme.colors.text.inverse, textAlign: 'center', fontSize: theme.typography.fontSize.base }}>Try again</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
