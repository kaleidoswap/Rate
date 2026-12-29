import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Switch, ScrollView, Keyboard, StyleSheet, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeProvider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from './Button';
import { AmountPad, groupComposedAmount } from './AmountPad';
import { OptionSheet } from './OptionSheet';
import { receiveAmountSats } from '../utils/receive-request';
import { rgbReceiveExpiry, rgbShortExpiryPreset } from '../utils/rgb-receive';
import { feedback } from '../utils/feedback';

/** The symbol for a fiat code, shown next to amounts and in the currency picker. */
function fiatSymbolFor(code: string): string {
  const symbols: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CHF: 'CHF ', CAD: 'CA$', AUD: 'A$' };
  return symbols[code.toUpperCase()] ?? `${code.toUpperCase()} `;
}

export interface ReceiveRequestOptions { expirySeconds: number; showCountdown: boolean; /** What it's for: the invoice description. */ note?: string }

/** Asset (non-bitcoin) amounts: a Spark token or an RGB asset, in display units. */
export interface AmountAssetContext {
  /** Ticker shown as the unit, e.g. USDB. */
  unit: string;
  /** Maximum sendable amount in display units, for the Max chip and validation. */
  maxUnits?: number;
  /** e.g. "123.45 USDB available", shown under the amount. */
  availableLabel?: string;
  /** Decimal places the asset uses (its precision). Default 8. */
  decimals?: number;
}
interface Props {
  visible: boolean;
  onClose: () => void;
  initialSats?: number;
  /** Asset mode: the amount already chosen, as a display-unit string. */
  initialAssetValue?: string;
  /** Present when the amount is in a Spark token or RGB asset instead of bitcoin. */
  asset?: AmountAssetContext;
  /** For bitcoin sends: the total spendable on the matching network, shown as a Max chip. */
  maxSats?: number;
  /** Optional account & network badge for the spendable balance (e.g. "Spark · Mainnet"). */
  sourceLabel?: string;
  rates: Record<string, number>;
  bitcoinUnit?: 'BTC' | 'sats';
  requestOptions?: ReceiveRequestOptions;
  /** Some receive routes cannot make a request until an amount is set. */
  amountRequired?: boolean;
  /** Receive uses the 30-minute minimum while the native RGB wallet uses proxy v1. */
  rgbProxyV1?: boolean;
  onConfirm: (sats: number, options?: ReceiveRequestOptions) => void;
  /** Asset mode: returns the chosen amount in display units. */
  onConfirmAssetUnits?: (units: number) => void;
}

/**
 * Edits stay local until Save; opening or dismissing never replaces the QR.
 * With requestOptions it edits a Receive request (amount optional); without,
 * it asks for the amount to send (required). The same one amount editor
 * serves bitcoin (sats/BTC/fiat toggle) and Spark/RGB assets (Max, no fiat).
 */
