import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Alert } from '../../utils/appAlert';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { Sheet } from '../Sheet';
import { Callout } from '../Callout';
import { Button } from '../Button';
import { SegmentedTabs } from '../SegmentedTabs';
import { feedback } from '../../utils/feedback';
import { feesDiffer, RGB_UTXO_COUNTS, RGB_UTXO_SIZES, createUtxosEstimate, rgbWalletErrorMessage } from '../../utils/rgb-wallet';
import { DEFAULT_RGB_FEE_RATES, createRgbUtxos, rgbFeeRates, type RgbFeeRates } from '../../services/rgbWallet';

type Speed = 'slow' | 'normal' | 'fast';

const SPEED_LABEL: Record<Speed, string> = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;

/** Splits plain bitcoin into free receive slots. */
export function RgbCreateSlotsSheet({ visible, onClose, adapter, bitcoinSats, onCreated }: {
  visible: boolean;
  onClose: () => void;
  adapter: any;
  /** Plain bitcoin in the wallet; undefined until it is known. */
  bitcoinSats?: number;
  onCreated?: () => void;
}) {
  const t = useAppTheme();
  const [showSlotSize, setShowSlotSize] = useState(false);
  const [num, setNum] = useState<number>(3);
  const [size, setSize] = useState<number>(3000);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [fees, setFees] = useState<RgbFeeRates>(DEFAULT_RGB_FEE_RATES);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!visible) return;
    setResult(null);
    void rgbFeeRates(adapter).then(setFees);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const feeRate = fees[speed];
  const estimate = createUtxosEstimate({ num, size, feeRate, bitcoinSats });
  const changeSats = Math.max(0, (bitcoinSats ?? 0) - estimate.totalSats);

  const create = () => {
    feedback.select();
    Alert.alert(
      `Create ${num} slot${num === 1 ? '' : 's'}?`,
      `${num} × ${sats(size)} plus about ${sats(estimate.feeSats)} in fees, from your plain bitcoin. The sats stay yours.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create', onPress: async () => {
            setCreating(true);
            setResult(null);
            try {
              await createRgbUtxos(adapter, { num, size, feeRate });
              feedback.success();
              setResult({ tone: 'success', message: 'Created. They can be used once the transaction confirms, usually within an hour.' });
              onCreated?.();
            } catch (e) {
              setResult({ tone: 'error', message: rgbWalletErrorMessage(e, 'utxos') });
            } finally {
              setCreating(false);
            }
          },
        },
      ],
    );
  };

  const caption = (text: string) => (
    <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>{text}</Text>
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Prepare receive slots"
      subtitle="Split plain bitcoin into colorable RGB slots"
    >
      <ScrollView contentContainerStyle={{ gap: t.spacing[3.5], paddingBottom: t.spacing[4] }} showsVerticalScrollIndicator={false}>
        {/* Visual Split Preview */}
        <View style={{
          padding: t.spacing[3.5], borderRadius: t.borderRadius.lg,
          backgroundColor: t.colors.background.primary,
          borderWidth: 1, borderColor: t.colors.border.light,
          gap: t.spacing[2.5],
        }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>From spendable BTC</Text>
            <Text style={{ color: t.colors.warning[500], fontSize: t.typography.fontSize.xs, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {sats(bitcoinSats ?? 0)}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing[1.5] }}>
            {Array.from({ length: Math.min(num, 5) }).map((_, i) => (
              <View key={i} style={{
                paddingHorizontal: t.spacing[2.5], paddingVertical: 5, borderRadius: t.borderRadius.sm,
                backgroundColor: t.colors.primary[500] + '1F',
              }}>
                <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.xs, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                  {`Slot ${i + 1} · ${size >= 1000 ? `${size / 1000}k` : size}`}
                </Text>
              </View>
            ))}
            {num > 5 && (
              <View style={{
                paddingHorizontal: t.spacing[2.5], paddingVertical: 5, borderRadius: t.borderRadius.sm,
                backgroundColor: t.colors.surface.secondary,
              }}>
                <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>
                  {`+${num - 5} more`}
                </Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: t.spacing[2], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.border.light }}>
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>Change returned to you</Text>
            <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {sats(changeSats)}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>
              {`Estimated network fee${fees.live ? '' : ' (estimate)'}`}
            </Text>
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {`~${sats(estimate.feeSats)}`}
            </Text>
          </View>
        </View>

        <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 18 }}>
          Your bitcoin stays inside your wallet. Only the network fee is spent.
        </Text>

        {caption('Number of slots')}
        <SegmentedTabs<string> scrollable={false} fill value={String(num)} onChange={(k) => setNum(Number(k))}
          options={RGB_UTXO_COUNTS.map(n => ({ key: String(n), label: `${n}` }))} />

        {feesDiffer([fees.slow, fees.normal, fees.fast]) && caption('Network fee')}
        {feesDiffer([fees.slow, fees.normal, fees.fast]) && <SegmentedTabs<Speed> scrollable={false} fill value={speed} onChange={setSpeed}
          options={(['slow', 'normal', 'fast'] as Speed[]).map(s => ({
            key: s,
            label: `${SPEED_LABEL[s]} · ${sats(createUtxosEstimate({ num, size, feeRate: fees[s], bitcoinSats: bitcoinSats }).feeSats)}`,
          }))} />}

        <Button
          title={showSlotSize ? 'Hide slot size' : `Slot size: ${sats(size)}`}
          variant="ghost"
          size="sm"
          onPress={() => setShowSlotSize(!showSlotSize)}
        />
        {showSlotSize && (
          <SegmentedTabs<string> scrollable={false} fill value={String(size)} onChange={(k) => setSize(Number(k))}
            options={RGB_UTXO_SIZES.map(n => ({ key: String(n), label: `${n.toLocaleString('en-US')} sats` }))} />
        )}

        {bitcoinSats != null && !estimate.enough && (
          <Callout
            tone="warning"
            message={`This needs about ${sats(estimate.totalSats)} of plain bitcoin; you have ${sats(bitcoinSats)}. Pick fewer or smaller slots, or add bitcoin first.`}
          />
        )}
        {result && <Callout tone={result.tone} message={result.message} />}

        <Button
          title={`Create ${num} slot${num === 1 ? '' : 's'}`}
          onPress={create}
          loading={creating}
          disabled={creating || (bitcoinSats != null && !estimate.enough)}
          fullWidth
          icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.inverse} />}
        />
      </ScrollView>
    </Sheet>
  );
}
