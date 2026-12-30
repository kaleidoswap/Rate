import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { SegmentedTabs } from '../SegmentedTabs';
import { Callout } from '../Callout';
import { Button } from '../Button';
import { Sheet } from '../Sheet';
import {
  RGB_CONFIRMATION_PRESETS, rgbExpiryPresets, rgbReceiveExpiry, utxoCounts,
  type RgbInvoiceKind, type RgbReceiveOptions, type RgbReceiveSupport, type RgbUtxo,
} from '../../utils/rgb-receive';

export interface RgbUtxoState {
  loading: boolean;
  error?: string;
  list?: RgbUtxo[];
}

export function RgbInvoiceOptions({ support, options, onChange, requestExpirySeconds, proxyV1 = false, utxos, onLoadUtxos, onCreateUtxos }: {
  support: RgbReceiveSupport;
  options: RgbReceiveOptions;
  onChange: (options: RgbReceiveOptions) => void;
  /** The expiry the invoice gets when none is picked here. */
  requestExpirySeconds: number;
  proxyV1?: boolean;
  utxos: RgbUtxoState | null;
  onLoadUtxos: () => void;
  onCreateUtxos?: () => void;
}) {
  const t = useAppTheme();
  const [modalVisible, setModalVisible] = useState(false);
  if (!support.invoiceKind && !support.expiry && !support.minConfirmations) return null;

  const caption = (text: string) => (
    <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>{text}</Text>
  );
  const hint = (text: string, warn = false) => (
    <Text style={{ color: warn ? t.colors.warning[500] : t.colors.text.secondary, fontSize: t.typography.fontSize.sm, lineHeight: 19 }}>{text}</Text>
  );
  const expiry = rgbReceiveExpiry(options.durationSeconds ?? requestExpirySeconds, proxyV1);
  const expiryPresets = rgbExpiryPresets(proxyV1);
  const summary = [
    support.invoiceKind && (options.kind === 'witness' ? 'Standard' : 'Private'),
    support.expiry && (expiryPresets.find(preset => preset.seconds === expiry)?.label ?? `${expiry} sec`),
    support.minConfirmations && (options.minConfirmations === 1 ? '1 confirmation' : `${options.minConfirmations} confirmations`),
  ].filter(Boolean);
  const counts = utxos?.list ? utxoCounts(utxos.list) : null;
  const selectKind = (kind: RgbInvoiceKind) => {
    if (kind === options.kind) return;
    onChange({ ...options, kind });
    if (kind === 'blinded' && support.listUtxos && !utxos) onLoadUtxos();
  };

  return (
    <>
      <View style={{
        marginTop: t.spacing[3], borderRadius: t.borderRadius.lg,
        borderWidth: 1, borderColor: t.colors.border.light, backgroundColor: t.colors.surface.primary,
      }}>
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel={`Invoice options, ${summary.join(', ')}`}
          accessibilityState={{ expanded: modalVisible }}
          onPress={() => setModalVisible(true)}
          activeOpacity={0.75}
          style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], paddingVertical: t.spacing[2.5], paddingHorizontal: t.spacing[3.5] }}
        >
          <View style={{
            width: 34, height: 34, borderRadius: t.borderRadius.md,
            backgroundColor: t.colors.surface.secondary, alignItems: 'center', justifyContent: 'center',
          }}>
            <Ionicons name="options-outline" size={17} color={t.colors.primary[500]} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700' }}>Invoice options</Text>
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }} numberOfLines={1}>{summary.join(' · ')}</Text>
          </View>
          {counts && (
            <View style={{
              flexDirection: 'row', alignItems: 'center', gap: 5,
              paddingHorizontal: t.spacing[2], paddingVertical: 3,
              borderRadius: t.borderRadius.full,
              backgroundColor: (counts.free > 0 ? t.colors.success[500] : t.colors.warning[500]) + '1F',
            }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: counts.free > 0 ? t.colors.success[500] : t.colors.warning[500] }} />
              <Text style={{ fontSize: 11, fontWeight: '700', color: counts.free > 0 ? t.colors.success[500] : t.colors.warning[500] }}>
                {`${counts.free} slot${counts.free === 1 ? '' : 's'}`}
              </Text>
            </View>
          )}
          <Ionicons name="chevron-forward" size={17} color={t.colors.text.tertiary} />
        </TouchableOpacity>
      </View>

      {/* Dedicated Modal for RGB Receive Options */}
      <Sheet
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        title="Invoice options"
        subtitle="RGB invoice type, expiry and receive slots"
      >
        <ScrollView contentContainerStyle={{ gap: t.spacing[4], paddingBottom: t.spacing[4] }} showsVerticalScrollIndicator={false}>
          {support.invoiceKind && (
            <View style={{ gap: t.spacing[2.5] }}>
              {caption('Invoice type')}
              {([
                {
                  key: 'witness' as const,
                  title: 'Standard',
                  badge: 'Witness · No slot needed',
                  detail: 'The sender funds the receiving output. Best when you have no free slots.',
                },
                {
                  key: 'blinded' as const,
                  title: 'Private',
                  badge: 'Blinded · Higher privacy',
                  detail: 'Hides your receiving UTXO from the sender. Requires 1 free receive slot.',
                },
              ]).map((opt) => {
                const selected = options.kind === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    accessibilityRole="radio"
                    accessibilityLabel={opt.title}
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => selectKind(opt.key)}
                    activeOpacity={0.75}
                    style={{
                      padding: t.spacing[3],
                      borderRadius: t.borderRadius.lg,
                      backgroundColor: selected ? t.colors.primary[500] + '14' : t.colors.background.primary,
                      borderWidth: 1,
                      borderColor: selected ? t.colors.primary[500] : t.colors.border.light,
                      gap: 4,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2], flex: 1 }}>
                        <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700' }}>
                          {opt.title}
                        </Text>
                        <Text style={{ color: selected ? t.colors.primary[500] : t.colors.text.tertiary, fontSize: 11, fontWeight: '600' }}>
                          {opt.badge}
                        </Text>
                      </View>
                      <Ionicons
                        name={selected ? 'radio-button-on' : 'radio-button-off'}
                        size={18}
                        color={selected ? t.colors.primary[500] : t.colors.text.tertiary}
                      />
                    </View>
                    <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>
                      {opt.detail}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              {options.kind === 'blinded' && counts?.free === 0 && (
                <View style={{ gap: t.spacing[2] }}>
                  <Callout
                    tone="warning"
                    title="Free slot required for Private invoice"
                    message={support.createUtxos
                      ? 'No free receive slot. Create some below, or switch to Standard.'
                      : 'No free receive slot. Switch to Standard, or create slots on your node.'}
                  />
                  {support.createUtxos && onCreateUtxos && (
                    <Button
                      title="Create receive slots"
                      variant="primary"
                      size="sm"
                      fullWidth
                      onPress={() => {
                        setModalVisible(false);
                        onCreateUtxos();
                      }}
                      icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.inverse} />}
                    />
                  )}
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
                    setModalVisible(false);
                    onCreateUtxos();
                  }}
                  icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.primary} />}
                />
              )}
            </View>
          )}

          <Button title="Done" variant="primary" fullWidth onPress={() => setModalVisible(false)} />
        </ScrollView>
      </Sheet>
    </>
  );
}
