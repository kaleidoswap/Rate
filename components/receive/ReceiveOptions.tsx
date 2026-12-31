import React, { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { NetworkIcon } from '../NetworkIcon';
import { Sheet } from '../Sheet';
import { feedback } from '../../utils/feedback';
import type { AccountId } from '../../utils/account-routing';
import {
  chainLabel, METHOD_LABELS, type ChainGroup, type ReceiveChain, type ReceiveDestination, type ReceiveMethodId,
} from '../../utils/receive-routes';

const ACCOUNT_ICON: Record<AccountId, string> = { RGB: 'rgb', SPARK: 'spark', ARKADE: 'arkade', BARK: 'bark' };
/** Lightning into the RGB account lands on the RGB Lightning Node. */
const accountIcon = (account: AccountId, lightning: boolean) => (lightning && account === 'RGB' ? 'rln' : ACCOUNT_ICON[account]);

interface Choice<K extends string> {
  key: K;
  title: string;
  detail?: string;
  badge?: string;
  icon?: string;
  disabled?: string;
}

function OptionRow<K extends string>({ choice, active, onSelect }: { choice: Choice<K>; active: boolean; onSelect: () => void }) {
  const t = useAppTheme();
  const disabled = !!choice.disabled;
  return <TouchableOpacity
    accessible accessibilityRole="radio" accessibilityState={{ checked: active, disabled }}
    accessibilityLabel={[choice.title, choice.badge, choice.detail, choice.disabled].filter(Boolean).join(', ')}
    disabled={disabled} activeOpacity={0.7}
    onPress={() => { feedback.select(); onSelect(); }}
    style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], padding: t.spacing[3], borderRadius: t.borderRadius.lg,
      borderWidth: 1, borderColor: active ? t.colors.primary[500] : t.colors.border.light, opacity: disabled ? 0.5 : 1 }}>
    {!!choice.icon && <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.colors.surface.secondary, alignItems: 'center', justifyContent: 'center' }}>
      <NetworkIcon network={choice.icon} size={20} />
    </View>}
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
        <Text style={{ color: t.colors.text.primary, fontWeight: '600' }}>{choice.title}</Text>
        {!!choice.badge && <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>{choice.badge}</Text>}
      </View>
      {!!(choice.disabled ?? choice.detail) && <Text style={{ color: choice.disabled ? t.colors.warning[500] : t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>{choice.disabled ?? choice.detail}</Text>}
    </View>
    <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={active ? t.colors.primary[500] : t.colors.text.tertiary} />
  </TouchableOpacity>;
}

function destinationChoices(destinations: ReceiveDestination[], amountSats: number, showChain: boolean, iconOf: (account: AccountId) => string): Choice<AccountId>[] {
  return destinations.map(d => ({
    key: d.account, title: d.label, detail: d.detail, icon: iconOf(d.account),
    badge: showChain ? chainLabel(d.chain) : undefined,
    disabled: !d.available ? d.reason ?? 'Not available' : undefined,
  })).map(c => {
    const d = destinations.find(x => x.account === c.key)!;
    return !c.disabled && d.needsAmount && amountSats <= 0 ? { ...c, detail: `${d.detail}. Add an amount first.` } : c;
  });
}

type Page = 'method' | 'account' | 'network';

/** One setting: what it is, its current value, and a way in when there is more than one choice. */
function SettingRow({ label, value, icon, onPress }: { label: string; value: string; icon?: string; onPress?: () => void }) {
  const t = useAppTheme();
  return <TouchableOpacity
    accessible accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={`${label}: ${value}${onPress ? '. Change' : ''}`}
    disabled={!onPress} activeOpacity={0.7} onPress={onPress}
    style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], paddingVertical: t.spacing[2.5], paddingHorizontal: t.spacing[3.5],
      borderRadius: t.borderRadius.lg, backgroundColor: t.colors.background.primary }}>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>{label}</Text>
      <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.base, fontWeight: '600' }}>{value}</Text>
    </View>
    {!!icon && <NetworkIcon network={icon} size={20} />}
    {!!onPress && <Ionicons name="chevron-forward" size={17} color={t.colors.text.tertiary} />}
  </TouchableOpacity>;
}

/**
 * Everything about a request besides its asset and amount, behind one row under the code.
 * How the sender pays, where it lands and its network are separate settings: each shows
 * its value and opens its own list inside the same sheet.
 */