export function AmountEditorModal({
  visible,
  onClose,
  initialSats,
  initialAssetValue,
  asset,
  maxSats,
  sourceLabel,
  rates,
  bitcoinUnit = 'sats',
  requestOptions,
  amountRequired = false,
  rgbProxyV1 = false,
  onConfirm,
  onConfirmAssetUnits,
}: Props) {
  const t = useAppTheme();
  const insets = useSafeAreaInsets();
  const [value, setValue] = useState('');
  const [fiat, setFiat] = useState(false);
  const [fiatCode, setFiatCode] = useState('USD');
  const [expirySeconds, setExpirySeconds] = useState(3600);
  const [showCountdown, setShowCountdown] = useState(false);
  // Expiry and countdown are rarely changed: they open on request.
  const [showExpiry, setShowExpiry] = useState(false);
  const [showFiatPicker, setShowFiatPicker] = useState(false);
  const [note, setNote] = useState('');

  // Normalize rate keys to uppercase so `rates: { usd: 60000 }` displays as "USD".
  const normalizedRates: Record<string, number> = {};
  for (const [k, v] of Object.entries(rates)) {
    if (v && v > 0) normalizedRates[k.toUpperCase()] = v;
  }
  const availableFiats = Object.keys(normalizedRates);
  const rate = normalizedRates[fiatCode] ?? normalizedRates.USD;
  const fiatSymbol = fiatSymbolFor(fiatCode);
  const sending = !requestOptions;
  const effectiveExpiry = rgbReceiveExpiry(expirySeconds, rgbProxyV1);
  const shortExpiry = rgbShortExpiryPreset(rgbProxyV1);
  const tokenValue = (s: number) => (bitcoinUnit === 'sats' ? String(s) : (s / 1e8).toFixed(8));

  useEffect(() => {
    if (!visible) return;
    setValue(asset ? (initialAssetValue ?? '') : initialSats ? tokenValue(initialSats) : '');
    setFiat(false);
    setExpirySeconds(requestOptions?.expirySeconds ?? 3600);
    setShowCountdown(requestOptions?.showCountdown ?? false);
    setShowExpiry(false);
    setNote(requestOptions?.note ?? '');
  }, [visible]);

  const numeric = Number(value.replace(',', '.'));
  const units = numeric;
  const sats = fiat ? Math.round((numeric / rate) * 1e8) : receiveAmountSats(value.replace(',', '.'), bitcoinUnit);
  const empty = !value.trim();
  const overMax = asset?.maxUnits !== undefined && units > asset.maxUnits + 1e-9;
  const valid = asset
    ? !empty && Number.isFinite(units) && units > 0 && !overMax
    : (empty && !sending && !amountRequired) ||
      (!empty && Number.isFinite(numeric) && numeric > 0 && Number.isSafeInteger(sats) && sats > 0);

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };
  const save = () => {
    if (!valid) return;
    feedback.select();
    if (asset && onConfirmAssetUnits) onConfirmAssetUnits(units);
    else onConfirm(empty ? 0 : sats, requestOptions ? { expirySeconds: effectiveExpiry, showCountdown, note: note.trim() } : undefined);
    close();
  };

  const maxLabel = asset?.maxUnits !== undefined ? String(asset.maxUnits).replace(/\.?0+$/, '') : '';
  const maxDecimals = asset ? Math.max(0, Math.min(8, asset.decimals ?? 8)) : fiat ? 2 : bitcoinUnit === 'BTC' ? 8 : 0;
  const muted = { color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm };
  const label = { color: t.colors.text.primary, fontSize: t.typography.fontSize.base, fontWeight: '600' as const };

  const activeUnitLabel = asset ? asset.unit : fiat ? fiatCode : bitcoinUnit;
  const formattedMax =
    maxSats !== undefined
      ? bitcoinUnit === 'sats'
        ? `${maxSats.toLocaleString('en-US')} sats`
        : `${(maxSats / 1e8).toFixed(8)} BTC`
      : '';

  const hint = asset
    ? empty
      ? `Enter how much ${asset.unit} to send.`
      : !Number.isFinite(units) || units <= 0
        ? 'Enter a valid amount.'
        : overMax
          ? `Not enough ${asset.unit}${asset.availableLabel ? ` · ${asset.availableLabel}` : ''}.`
          : asset.availableLabel ?? ''
    : empty
      ? sending
        ? maxSats !== undefined && maxSats > 0
          ? `Available: ${formattedMax}.`
          : 'This request has no amount: you choose how much to send.'
        : amountRequired
          ? 'Enter the amount to receive.'
          : 'The sender chooses the amount.'
      : !valid
        ? 'Enter a valid amount of at least 1 sat.'
        : fiat
          ? `${tokenValue(sats)} ${bitcoinUnit}`
          : rate
            ? `≈ ${fiatSymbol}${((sats / 1e8) * rate).toFixed(2)} ${fiatCode}`
            : `${sats.toLocaleString('en-US')} sats`;

  if (!visible) return null;
  return (
    // A full-screen modal, like Send and Receive themselves: the amount is a step, not a peek.
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: t.colors.background.primary, paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, t.spacing[4]) }}>
      {/* Its own header: the editor opens from several screens and must not depend on their navigator. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], paddingHorizontal: t.spacing[4], paddingVertical: t.spacing[3],
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.colors.border.light }}>
        <TouchableOpacity onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surface.secondary,
            borderWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border.light }}>
          <Ionicons name="close" size={20} color={t.colors.text.primary} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xl, fontWeight: '700' }}>
          {requestOptions ? 'Amount and note' : 'Enter amount'}
        </Text>
      </View>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: t.spacing[3.5], padding: t.spacing[5] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}>
          <Text style={label}>{asset ? `Amount in ${asset.unit}` : sending ? 'Amount to send' : amountRequired ? 'Amount' : 'Amount · optional'}</Text>
          {sending && !asset && !!sourceLabel && (
            <View
              style={{
                paddingHorizontal: t.spacing[2.5],
                paddingVertical: 4,
                borderRadius: t.borderRadius.full,
                backgroundColor: t.colors.surface.elevated,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: t.colors.border.light,
              }}
            >
              <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>
                {sourceLabel}
              </Text>
            </View>
          )}
        </View>

        <View style={{ alignItems: 'center', gap: t.spacing[2], paddingVertical: t.spacing[2] }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: t.spacing[1.5], flexWrap: 'wrap' }}>
            {fiat && !asset && !!value && (
              <Text style={{ fontSize: t.typography.fontSize['2xl'], fontWeight: '700', color: t.colors.text.secondary }}>
                {fiatSymbol.trim()}
              </Text>
            )}
            <Text
              accessibilityLabel="Requested amount"
              accessibilityLiveRegion="polite"
              style={{
                fontSize: t.typography.fontSize['4xl'],
                fontWeight: '700',
                color: value ? t.colors.text.primary : t.colors.text.muted,
                fontVariant: ['tabular-nums'],
              }}
            >
              {value ? groupComposedAmount(value) : sending || amountRequired ? '0' : 'Any amount'}
            </Text>
            {(!empty || sending || amountRequired) && (
              <Text
                style={{
                  fontSize: t.typography.fontSize.lg,
                  fontWeight: '600',
                  color: t.colors.text.secondary,
                }}
              >
                {activeUnitLabel}
              </Text>
            )}
          </View>

          {!asset && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Change amount entry unit"
              disabled={!rate}
              onPress={() => {
                feedback.select();
                if (!fiat) {
                  if (valid && !empty) setValue(((sats / 1e8) * rate).toFixed(2));
                  setFiat(true);
                  return;
                }
                setShowFiatPicker(true);
              }}
              style={{
                minHeight: 36,
                paddingHorizontal: t.spacing[3.5],
                justifyContent: 'center',
                borderRadius: t.borderRadius.full,
                backgroundColor: t.colors.surface.elevated,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: t.colors.border.medium,
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.spacing[1.5],
                opacity: rate ? 1 : 0.5,
              }}
            >
              <Ionicons name="swap-vertical" size={14} color={t.colors.primary[500]} />
              <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>
                {fiat ? `${fiatCode} · Switch unit` : `Switch to ${fiatCode}`}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}>
          <Text style={[muted, { flex: 1 }]}>{hint}</Text>
          {asset && asset.maxUnits !== undefined && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Send all ${asset.unit}`}
              onPress={() => {
                feedback.select();
                setValue(maxLabel);
              }}
              style={{
                minHeight: 36,
                paddingHorizontal: t.spacing[3.5],
                justifyContent: 'center',
                borderRadius: t.borderRadius.full,
                backgroundColor: t.colors.primary[500] + '1F',
                borderWidth: 1,
                borderColor: t.colors.primary[500] + '55',
              }}
            >
              <Text style={{ color: t.colors.primary[500], fontWeight: '700', fontSize: t.typography.fontSize.xs }}>Max</Text>
            </TouchableOpacity>
          )}
          {sending && !asset && maxSats !== undefined && maxSats > 0 && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Send the maximum"
              onPress={() => {
                feedback.select();
                if (fiat) setValue(((maxSats / 1e8) * rate).toFixed(2));
                else setValue(bitcoinUnit === 'sats' ? String(maxSats) : (maxSats / 1e8).toFixed(8));
              }}
              style={{
                minHeight: 36,
                paddingHorizontal: t.spacing[3.5],
                justifyContent: 'center',
                borderRadius: t.borderRadius.full,
                backgroundColor: t.colors.primary[500] + '1F',
                borderWidth: 1,
                borderColor: t.colors.primary[500] + '55',
              }}
            >
              <Text style={{ color: t.colors.primary[500], fontWeight: '700', fontSize: t.typography.fontSize.xs }}>Max</Text>
            </TouchableOpacity>
          )}
        </View>

        <AmountPad value={value} onChange={setValue} maxDecimals={maxDecimals} />

        {!sending && !asset && (
          <View style={{ flexDirection: 'row', gap: t.spacing[2], flexWrap: 'wrap' }}>
            {!!rate &&
              [1, 5, 20].map(usd => (
                <TouchableOpacity
                  key={usd}
                  accessibilityRole="button"
                  accessibilityLabel={`Request ${usd} ${fiatCode}`}
                  onPress={() => {
                    feedback.select();
                    setFiat(true);
                    setValue(String(usd));
                  }}
                  style={{
                    minHeight: 38,
                    paddingHorizontal: t.spacing[4],
                    justifyContent: 'center',
                    borderRadius: t.borderRadius.full,
                    backgroundColor: t.colors.surface.elevated,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: t.colors.border.light,
                  }}
                >
                  <Text style={{ color: t.colors.text.primary, fontWeight: '600' }}>{fiatSymbol.trim()}{usd}</Text>
                </TouchableOpacity>
              ))}
            {!amountRequired && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Any amount: the sender decides"
                onPress={() => {
                  feedback.select();
                  setValue('');
                }}
                style={{
                  minHeight: 38,
                  paddingHorizontal: t.spacing[4],
                  justifyContent: 'center',
                  borderRadius: t.borderRadius.full,
                  backgroundColor: empty ? t.colors.primary[500] : t.colors.surface.elevated,
                }}
              >
                <Text style={{ color: empty ? t.colors.text.inverse : t.colors.text.primary, fontWeight: '600' }}>Any amount</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {requestOptions && (
          <>
            <Text style={label}>What is it for? · optional</Text>
            <TextInput
              accessibilityLabel="Request note"
              value={note}
              onChangeText={setNote}
              maxLength={120}
              placeholder="e.g. Pizza on Friday"
              placeholderTextColor={t.colors.text.muted}
              returnKeyType="done"
              style={{
                minHeight: 48,
                paddingHorizontal: t.spacing[3],
                borderRadius: t.borderRadius.md,
                borderWidth: 1,
                borderColor: t.colors.border.light,
                color: t.colors.text.primary,
                fontSize: t.typography.fontSize.base,
              }}
            />
            <Text style={muted}>Shown to the payer in the Lightning invoice.</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Invoice expiry"
              accessibilityState={{ expanded: showExpiry }}
              onPress={() => { feedback.select(); setShowExpiry(open => !open); }}
              style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}
            >
              <Text style={label}>Invoice expiry</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5] }}>
                <Text style={muted}>{effectiveExpiry === shortExpiry.seconds ? shortExpiry.label : effectiveExpiry === 86400 ? '24 hours' : '1 hour'}</Text>
                <Ionicons name={showExpiry ? 'chevron-up' : 'chevron-down'} size={16} color={t.colors.text.secondary} />
              </View>
            </TouchableOpacity>
            {showExpiry && <>
            <View style={{ flexDirection: 'row', gap: t.spacing[2], flexWrap: 'wrap' }}>
              {([[shortExpiry.seconds, shortExpiry.label], [3600, '1 hour'], [86400, '24 hours']] as const).map(([seconds, title]) => (
                <TouchableOpacity
                  key={seconds}
                  accessibilityRole="radio"
                  accessibilityLabel={`Expire after ${title}`}
                  accessibilityState={{ checked: effectiveExpiry === seconds }}
                  onPress={() => setExpirySeconds(seconds)}
                  style={{
                    minHeight: 42,
                    paddingHorizontal: t.spacing[4],
                    justifyContent: 'center',
                    borderRadius: t.borderRadius.full,
                    backgroundColor: effectiveExpiry === seconds ? t.colors.primary[500] : t.colors.surface.elevated,
                  }}
                >
                  <Text style={{ color: effectiveExpiry === seconds ? t.colors.text.inverse : t.colors.text.primary, fontWeight: '600' }}>{title}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={muted}>Applies to new invoices. The wallet may limit the duration; addresses do not expire.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={label}>Show countdown</Text>
              <Switch accessibilityLabel="Show expiry countdown" value={showCountdown} onValueChange={setShowCountdown} />
            </View>
            </>}
          </>
        )}
      </ScrollView>

      {/* Outside the scroll: the way forward is always on screen. */}
      <View style={{ paddingHorizontal: t.spacing[5], paddingTop: t.spacing[3] }}>
        <Button
          title={requestOptions ? 'Save request' : 'Set amount'}
          onPress={save}
          disabled={!valid}
          fullWidth
        />
      </View>

      <OptionSheet
        visible={showFiatPicker}
        title="Currency"
        options={[
          { id: 'BTC', label: bitcoinUnit, description: bitcoinUnit === 'sats' ? 'Satoshis' : 'Bitcoin' },
          ...availableFiats.map(code => ({ id: code, label: code, description: fiatSymbolFor(code) })),
        ]}
        selectedId={fiat ? fiatCode : bitcoinUnit}
        onSelect={id => {
          if (id === 'BTC' || id === bitcoinUnit) {
            if (fiat && valid && !empty) setValue(tokenValue(sats));
            setFiat(false);
          } else {
            const nextRate = normalizedRates[id] ?? normalizedRates.USD;
            if (valid && !empty) setValue(((sats / 1e8) * nextRate).toFixed(2));
            setFiatCode(id);
            setFiat(true);
          }
        }}
        onClose={() => setShowFiatPicker(false)}
      />
      </View>
    </Modal>
  );
}
export default AmountEditorModal;
