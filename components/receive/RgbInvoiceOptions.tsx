import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { SegmentedTabs } from '../SegmentedTabs';
import { Callout } from '../Callout';
import { Button } from '../Button';
import { PressableScale } from '../PressableScale';
import { feedback } from '../../utils/feedback';
import {
  RGB_CONFIRMATION_PRESETS, rgbExpiryPresets, rgbReceiveExpiry, utxoCounts,
  type RgbInvoiceKind, type RgbReceiveOptions, type RgbReceiveSupport, type RgbUtxo,
} from '../../utils/rgb-receive';

export interface RgbUtxoState {
  loading: boolean;
  error?: string;
  list?: RgbUtxo[];
}

const KINDS: { kind: RgbInvoiceKind; label: string; detail: string; slotDetail?: string }[] = [
  { kind: 'witness', label: 'Standard', detail: 'Works right away. The sender sees the bitcoin address you receive on.' },
  { kind: 'blinded', label: 'Private', detail: 'Hides that address from the sender.', slotDetail: 'Uses a free receive slot.' },
];

/** The invoice's terms in a few words; one confirmation is the default and goes unsaid. */
export function rgbInvoiceSummary(support: RgbReceiveSupport, options: RgbReceiveOptions, requestExpirySeconds: number, proxyV1 = false): string[] {
  const expiry = rgbReceiveExpiry(options.durationSeconds ?? requestExpirySeconds, proxyV1);
  return [
    support.expiry && (rgbExpiryPresets(proxyV1).find(preset => preset.seconds === expiry)?.label ?? `${expiry} sec`),
    support.invoiceKind && (options.kind === 'witness' ? 'Standard' : 'Private'),
    support.minConfirmations && options.minConfirmations > 1 && `${options.minConfirmations} confirmations`,
  ].filter((part): part is string => !!part);
}

/** An RGB invoice's own settings, shown inside Receive's options. */
export function RgbInvoiceOptions({ support, options, onChange, requestExpirySeconds, proxyV1 = false, utxos, onLoadUtxos, onCreateUtxos, onClose }: {
  support: RgbReceiveSupport;
  options: RgbReceiveOptions;
  onChange: (options: RgbReceiveOptions) => void;
  /** The expiry the invoice gets when none is picked here. */
  requestExpirySeconds: number;
  proxyV1?: boolean;
  utxos: RgbUtxoState | null;
  onLoadUtxos: () => void;
  onCreateUtxos?: () => void;
  /** Closes the sheet these settings are in. */
  onClose: () => void;
}) {
  const t = useAppTheme();
  if (!support.invoiceKind && !support.expiry && !support.minConfirmations) return null;

  const caption = (text: string) => (
    <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>{text}</Text>
  );
  const hint = (text: string, warn = false) => (
    <Text style={{ color: warn ? t.colors.warning[500] : t.colors.text.secondary, fontSize: t.typography.fontSize.sm, lineHeight: 19 }}>{text}</Text>
  );
  const expiry = rgbReceiveExpiry(options.durationSeconds ?? requestExpirySeconds, proxyV1);
  const expiryPresets = rgbExpiryPresets(proxyV1);
  const counts = utxos?.list ? utxoCounts(utxos.list) : null;
  const selectKind = (kind: RgbInvoiceKind) => {
    if (kind === options.kind) return;
    onChange({ ...options, kind });
    if (kind === 'blinded' && support.listUtxos && !utxos) onLoadUtxos();
  };

  return (
    <View style={{ gap: t.spacing[4], paddingTop: t.spacing[2] }}>
      {support.invoiceKind && (
        <View style={{ gap: t.spacing[2.5] }}>
          {caption('Invoice type')}
          {KINDS.map(({ kind, label, detail, slotDetail }) => {
            const active = options.kind === kind;
            return (
              <PressableScale key={kind} scaleTo={0.98} accessibilityRole="radio" accessibilityState={{ checked: active }} accessibilityLabel={label}
                accessibilityHint={detail} onPress={() => { feedback.select(); selectKind(kind); }}
                style={{
                  flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], padding: t.spacing[3.5], borderRadius: t.borderRadius.lg, borderWidth: 1,
                  borderColor: active ? t.colors.primary[500] : t.colors.border.light, backgroundColor: t.colors.background.primary,
                }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600' }}>{label}</Text>
                  {hint(slotDetail ? `${detail} ${slotDetail}` : detail)}
                  {active && kind === 'blinded' && !!counts?.free && hint(`${counts.free} free now.`)}
                </View>
                <Ionicons name={active ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={active ? t.colors.primary[500] : t.colors.text.tertiary} />
              </PressableScale>
            );
          })}

          {options.kind === 'blinded' && utxos?.loading && <ActivityIndicator size="small" color={t.colors.primary[500]} accessibilityLabel="Checking receive slots" />}
          {options.kind === 'blinded' && !utxos?.loading && !!utxos?.error && (
            <Callout tone="warning" message={utxos.error}>
              <Button title="Try again" variant="secondary" size="sm" onPress={onLoadUtxos} />
            </Callout>
          )}
          {options.kind === 'blinded' && !utxos?.loading && counts?.free === 0 && (
            <>
              <Callout tone="warning" title="No free receive slot" message={support.createUtxos
                ? 'A new private invoice needs one. Add slots with a small bitcoin transaction, or use Standard.'
                : 'A new private invoice needs one. Add slots on your node, or use Standard.'} />
              {support.createUtxos && onCreateUtxos && <Button title="Add slots" size="sm" fullWidth onPress={() => { onClose(); onCreateUtxos(); }} />}
            </>
          )}
        </View>
      )}

      {support.expiry && (
        <View style={{ gap: t.spacing[2] }}>
          {caption('Expires in')}
          <SegmentedTabs<string>
            options={expiryPresets.map(p => ({ key: String(p.seconds), label: p.label }))}
            value={String(expiry)}
            onChange={(key) => onChange({ ...options, durationSeconds: Number(key) === rgbReceiveExpiry(requestExpirySeconds, proxyV1) ? null : Number(key) })} />
        </View>
      )}

      {support.minConfirmations && (
        <View style={{ gap: t.spacing[2] }}>
          {caption('Confirmations')}
          <SegmentedTabs<string> scrollable={false} fill
            options={RGB_CONFIRMATION_PRESETS.map(n => ({ key: String(n), label: n === 1 ? '1 block' : `${n} blocks` }))}
            value={String(options.minConfirmations)}
            onChange={(key) => onChange({ ...options, minConfirmations: Number(key) })} />
          {hint('How many blocks the sender’s transaction needs before the asset counts as received.')}
        </View>
      )}
    </View>
  );
}
