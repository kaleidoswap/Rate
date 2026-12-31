import { useArkadePaymentRecovery } from './hooks/useArkadePaymentRecovery';
// App.tsx
import 'react-native-gesture-handler';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Provider, useSelector } from 'react-redux';
import { PersistGate } from 'redux-persist/integration/react';
import { Ionicons } from '@expo/vector-icons';
import { View, Text, ActivityIndicator, Platform, SafeAreaView, Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WalletTabBar } from './components/WalletTabBar';
import { useFeature } from './hooks/useFeature';
import { MindCharacterBadge } from './components/mind/MindCharacter';
import { defineBackgroundPaymentCheck, scheduleBackgroundPaymentCheck } from './services/paymentNotifications';
import { ThemeProvider } from '@react-navigation/native';
import { BrandLoading } from './components/brand/BrandLoading';
import { StartupCover } from './components/brand/StartupCover';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer } from './components/Toast';
import { PersistenceLoading } from './components/PersistenceLoading';
import { AppLockGate } from './components/AppLockGate';
import { KaleidoPayRecovery } from './components/KaleidoPayRecovery';
import { FlashnetSwapRecovery } from './components/FlashnetSwapRecovery';
import { MakerSwapSettlement } from './components/MakerSwapSettlement';
import { PhoneWalletApprover } from './components/PhoneWalletApprover';
import PhoneWalletScreen from './screens/PhoneWalletScreen';
import { NwcPaymentApprover } from './components/NwcPaymentApprover';
import ChatNotifications from './components/ChatNotifications';
import PaymentNotifications from './components/PaymentNotifications';
import NetworkService from './services/NetworkService';
import { preloadFeedback } from './utils/feedback';
import { downloadAvailableUpdate } from './services/otaUpdates';

import { store, persistor } from './store';
import { closeAgentWallet, watchAgentWalletLifecycle } from './services/agentWallet/lifecycle';
import { selectAiMode, selectCrashReports, selectPrismoInTabBar } from './store/slices/settingsSlice';
import QVACService from './services/QVACService';
import { setCrashReporting } from './services/crashReporting';
import { theme, createNavigationTheme } from './theme';
import { AppThemeProvider, useAppTheme } from './theme/ThemeProvider';
import { AppAlertHost } from './components/AppAlertHost';
import { KaleidoThemeProvider } from '@kaleidorg/kaleido-ui/native';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { appFonts } from './theme/fonts';
// Side effect: apply Satoshi to every <Text>/<TextInput> app-wide.
import './theme/satoshiText';

// Hold the native splash until BrandLoading has laid out, so startup never
// drops to a blank frame between the launch image and the in-app loader.
void SplashScreen.preventAutoHideAsync();
import InitialLoadScreen from './screens/InitialLoadScreen';
import WalletSetupScreen from './screens/WalletSetupScreen';
import WalletRestoreScreen from './screens/WalletRestoreScreen';
import DashboardScreen from './screens/DashboardScreen';
import { asModalScreen } from './components/ModalPresentation';
import SendScreen from './screens/SendScreen';
import ReceiveScreen from './screens/ReceiveScreen';
import BridgeScreen from './screens/BridgeScreen';
import MerchantOfferScreen from './screens/MerchantOfferScreen';
import {useAppSelector} from './store/hooks';
import {isReceiverLink,canOpenReceiver} from './utils/receiver-link';
import PrismoReviewScreen from './screens/PrismoReviewScreen';
import WalletFlowsReviewScreen from './screens/WalletFlowsReviewScreen';
import WalletReviewScreen from './screens/WalletReviewScreen';
import DesignSystemScreen from './screens/DesignSystemScreen';
import QRScannerScreen from './screens/QRScannerScreen';
import AssetsScreen from './screens/AssetsScreen';
import SettingsScreen from './screens/SettingsScreen';
import AIAssistantScreen from './screens/AIAssistantScreen';
import MapScreen from './screens/MapScreen';
import ContactsScreen from './screens/ContactsScreen';
import ChatScreen from './screens/ChatScreen';
import SwapScreen from './screens/SwapScreen';
import MoveFundsScreen from './screens/MoveFundsScreen';
import NostrSettingsScreen from './screens/NostrSettingsScreen';
import OnboardingProfileScreen from './screens/OnboardingProfileScreen';
import ProfileEditScreen from './screens/ProfileEditScreen';
import ProfileScreen from './screens/ProfileScreen';
import AssetDetailScreen from './screens/AssetDetailScreen';
import SecuritySetupScreen from './screens/SecuritySetupScreen';
import HistoryScreen from './screens/HistoryScreen';
import LSPScreen from './screens/LSPScreen';
import LightningAddressScreen from './screens/LightningAddressScreen';
import MindSettingsScreen from './screens/MindSettingsScreen';
import AgentWalletScreen from './screens/AgentWalletScreen';
import WebRgbConnectionsScreen from './screens/WebRgbConnectionsScreen';
import { WebRgbApprover } from './components/WebRgbApprover';
import NWCConnectScreen from './screens/NWCConnectScreen';
import RgbNodeScreen from './screens/RgbNodeScreen';

