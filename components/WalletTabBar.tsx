import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useAppLanguage } from '../localization/useAppLanguage';
import { useAppTheme } from '../theme/ThemeProvider';
import { usePendingPaymentsCount } from '../hooks/usePendingPaymentsCount';
import { feedback } from '../utils/feedback';
import { PressableScale } from './PressableScale';

/**
 * Floating 5-slot dock tab bar (Wallet · Contacts · [Scan] · Activity · Settings).
 * Keeps Scan centered with high contrast (no neon-green clash with Home's primary CTA)
 * and gives every tab a crisp spring press + haptic tick.
 */
export function WalletTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { language, t } = useAppLanguage();
  const insets = useSafeAreaInsets();
  const theme = useAppTheme();
  const tabStyles = useMemo(() => makeStyles(theme), [theme]);
  const pending = usePendingPaymentsCount();
  const scanIndex = Math.ceil(state.routes.length / 2);

  const renderItem = (route: typeof state.routes[number], index: number) => {
    const { options } = descriptors[route.key];
    const focused = state.index === index;
    const color = focused ? theme.colors.primary[500] : theme.colors.text.secondary;
    const label = t(String(options.tabBarLabel ?? route.name));
    // Payments waiting for a check surface on the Activity tab; the badge says how many.
    const badge = route.name === 'Activity' ? pending : 0;
    const attention =
      language === 'it'
        ? badge === 1
          ? '1 pagamento da verificare'
          : `${badge} pagamenti da verificare`
        : badge === 1
          ? '1 payment needs attention'
          : `${badge} payments need attention`;

    return (
      <PressableScale
        key={route.key}
        scaleTo={0.94}
        accessible
        accessibilityRole="tab"
        accessibilityLabel={badge ? `${label}, ${attention}` : label}
        accessibilityState={{ selected: focused }}
        onPress={() => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            feedback.select();
            navigation.navigate(route.name);
          }
        }}
        style={[tabStyles.item, focused && tabStyles.itemSelected]}
      >
        <View style={tabStyles.iconWrap}>
          {options.tabBarIcon?.({ focused, color, size: 20 })}
          {!!badge && (
            <View style={tabStyles.badge}>
              <Text style={tabStyles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
            </View>
          )}
        </View>
        <Text style={[tabStyles.label, { color }]} numberOfLines={1}>
          {label}
        </Text>
      </PressableScale>
    );
  };

  const bottomPad = insets.bottom > 0 ? Math.max(insets.bottom - 12, theme.spacing[2]) : theme.spacing[2.5];

  return (
    <View
      style={[
        tabStyles.outer,
        {
          paddingBottom: bottomPad,
          paddingLeft: insets.left + theme.spacing[3],
          paddingRight: insets.right + theme.spacing[3],
        },
      ]}
    >
      <View style={tabStyles.dock}>
        {state.routes.slice(0, scanIndex).map((r, i) => renderItem(r, i))}

        <PressableScale
          scaleTo={0.92}
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            language === 'it' ? 'Scansiona un codice QR di pagamento' : 'Scan a payment QR code'
          }
          onPress={() => {
            feedback.tap();
            navigation.navigate('QRScanner');
          }}
          style={tabStyles.scanSlot}
        >
          <View style={tabStyles.scanButton}>
            <Ionicons name="scan" size={20} color={theme.colors.primary[500]} />
          </View>
          <Text style={[tabStyles.label, tabStyles.scanLabel]} numberOfLines={1}>
            {t('Scan')}
          </Text>
        </PressableScale>

        {state.routes.slice(scanIndex).map((r, i) => renderItem(r, i + scanIndex))}
      </View>
    </View>
  );
}

const makeStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    outer: {
      backgroundColor: theme.colors.background.primary,
      paddingTop: theme.spacing[1.5],
    },
    dock: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: theme.borderRadius.full,
      backgroundColor: theme.colors.surface.primary,
      borderWidth: 1,
      borderColor: theme.colors.border.medium,
      paddingHorizontal: theme.spacing[1.5],
      paddingVertical: theme.spacing[1.5],
      ...theme.shadows.lg,
    },
    item: {
      flex: 1,
      minHeight: 48,
      borderRadius: theme.borderRadius.full,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      paddingVertical: theme.spacing[1],
    },
    itemSelected: {
      backgroundColor: theme.colors.primary[500] + '18',
    },
    iconWrap: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 28,
      height: 24,
    },
    badge: {
      position: 'absolute',
      top: -3,
      right: -8,
      minWidth: theme.spacing[4],
      paddingHorizontal: theme.spacing[1],
      borderRadius: theme.borderRadius.full,
      backgroundColor: theme.colors.error[500],
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: {
      color: theme.colors.text.inverse,
      fontSize: 10,
      fontWeight: theme.typography.fontWeight.bold,
    },
    label: {
      fontSize: 10,
      fontWeight: theme.typography.fontWeight.semibold,
      textAlign: 'center',
    },
    scanSlot: {
      flex: 1,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    scanButton: {
      width: 40,
      height: 30,
      borderRadius: theme.borderRadius.full,
      backgroundColor: theme.colors.primary[500] + '20',
      borderWidth: 1.5,
      borderColor: theme.colors.primary[500],
      alignItems: 'center',
      justifyContent: 'center',
    },
    scanLabel: {
      color: theme.colors.primary[500],
    },
  });
