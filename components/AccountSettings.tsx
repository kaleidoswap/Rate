import { ArkadeMaintenanceSettings } from './ArkadeMaintenanceSettings';
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Switch } from 'react-native';
import { useAppTheme } from '../theme/ThemeProvider';
import { Button } from './Button';
import DatabaseService from '../services/DatabaseService';
import { currentBarkHost } from '../services/protocols/barkPreferences';
import { getDefaultArkadeServerUrl, NETWORK_LABEL, type ProtocolNetwork } from '../services/protocols/networkConfig';
import { validateAccountEndpoint } from '../services/protocols/accountEndpoints';

type Props = {
  account: 'SPARK' | 'ARKADE' | 'BARK'; walletId: number; network: string;
  connected: boolean; busy: boolean; error?: string; onNetwork: () => void;
  onReconnect: () => void;
  onSave: (config: Record<string, unknown>) => void;
  /** Whether this wallet uses the account; with onEnabled, a switch turns it on or off. */
  enabled?: boolean;
  onEnabled?: (on: boolean) => void;
  children?: React.ReactNode;
};
const USE_TEXT: Record<Props['account'], string> = {
  SPARK: 'Bitcoin, Lightning and tokens.',
  ARKADE: 'Low-fee off-chain bitcoin.',
  BARK: 'Bitcoin on Second’s Ark network.',
};
export function AccountSettings(props: Props) {
  const theme = useAppTheme();
  const [serverExpanded, setServerExpanded] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const accountBusy = props.busy || maintenanceBusy;
  const [server, setServer] = useState('');
  const [explorer, setExplorer] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    if (props.account !== 'ARKADE') return;
    DatabaseService.getInstance().getWalletNetworks(props.walletId).then(networks => {
      const stored = networks.find(n => n.type === 'arkade');
      const config = stored?.config ? JSON.parse(stored.config) : {};
      if (mounted) { setServer(config.arkServerUrl || getDefaultArkadeServerUrl(props.network as ProtocolNetwork)); setExplorer(config.esploraUrl || ''); setReady(true); }
    }).catch(() => { if (mounted) setError('Could not load account settings. Reopen this page to try again.'); });
    return () => { mounted = false; };
  }, [props.account, props.walletId, props.network]);
  const styles = StyleSheet.create({
    card: {
      backgroundColor: theme.colors.surface.primary,
      borderRadius: theme.borderRadius.lg,
      borderWidth: 1,
      borderColor: theme.colors.border.light,
      padding: theme.spacing[4],
      gap: theme.spacing[3],
      marginBottom: theme.spacing[4],
    },
    sectionEyebrow: {
      color: theme.colors.text.tertiary,
      fontSize: theme.typography.fontSize.xs,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      marginBottom: theme.spacing[1.5],
      marginLeft: theme.spacing[1],
    },
    statusHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing[2],
    },
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: theme.spacing[2.5],
      paddingVertical: 4,
      borderRadius: theme.borderRadius.full,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    statusBadgeText: {
      fontSize: theme.typography.fontSize.xs,
      fontWeight: '700',
    },
    title: { color: theme.colors.text.primary, fontSize: 16, fontWeight: '600' },
    text: { color: theme.colors.text.secondary, fontSize: 14, lineHeight: 20 },
    action: { minHeight: 48, justifyContent: 'center' },
    link: { color: theme.colors.primary[500], fontSize: 16 },
    input: {
      color: theme.colors.text.primary,
      backgroundColor: theme.colors.background.primary,
      borderColor: theme.colors.border.medium,
      borderWidth: 1,
      borderRadius: theme.borderRadius.md,
      padding: 12,
      minHeight: 48,
    },
    error: { color: theme.colors.error[500], fontSize: 14 },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[3], minHeight: 48 },
  });
  const action = (label: string, onPress: () => void, disabled = accountBusy) => <Button title={label} variant={label === 'Save and reconnect' ? 'primary' : 'secondary'} onPress={onPress} disabled={disabled} />;
  const host = props.account === 'BARK' ? currentBarkHost() : null;
  const off = props.onEnabled && props.enabled === false;
  return <>
    {props.onEnabled && <View style={styles.card}>
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Use this account</Text>
          <Text style={styles.text}>{USE_TEXT[props.account]}</Text>
        </View>
        <Switch accessibilityLabel="Use this account" value={!!props.enabled} disabled={accountBusy} onValueChange={props.onEnabled}
          trackColor={{ true: theme.colors.primary[500], false: theme.colors.gray[300] }} />
      </View>
    </View>}
    {!off && <>
      <Text style={styles.sectionEyebrow}>Connection</Text>
      <View style={styles.card}>
        <View style={styles.statusHeader}>
          <Text style={styles.title}>
            Network: {props.account === 'BARK' && props.network === 'signet' ? 'Signet' : NETWORK_LABEL[props.network as ProtocolNetwork] ?? props.network}
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: props.connected ? theme.colors.primary[500] + '1F' : theme.colors.surface.elevated }]}>
            <View style={[styles.statusDot, { backgroundColor: props.connected ? theme.colors.primary[500] : theme.colors.text.tertiary }]} />
            <Text style={[styles.statusBadgeText, { color: props.connected ? theme.colors.primary[500] : theme.colors.text.secondary }]}>
              {props.busy ? 'Connecting…' : props.connected ? 'Connected' : 'Offline'}
            </Text>
          </View>
        </View>
        {!!props.error && <Text accessibilityRole="alert" style={styles.error}>{props.error}</Text>}
        <Text style={styles.text}>Mainnet uses real bitcoin. Test networks have separate balances.</Text>
        {action('Change network', props.onNetwork)}
        {action('Reconnect account', props.onReconnect)}
      </View>
    </>}
    {!off && props.account === 'SPARK' && <>
      <Text style={styles.sectionEyebrow}>Server</Text>
      <View style={styles.card}><Text style={styles.title}>Spark connection</Text><Text style={styles.text}>Servers are managed automatically.</Text></View>
    </>}
    {!off && props.account === 'BARK' && <View style={styles.card}><Text style={styles.title}>Connection details</Text><Text style={styles.text}>Current connection: {host?.network ?? 'Not configured'}</Text><Text style={styles.text}>Ark server</Text><Text selectable style={styles.text}>{host?.arkServerUrl || 'Not configured'}</Text><Text style={styles.text}>Bitcoin explorer</Text><Text selectable style={styles.text}>{host?.esploraUrl || 'Not configured'}</Text><Text style={styles.text}>Servers are managed by Bark.</Text></View>}
    {!off && props.account === 'ARKADE' && <ArkadeMaintenanceSettings walletId={props.walletId} connected={props.connected} busy={props.busy} onSave={props.onSave} onBusyChange={setMaintenanceBusy} />}
    {!off && props.account === 'ARKADE' && <View style={styles.card}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: serverExpanded }} onPress={() => setServerExpanded(!serverExpanded)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 }}><Text style={styles.title}>Server settings</Text><Text style={styles.title}>{serverExpanded ? '−' : '+'}</Text></TouchableOpacity>
      {serverExpanded && <><Text style={styles.text}>Use endpoints for the selected network. Saving reconnects this account.</Text>
      <Text style={styles.text}>Ark server</Text><TextInput accessibilityLabel="Ark server URL" style={styles.input} value={server} onChangeText={setServer} editable={ready && !accountBusy} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Text style={styles.text}>Bitcoin explorer (optional)</Text><TextInput accessibilityLabel="Bitcoin explorer URL" style={styles.input} value={explorer} onChangeText={setExplorer} editable={ready && !accountBusy} placeholder="Default explorer" placeholderTextColor={theme.colors.text.tertiary} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {action('Use network defaults', () => { setServer(getDefaultArkadeServerUrl(props.network as ProtocolNetwork)); setExplorer(''); setError(''); }, !ready || accountBusy)}
      {action('Save and reconnect', () => { try { const arkServerUrl = validateAccountEndpoint(server); const esploraUrl = explorer.trim() ? validateAccountEndpoint(explorer) : undefined; setError(''); props.onSave({ arkServerUrl, esploraUrl }); } catch (e) { setError((e as Error).message); } }, !ready || accountBusy)}
      </>}
    </View>}
    {props.children}
  </>;
}