export type RootStackParamList = {
  InitialLoad: undefined;
  WalletSetup: undefined;
  WalletRestore: undefined;
  SecuritySetup: { walletId?: number; isInitialSetup?: boolean; mode?: 'setup' | 'pin' | 'disablePin' };
  Dashboard: undefined;
  Settings: undefined;
  PrismoChat: undefined;
  Send: { selectedAsset?: any; preferredAccount?: 'BARK'; prefilledAddress?: string; contactName?: string; prefilledAmountSat?: number; resumePayment?: boolean } | undefined;
  MerchantOffer: undefined;
  Receive: import('./utils/receive-routes').ReceiveParams | undefined;
  Bridge: undefined;
  QRScanner: { mode?: 'payment' | 'contact' | 'browser'; returnScreen?: string } | undefined;
  Assets: { issue?: boolean } | undefined;
  DesignSystem: undefined;
  WalletReview: undefined;
  PrismoReview: { state?: string } | undefined;
  WalletFlowsReview: { page?: string; state?: string; query?: string; period?: string } | undefined;
  MoveFunds: { from?: import('./services/moveFunds').MoveAccount } | undefined;
  Swap: { fromAsset?: string; toAsset?: string; fromAmountSat?: number; fromAmountUnits?: number } | undefined;
  NostrSettings: undefined;
  Profile: undefined;
  ProfileEdit: undefined;
  OnboardingProfile: { preview?: boolean } | undefined;
  AssetDetail: { asset: any };
  Map: undefined;
  LSP: undefined;
  MindSettings: undefined;
  AgentWallet: undefined;
  LightningAddress: undefined;
  WebRgbConnections: undefined;
  PhoneWallet: { scanned?: string } | undefined;
  NWCConnect: { scanned?: string } | undefined;
  RgbNode: undefined;
  Chat: { pubkey: string; name?: string; npub?: string; avatarUrl?: string };
};