export function ReceiveOptions({
  visible, onOpen, onClose, summary, methods, method, onMethod, destinations, destination, onDestination, amountSats,
  chains = [], chain, onChain, accountLabel, iconFor = account => accountIcon(account, method === 'lightning'), methodIcons, children,
}: {
  visible: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** The current choices, on the closed row. */
  summary: string;
  methods: ReceiveMethodId[];
  method: ReceiveMethodId;
  onMethod: (method: ReceiveMethodId) => void;
  /** Where the method can land; for the universal code, where its Lightning part can. */
  destinations: ReceiveDestination[];
  destination: AccountId | null;
  onDestination: (account: AccountId) => void;
  amountSats: number;
  /** Universal code only. */
  chains?: ChainGroup[];
  chain?: ReceiveChain | null;
  onChain?: (chain: ReceiveChain) => void;
  /** An account's display name, for listing what each network includes. */
  accountLabel: (account: AccountId) => string;
  /** The icon of the account a payment lands in (RGB on this phone, the RGB node, Spark…). */
  iconFor?: (account: AccountId) => string;
  /** Icons per method; Ark lists each Ark account it can land in. */
  methodIcons?: Partial<Record<ReceiveMethodId, string[]>>;
  /** More settings and actions, under the route. */
  children?: React.ReactNode;
}) {
  const t = useAppTheme();
  const [page, setPage] = useState<Page | null>(null);
  const universal = method === 'universal';
  const labels: Record<Page, string> = {
    method: 'The sender pays with',
    account: universal ? 'You receive Lightning in' : 'You receive in',
    network: 'Network',
  };
  const current = destinations.find(d => d.account === destination);
  const activeChain = chain ?? chains[0]?.chain;
  const showChain = new Set(destinations.map(d => d.chain)).size > 1;
  const footnote = (text: string) => <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>{text}</Text>;
  const open = (next: Page) => () => { feedback.select(); setPage(next); };
  // Back to the settings, where the new value shows.
  const pick = <T,>(apply: (value: T) => void, value: T) => () => { apply(value); setPage(null); };

  return <>
    <TouchableOpacity
      accessible accessibilityRole="button" accessibilityLabel={`Options, ${summary}`} accessibilityState={{ expanded: visible }}
      onPress={() => { feedback.select(); setPage(null); onOpen(); }} activeOpacity={0.75}
      style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], marginTop: t.spacing[3], paddingVertical: t.spacing[2.5], paddingHorizontal: t.spacing[3.5],
        borderRadius: t.borderRadius.lg, borderWidth: 1, borderColor: t.colors.border.light, backgroundColor: t.colors.surface.primary }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700' }}>Options</Text>
        <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }} numberOfLines={1}>{summary}</Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={t.colors.text.tertiary} />
    </TouchableOpacity>

    <Sheet visible={visible} onClose={onClose} title={page ? labels[page] : 'Options'}>
      <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: t.spacing[2], paddingBottom: t.spacing[4] }}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {!!page && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to options" onPress={() => setPage(null)}
          style={{ minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: t.spacing[1] }}>
          <Ionicons name="chevron-back" size={17} color={t.colors.primary[500]} />
          <Text style={{ color: t.colors.primary[500], fontWeight: '600' }}>Options</Text>
        </TouchableOpacity>}

        {!page && <>
          <SettingRow label={labels.method} value={METHOD_LABELS[method]} icon={methodIcons?.[method]?.[0]} onPress={methods.length > 1 ? open('method') : undefined} />
          {destinations.length > 0 && <SettingRow label={labels.account} value={current?.label ?? (universal ? 'Not included' : 'Choose an account')} icon={current && iconFor(current.account)}
            onPress={destinations.length > 1 || !current ? open('account') : undefined} />}
          {chains.length > 1 && !!activeChain && <SettingRow label={labels.network} value={chainLabel(activeChain)} onPress={open('network')} />}
          {children}
        </>}

        {page === 'method' && methods.map(key => <OptionRow<ReceiveMethodId> key={key} active={key === method}
          choice={{ key, title: METHOD_LABELS[key], icon: methodIcons?.[key]?.[0] }} onSelect={pick(onMethod, key)} />)}

        {page === 'account' && <>
          {destinationChoices(destinations, amountSats, showChain, iconFor).map(c =>
            <OptionRow<AccountId> key={c.key} active={c.key === destination} choice={c} onSelect={pick(onDestination, c.key)} />)}
          {universal && footnote('This is for Lightning payments. A payment made another way lands in the account that takes it.')}
        </>}

        {page === 'network' && <>
          {chains.map(g => <OptionRow<ReceiveChain> key={g.chain} active={activeChain === g.chain}
            choice={{ key: g.chain, title: chainLabel(g.chain), detail: g.accounts.map(accountLabel).join(', ') }}
            onSelect={pick((value: ReceiveChain) => onChain?.(value), g.chain)} />)}
          {footnote('One code can only ask for payment on one network. Accounts on other networks are left out.')}
        </>}
      </ScrollView>
    </Sheet>
  </>;
}
