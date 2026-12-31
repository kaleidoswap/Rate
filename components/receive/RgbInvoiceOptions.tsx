import React, { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { SegmentedTabs } from '../SegmentedTabs';
import { Callout } from '../Callout';
import { Button } from '../Button';
import {
  RGB_CONFIRMATION_PRESETS, rgbExpiryPresets, rgbReceiveExpiry, utxoCounts,
  type RgbInvoiceKind, type RgbReceiveOptions, type RgbReceiveSupport, type RgbUtxo,
} from '../../utils/rgb-receive';

export interface RgbUtxoState {
  loading: boolean;
  error?: string;
  list?: RgbUtxo[];
}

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
  const [showTypeInfo, setShowTypeInfo] = useState(false);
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
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            {caption('Invoice type')}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Compare Standard and Private invoices"
              accessibilityState={{ expanded: showTypeInfo }}
              onPress={() => setShowTypeInfo(v => !v)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Ionicons name="information-circle-outline" size={16} color={showTypeInfo ? t.colors.primary[500] : t.colors.text.secondary} />
              <Text style={{ color: showTypeInfo ? t.colors.primary[500] : t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>
                Difference
              </Text>
            </TouchableOpacity>
          </View>

          <SegmentedTabs<RgbInvoiceKind>
            scrollable={false}
            fill
            options={[
              { key: 'witness', label: 'Standard' },
              { key: 'blinded', label: 'Private' },
            ]}
            value={options.kind}
            onChange={selectKind}
          />

          {hint(options.kind === 'witness'
            ? 'Witness invoice · No free slot needed. Sender funds the receiving output.'
            : 'Blinded invoice · Hides your receiving UTXO for privacy. Uses a receive slot.')}

          {showTypeInfo && (
            <View style={{
              padding: t.spacing[3],
              borderRadius: t.borderRadius.lg,
              backgroundColor: t.colors.background.primary,
              borderWidth: 1,
              borderColor: t.colors.border.light,
              gap: t.spacing[2.5],
            }}>
              <View style={{ gap: 2 }}>
                <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>
                  Standard (Witness)
                </Text>
                <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>
                  Works immediately with zero slots. The sender creates the receiving Bitcoin output, so your BTC address is visible to them.
                </Text>
              </View>
              <View style={{ gap: 2 }}>
                <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>
                  Private (Blinded)
                </Text>
                <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>
                  Blinds your receiving UTXO so the sender cannot see which Bitcoin output holds your RGB assets. Uses a free slot (or reuses an existing one).
                </Text>
              </View>
            </View>
          )}

          {options.kind === 'blinded' && counts?.free === 0 && (
            <View style={{ gap: t.spacing[2] }}>
              <Callout
                tone="warning"
                title="No free receive slot"
                message={support.createUtxos
                  ? 'No free receive slot. Create some below, or switch to Standard.'
                  : 'No free receive slot. Switch to Standard, or create slots on your node.'}
              />
              <View style={{ flexDirection: 'row', gap: t.spacing[2] }}>
                {counts.colorable > 0 && (
                  <Button
                    title="Use existing slot"
                    variant="secondary"
                    size="sm"
                    style={{ flex: 1 }}
                    onPress={() => onClose()}
                  />
                )}
                {support.createUtxos && onCreateUtxos && (
                  <Button
                    title="Create receive slots"
                    variant="primary"
                    size="sm"
                    style={{ flex: 1 }}
                    onPress={() => {
                      onClose();
                      onCreateUtxos();
                    }}
                    icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.inverse} />}
                  />
                )}
              </View>
            </View>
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

      {support.listUtxos && options.kind === 'blinded' && (
        <View style={{
          gap: t.spacing[2.5], padding: t.spacing[3.5], borderRadius: t.borderRadius.lg,
          backgroundColor: t.colors.background.primary, borderWidth: 1, borderColor: t.colors.border.light,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            {caption('Receive slots')}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Refresh receive slots" onPress={onLoadUtxos} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="refresh" size={14} color={t.colors.text.tertiary} />
            </TouchableOpacity>
          </View>
          {utxos?.loading && <ActivityIndicator size="small" color={t.colors.primary[500]} />}
          {!utxos?.loading && utxos?.error && hint(utxos.error, true)}
          {!utxos?.loading && counts && (
            <>
              {hint(`${counts.free} free of ${counts.colorable} receive slot${counts.colorable === 1 ? '' : 's'}`, counts.free === 0 && options.kind === 'blinded')}
              {utxos!.list!.filter(u => u.colorable).slice(0, 6).map((u, i) => (
                <View key={u.outpoint} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing[2] }}>
                  <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, flexShrink: 1 }}>{`Slot ${i + 1}`}</Text>
                  <Text style={{ color: u.allocations || u.pending ? t.colors.text.tertiary : t.colors.primary[500], fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>
                    {`${u.sats.toLocaleString('en-US')} sats · ${u.allocations || u.pending ? 'in use' : 'free'}`}
                  </Text>
                </View>
              ))}
            </>
          )}
          {support.createUtxos && onCreateUtxos && counts?.free !== 0 && (
            <Button
              title="Create receive slots"
              variant="secondary"
              size="sm"
              onPress={() => {
                onClose();
                onCreateUtxos();
              }}
              icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.primary} />}
            />
          )}
        </View>
      )}
    </View>
  );
}