type TabBarIconProps = {
  focused: boolean;
  color: string;
  size: number;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

/**
 * Flows (send, receive, scan…) cover the whole screen and slide up, closed with
 * an X or a swipe down. Not iOS's native sheet: its card draws a light rim
 * along the rounded edges, and stacking sheets shrinks the ones below.
 */
const FLOW_OPTIONS = { animation: 'slide_from_bottom', gestureDirection: 'vertical' } as const;
const Tab = createBottomTabNavigator();

function DashboardTabs() {
  const theme = useAppTheme();
  // Prismo opens from Settings; it joins the bar only when the user asks for it there.
  const prismoFeature = useFeature('prismo');
  const prismo = useAppSelector(selectPrismoInTabBar) && prismoFeature;

  return (
    <Tab.Navigator
      tabBar={(props) => <WalletTabBar {...props} />}
      screenOptions={{
        tabBarActiveTintColor: theme.colors.primary[600],
        tabBarInactiveTintColor: theme.colors.gray[400],
        tabBarStyle: {
          backgroundColor: theme.colors.surface.primary,
          borderTopWidth: 0,
          elevation: 0,
          height: Platform.OS === 'ios' ? 88 : 68,
          paddingTop: Platform.OS === 'ios' ? 8 : 8,
          paddingBottom: Platform.OS === 'ios' ? 28 : 12,
          shadowColor: theme.shadows.lg.shadowColor,
          shadowOffset: theme.shadows.lg.shadowOffset,
          shadowOpacity: theme.shadows.lg.shadowOpacity,
          shadowRadius: theme.shadows.lg.shadowRadius,
        },
        tabBarLabelStyle: {
          fontSize: theme.typography.fontSize.xs,
          fontWeight: '600',
          marginTop: 4,
        },
        tabBarIconStyle: {
          marginTop: 0,
        },
        headerShown: false,
      }}
    >
      <Tab.Screen
        name="DashboardTab"
        component={DashboardScreen}
        options={{
          tabBarLabel: 'Wallet',
          tabBarIcon: ({ focused, color, size }: TabBarIconProps) => (
            <Ionicons
              name={focused ? 'wallet' : 'wallet-outline'}
              size={22}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Contacts"
        component={ContactsScreen}
        options={{
          tabBarLabel: 'Contacts',
          tabBarIcon: ({ focused, color }: TabBarIconProps) => (
            <Ionicons name={focused ? 'people' : 'people-outline'} size={22} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Activity"
        component={HistoryScreen}
        options={{
          tabBarLabel: 'Activity',
          tabBarIcon: ({ focused, color }: TabBarIconProps) => (
            <Ionicons name={focused ? 'receipt' : 'receipt-outline'} size={22} color={color} />
          ),
        }}
      />
      {prismo && <Tab.Screen
        name="Prismo"
        component={MindTabScreen}
        options={{
          tabBarLabel: 'Prismo',
          tabBarIcon: ({ focused, color }: TabBarIconProps) => (
            <MindCharacterBadge size={22} color={color} focused={focused} />
          ),
        }}
      />}
      <Tab.Screen
        name="SettingsTab"
        component={SettingsScreen}
        options={{
          tabBarLabel: 'Settings',
          tabBarIcon: ({ focused, color }: TabBarIconProps) => (
            <Ionicons name={focused ? 'settings' : 'settings-outline'} size={22} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

function AppNavigator() {
  useArkadePaymentRecovery();
  const receiverNavigation = React.useRef(createNavigationContainerRef<RootStackParamList>()).current;
  const pendingReceiverLink = React.useRef(false);
  const pendingReviewLink = React.useRef<string | null>(null);
  const initialized = useAppSelector(s => s.wallet.isInitialized);
  const merchantOffer = useFeature('merchantOffer');
  const features = {
    prismo: useFeature('prismo'), social: useFeature('social'), map: useFeature('map'), lsp: useFeature('lsp'),
    nwc: useFeature('nwc'), rgbNode: useFeature('rgbNode'), makerSwaps: useFeature('makerSwaps'),
  };
  // A wallet connected before its feature went to Labs keeps its connection screens.
  const hasNwc = useAppSelector(s => (s.nostr?.nwcConnections?.length ?? 0) > 0);
  const unlocked = useAppSelector(s => s.wallet.isUnlocked);
  const openPendingReceiver = React.useCallback(() => {
    const route = receiverNavigation.getCurrentRoute()?.name;
    if (__DEV__ && pendingReviewLink.current && receiverNavigation.isReady() && initialized && unlocked) {
      const link = new URL(pendingReviewLink.current);
      pendingReviewLink.current = null;
      if (link.searchParams.get('page') === 'prismo') { receiverNavigation.navigate('PrismoReview', { state: link.searchParams.get('state') ?? undefined }); return; }
      if (link.searchParams.get('page') === 'profile') { receiverNavigation.navigate('OnboardingProfile', { preview: true }); return; }
      receiverNavigation.navigate('WalletFlowsReview', { page: link.searchParams.get('page') ?? undefined, state: link.searchParams.get('state') ?? undefined, query: link.searchParams.get('query')?.slice(0, 80), period: link.searchParams.get('period') ?? undefined });
      return;
    }
    if (!pendingReceiverLink.current || !receiverNavigation.isReady() || !canOpenReceiver(initialized, unlocked, route)) return;
    pendingReceiverLink.current = false;
    if (route !== 'MerchantOffer') receiverNavigation.navigate('MerchantOffer');
  }, [initialized, unlocked, receiverNavigation]);
  React.useEffect(() => {
    let active = true;
    const accept = (url: string | null) => { if (__DEV__ && active && url && /^com\.kaleidoswap\.wallet:\/\/preview\/wallet-flows(?:\?|$)/.test(url)) { pendingReviewLink.current = url; openPendingReceiver(); return; } if (active && url && merchantOffer && isReceiverLink(url)) { pendingReceiverLink.current = true; openPendingReceiver(); } };
    const subscription = Linking.addEventListener('url', event => accept(event.url));
    void Linking.getInitialURL().then(accept).catch(() => {});
    openPendingReceiver();
    return () => { active = false; subscription.remove(); };
  }, [openPendingReceiver, merchantOffer]);
  const navigationTheme = createNavigationTheme();
  const theme = useAppTheme();

  return (
    <NavigationContainer ref={receiverNavigation} onReady={openPendingReceiver} onStateChange={openPendingReceiver} theme={navigationTheme}>
      <Stack.Navigator
        initialRouteName="InitialLoad"
        screenOptions={{
          headerShown: false,
          // One push transition on both platforms, and swipe back from anywhere on iOS.
          animation: 'slide_from_right',
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
          contentStyle: { backgroundColor: theme.colors.background.primary },
        }}
      >
        {/* Root screens replace each other: they fade, and there is nothing to swipe back to. */}
        <Stack.Screen name="InitialLoad" component={InitialLoadScreen} options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="WalletSetup" component={WalletSetupScreen} options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="WalletRestore" component={WalletRestoreScreen} />
        <Stack.Screen name="SecuritySetup" component={SecuritySetupScreen} options={{ gestureEnabled: false }} />
        <Stack.Screen name="Dashboard" component={DashboardTabs} options={{ animation: 'fade', gestureEnabled: false }} />
        {/* Settings and its pages: full screen, slide in sideways, back arrow. */}
        <Stack.Screen name="Settings" component={SettingsScreen} />
        {features.prismo && <Stack.Screen name="PrismoChat" component={MindTabScreen} />}
        <Stack.Screen name="Profile" component={ProfileScreen} />
        <Stack.Screen name="PhoneWallet" component={PhoneWalletScreen} />
        <Stack.Screen name="NostrSettings" component={NostrSettingsScreen} />
        {features.prismo && <Stack.Screen name="MindSettings" component={MindSettingsScreen} />}
        {features.prismo && <Stack.Screen name="AgentWallet" component={AgentWalletScreen} />}
        <Stack.Screen name="WebRgbConnections" component={WebRgbConnectionsScreen} />
        {(features.nwc || features.rgbNode || hasNwc) && <Stack.Screen name="NWCConnect" component={NWCConnectScreen} />}
        {(features.rgbNode || hasNwc) && <Stack.Screen name="RgbNode" component={RgbNodeScreen} />}
        <Stack.Screen name="OnboardingProfile" component={OnboardingProfileScreen} />
        <Stack.Screen name="LightningAddress" component={LightningAddressScreen} />
        {features.lsp && <Stack.Screen name="LSP" component={LSPScreen} />}
        {__DEV__ && <Stack.Screen name="PrismoReview" component={PrismoReviewScreen} />}
        {__DEV__ && <Stack.Screen name="WalletFlowsReview" component={WalletFlowsReviewScreen} />}
        {__DEV__ && <Stack.Screen name="WalletReview" component={WalletReviewScreen} />}
        {__DEV__ && <Stack.Screen name="DesignSystem" component={DesignSystemScreen} />}
        {/* Short flows: full screen, slide up from the bottom, close button. */}
        <Stack.Screen name="Send" component={asModalScreen(SendScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="ProfileEdit" component={asModalScreen(ProfileEditScreen)} options={FLOW_OPTIONS} />
        {merchantOffer && <Stack.Screen name="MerchantOffer" component={asModalScreen(MerchantOfferScreen)} options={FLOW_OPTIONS} />}
        <Stack.Screen name="Receive" component={asModalScreen(ReceiveScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="Bridge" component={asModalScreen(BridgeScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="QRScanner" component={asModalScreen(QRScannerScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="Assets" component={asModalScreen(AssetsScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="MoveFunds" component={asModalScreen(MoveFundsScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="Swap" component={asModalScreen(SwapScreen)} options={FLOW_OPTIONS} />
        <Stack.Screen name="AssetDetail" component={asModalScreen(AssetDetailScreen)} options={FLOW_OPTIONS} />
        {features.social && <Stack.Screen name="Chat" component={ChatScreen} options={{ presentation: 'card', headerShown: false }} />}
        {features.map && <Stack.Screen name="Map" component={MapScreen} />}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

/** A render error in KaleidoMind stays inside its tab instead of replacing the whole app. */
function MindTabScreen(props: React.ComponentProps<typeof AIAssistantScreen>) {
  return (
    <ErrorBoundary>
      <AIAssistantScreen {...props} />
    </ErrorBoundary>
  );
}

/**
 * Mirrors the persisted KaleidoMind mode (settings.aiMode) into the QVACService master
 * kill switch, so the on-device AI worklet can never start unless the user has
 * explicitly opted in. Rendered inside the Redux Provider + PersistGate.
 */
/** Starts or stops crash reporting to match the user's opt-in. */
function CrashReportingSync() {
  const enabled = useSelector(selectCrashReports);
  React.useEffect(() => { setCrashReporting(enabled); }, [enabled]);
  return null;
}

function QVACEnabledSync() {
  const aiMode = useSelector(selectAiMode);
  const prismo = useFeature('prismo');
  React.useEffect(() => {
    QVACService.getInstance().setEnabled(prismo && aiMode !== 'off');
  }, [aiMode, prismo]);
  return null;
}

export default function App() {
  const navigationTheme = createNavigationTheme();
  // Load the Satoshi brand typeface (shipped by kaleido-ui) before first paint
  // so the app-wide Text patch resolves real faces rather than the system fallback.
  const [fontsLoaded, fontError] = useFonts(appFonts);

  React.useEffect(() => {
    // The background balance check and its task definition live outside Redux
    // (a background task has no store); both are set up here, at app start.
    defineBackgroundPaymentCheck();
    void scheduleBackgroundPaymentCheck(true).catch(e => console.warn('[push] could not schedule background check', e));

    // Initialize network monitoring
    const networkService = NetworkService.getInstance();
    networkService.initialize().catch(error => {
      console.error('Failed to initialize network monitoring:', error);
    });

    // Warm the UI sound cache so the first tap/chime plays without synthesis lag.
    preloadFeedback();

    // Fetch a compatible OTA bundle in the background. expo-updates applies it
    // on the next cold start; never reload here (a payment may be in flight).
    void downloadAvailableUpdate();

    const stopAgentLifecycle = watchAgentWalletLifecycle(store, closeAgentWallet);

    return () => {
      networkService.cleanup();
      stopAgentLifecycle();
    };
  }, []);

  // Keep wallets accessible even if a bundled font fails to load.
  if (!fontsLoaded && !fontError) {
    return <BrandLoading />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <Provider store={store}>
            <PersistGate loading={null} persistor={persistor}>
              <QVACEnabledSync />
              <CrashReportingSync />
              <KaleidoPayRecovery />
              <FlashnetSwapRecovery />
              <MakerSwapSettlement />
              <ChatNotifications />
              <PaymentNotifications />
              <AppThemeProvider>
                <KaleidoThemeProvider>
                  <ThemeProvider value={navigationTheme}>
                    <StatusBar style="light" backgroundColor="transparent" translucent={true} />
                    <AppNavigator />
                    <ToastContainer />
                    <NwcPaymentApprover />
                    <WebRgbApprover />
                    <PhoneWalletApprover />
                    <AppAlertHost />
                    <AppLockGate />
                  </ThemeProvider>
                </KaleidoThemeProvider>
              </AppThemeProvider>
            </PersistGate>
            {/* Outside PersistGate so hydration cannot drop the loader for a blank frame. */}
            <PersistenceLoading />
            <StartupCover />
          </Provider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

