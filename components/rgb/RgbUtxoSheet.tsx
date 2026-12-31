import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Alert } from '../../utils/appAlert';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { Sheet } from '../Sheet';
import { Callout } from '../Callout';
import { Button } from '../Button';
import { CopyButton } from '../CopyButton';
import { SegmentedTabs } from '../SegmentedTabs';
import { feedback } from '../../utils/feedback';
import { formatAssetAmount } from '../../utils/assetAmount';
import { listRgbUtxos, summarizeUtxos, type RgbUtxo } from '../../utils/rgb-receive';
import {
  RGB_UTXO_COUNTS, RGB_UTXO_SIZES, createUtxosEstimate, rgbWalletErrorMessage, rgbWalletSupport,
  type RgbTransfer,
} from '../../utils/rgb-wallet';
import { DEFAULT_RGB_FEE_RATES, cancelRgbTransfer, createRgbUtxos, listRgbTransfers, rgbFeeRates, type RgbFeeRates } from '../../services/rgbWallet';
import { rgbAccountAdapter } from '../../services/protocols';

export interface RgbAssetLabel {
  asset_id: string;
  ticker: string;
  precision?: number;
}

type Speed = 'slow' | 'normal' | 'fast';
type UtxoFilter = 'all' | 'asset' | 'free' | 'fee';
type UtxoCategory = 'asset' | 'free' | 'fee';

const SPEED_LABEL: Record<Speed, string> = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;

/**
 * Human-readable RGB UTXO & Receive Slot manager:
 * proportional vault breakdown, semantic categories, expandable technical details,
 * and a dedicated modal for preparing new receive slots.
 */
export function RgbUtxoSheet({ visible, onClose, assets = [], adapter: given, reason, onCreated }: {
  visible: boolean;
  onClose: () => void;
  /** Labels allocations with a ticker in the asset's precision. */
  assets?: RgbAssetLabel[];
  adapter?: unknown;
  /** Why the sheet was opened, shown on top. */
  reason?: string;
  onCreated?: () => void;
}) {
  const t = useAppTheme();
  const adapter: any = given ?? rgbAccountAdapter();
  const support = rgbWalletSupport(adapter);
  const [state, setState] = useState<{ loading: boolean; error?: string; list?: RgbUtxo[] }>({ loading: false });
  const [filter, setFilter] = useState<UtxoFilter>('all');
  const [expandedOutpoint, setExpandedOutpoint] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSlotSize, setShowSlotSize] = useState(false);
  const [num, setNum] = useState<number>(3);
  const [size, setSize] = useState<number>(3000);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [fees, setFees] = useState<RgbFeeRates>(DEFAULT_RGB_FEE_RATES);
  const [creating, setCreating] = useState(false);
  const [unpaidInvoices, setUnpaidInvoices] = useState<RgbTransfer[]>([]);
  const [cancellingUnpaid, setCancellingUnpaid] = useState(false);
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const load = useCallback(async () => {
    if (!support.listUtxos) return;
    setState(s => ({ ...s, loading: true, error: undefined }));
    try {
      const [list, transfers] = await Promise.all([
        listRgbUtxos(adapter),
        support.listTransfers && support.cancelTransfer
          ? listRgbTransfers(adapter, null).catch(() => [] as RgbTransfer[])
          : Promise.resolve([] as RgbTransfer[]),
      ]);
      setState({ loading: false, list });
      setUnpaidInvoices(
        transfers.filter(tr => tr.status === 'waiting-counterparty' && tr.direction === 'incoming' && tr.batchTransferIdx != null),
      );
    } catch {
      setState({ loading: false, error: 'Couldn’t load your slots. Pull to try again.' });
    }
  }, [adapter, support.listUtxos, support.listTransfers, support.cancelTransfer]);

  const cancelUnpaidInvoices = () => {
    if (!unpaidInvoices.length || cancellingUnpaid) return;
    feedback.select();
    const count = unpaidInvoices.length;
    Alert.alert(
      `Cancel ${count} unpaid invoice${count === 1 ? '' : 's'}?`,
      'This cancels unpaid RGB receive requests and frees their reserved slots so you can reuse them right away.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Free slots',
          style: 'destructive',
          onPress: async () => {
            setCancellingUnpaid(true);
            try {
              const seen = new Set<number>();
              for (const tr of unpaidInvoices) {
                if (tr.batchTransferIdx == null || seen.has(tr.batchTransferIdx)) continue;
                seen.add(tr.batchTransferIdx);
                await cancelRgbTransfer(adapter, tr.batchTransferIdx);
              }
              feedback.success();
              onCreated?.();
              await load();
            } catch (e) {
              Alert.alert('Could not free slots', rgbWalletErrorMessage(e, 'cancel'));
            } finally {
              setCancellingUnpaid(false);
            }
          },
        },
      ],
    );
  };

  useEffect(() => {
    if (!visible) { setResult(null); setExpandedOutpoint(null); setShowCreateModal(false); return; }
    void load();
    if (support.createUtxos) void rgbFeeRates(adapter).then(setFees);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(() => (state.list ? summarizeUtxos(state.list) : null), [state.list]);
  const feeRate = fees[speed];
  const estimate = createUtxosEstimate({ num, size, feeRate, bitcoinSats: summary?.bitcoinSats });
  const label = (assetId?: string) => assets.find(a => a.asset_id === assetId);

  const coloredSats = useMemo(() => (summary?.colored ?? []).reduce((acc, u) => acc + u.sats, 0), [summary]);
  const freeSats = useMemo(() => (summary?.free ?? []).reduce((acc, u) => acc + u.sats, 0), [summary]);
  const feeBtcSats = summary?.bitcoinSats ?? 0;
  const totalVaultSats = Math.max(1, coloredSats + freeSats + feeBtcSats);

  const allocationText = (u: RgbUtxo) => {
    if (!u.assets.length) return u.pending ? 'Open invoice' : 'RGB asset';
    return u.assets.map(a => {
      const known = label(a.assetId);
      const amount = known ? `${formatAssetAmount(a.amount, known.precision ?? 0)} ${known.ticker}` : `${a.amount.toLocaleString('en-US')} units`;
      return a.settled ? amount : `${amount} · incoming`;
    }).join(' · ');
  };

  const taggedOutputs = useMemo(() => {
    if (!summary) return [];
    const items: Array<{ utxo: RgbUtxo; category: UtxoCategory; indexInCategory: number }> = [
      ...summary.colored.map((utxo, i) => ({ utxo, category: 'asset' as const, indexInCategory: i + 1 })),
      ...summary.free.map((utxo, i) => ({ utxo, category: 'free' as const, indexInCategory: i + 1 })),
      ...summary.bitcoin.map((utxo, i) => ({ utxo, category: 'fee' as const, indexInCategory: i + 1 })),
    ];
    return items.filter(item => filter === 'all' || item.category === filter);
  }, [summary, filter]);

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
              void load();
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

  const changeSats = Math.max(0, feeBtcSats - estimate.totalSats);
  const assetAccent = t.colors.accent[500];

  return (
      <Sheet visible={visible} onClose={onClose} tall title="RGB UTXOs & Slots" subtitle="Your RGB asset slots, free receive slots and spendable Bitcoin">
        <ScrollView contentContainerStyle={{ gap: t.spacing[3.5], paddingBottom: t.spacing[6] }} showsVerticalScrollIndicator={false}>
          {!!reason && <Callout tone="warning" message={reason} />}

          {!support.listUtxos && <Callout tone="info" message="Your RGB node doesn’t share its UTXOs over this connection. Manage them on the node." />}
          {state.loading && !state.list && <ActivityIndicator color={t.colors.primary[500]} />}
          {!!state.error && <Callout tone="warning" message={state.error} />}

          {summary && (
            <>
              {/* Health Banner */}
              {summary.free.length > 0 ? (
                <View style={{
                  flexDirection: 'row', alignItems: 'center', gap: t.spacing[2.5],
                  paddingHorizontal: t.spacing[3.5], paddingVertical: t.spacing[3],
                  borderRadius: t.borderRadius.lg,
                  backgroundColor: t.colors.success[500] + '14',
                  borderWidth: 1, borderColor: t.colors.success[500] + '33',
                }}>
                  <Ionicons name="checkmark-circle" size={20} color={t.colors.success[500]} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700' }}>
                      Ready to receive RGB assets
                    </Text>
                    <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>
                      {`${summary.free.length} free slot${summary.free.length === 1 ? '' : 's'} · ${sats(feeBtcSats)} spendable BTC`}
                    </Text>
                  </View>
                </View>
              ) : (
                <Callout
                  tone="warning"
                  title="No free receive slots"
                  message={support.createUtxos
                    ? 'Tap Prepare receive slots below to receive RGB assets with a blinded invoice.'
                    : 'You can still receive with a witness invoice, or create slots on your node.'}
                />
              )}

              {/* Vault Breakdown Card */}
              <View style={{
                padding: t.spacing[4], borderRadius: t.borderRadius.xl,
                backgroundColor: t.colors.surface.primary, borderWidth: 1, borderColor: t.colors.border.light,
                gap: t.spacing[3],
              }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    Vault breakdown
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Refresh slots"
                    onPress={() => void load()}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5] }}
                  >
                    {state.loading
                      ? <ActivityIndicator size="small" color={t.colors.text.tertiary} />
                      : <Ionicons name="refresh" size={14} color={t.colors.text.tertiary} />}
                    <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                      {sats(coloredSats + freeSats + feeBtcSats)}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={{
                  height: 8, borderRadius: t.borderRadius.full, overflow: 'hidden',
                  flexDirection: 'row', backgroundColor: t.colors.background.primary, gap: 3,
                }}>
                  {coloredSats > 0 && <View style={{ flex: coloredSats / totalVaultSats, minWidth: 18, borderRadius: 4, backgroundColor: assetAccent }} />}
                  {freeSats > 0 && <View style={{ flex: freeSats / totalVaultSats, minWidth: 18, borderRadius: 4, backgroundColor: t.colors.primary[500] }} />}
                  {feeBtcSats > 0 && <View style={{ flex: feeBtcSats / totalVaultSats, minWidth: 18, borderRadius: 4, backgroundColor: t.colors.warning[500] }} />}
                </View>

                <View style={{ flexDirection: 'row', gap: t.spacing[2] }}>
                  <View style={{ flex: 1, padding: t.spacing[2.5], borderRadius: t.borderRadius.md, backgroundColor: t.colors.background.primary, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: assetAccent }} />
                      <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>Assets</Text>
                    </View>
                    <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                      {`${summary.colored.length} slot${summary.colored.length === 1 ? '' : 's'}`}
                    </Text>
                    <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>Protected</Text>
                  </View>

                  <View style={{ flex: 1, padding: t.spacing[2.5], borderRadius: t.borderRadius.md, backgroundColor: t.colors.background.primary, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.colors.primary[500] }} />
                      <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>Free</Text>
                    </View>
                    <Text style={{
                      color: summary.free.length ? t.colors.primary[500] : t.colors.warning[500],
                      fontSize: t.typography.fontSize.sm, fontWeight: '700', fontVariant: ['tabular-nums'],
                    }}>
                      {`${summary.free.length} ready`}
                    </Text>
                    <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>Receive slots</Text>
                  </View>

                  <View style={{ flex: 1, padding: t.spacing[2.5], borderRadius: t.borderRadius.md, backgroundColor: t.colors.background.primary, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.colors.warning[500] }} />
                      <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>Bitcoin</Text>
                    </View>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
                      style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                      {sats(feeBtcSats)}
                    </Text>
                    <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>Spendable BTC</Text>
                  </View>
                </View>
              </View>

              {/* Free unused slots held by unpaid invoices */}
              {unpaidInvoices.length > 0 && (
                <View style={{
                  padding: t.spacing[3], borderRadius: t.borderRadius.lg,
                  backgroundColor: t.colors.warning[500] + '14',
                  borderWidth: 1, borderColor: t.colors.warning[500] + '33',
                  gap: t.spacing[2],
                }}>
                  <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '700' }}>
                    {`${unpaidInvoices.length} unpaid RGB invoice${unpaidInvoices.length === 1 ? '' : 's'} reserving slots`}
                  </Text>
                  <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, lineHeight: 17 }}>
                    If a request was never paid, cancel it to free its slot and reuse it.
                  </Text>
                  <Button
                    title={cancellingUnpaid ? 'Freeing slots…' : `Cancel unpaid invoice${unpaidInvoices.length === 1 ? '' : 's'} & free slot${unpaidInvoices.length === 1 ? '' : 's'}`}
                    variant="secondary"
                    size="sm"
                    loading={cancellingUnpaid}
                    disabled={cancellingUnpaid}
                    onPress={cancelUnpaidInvoices}
                  />
                </View>
              )}

              {/* Filter Pills */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.spacing[2] }}>
                {([
                  { id: 'all' as const, label: `All (${summary.colored.length + summary.free.length + summary.bitcoin.length})` },
                  { id: 'asset' as const, label: `Assets (${summary.colored.length})` },
                  { id: 'free' as const, label: `Free (${summary.free.length})` },
                  { id: 'fee' as const, label: `Bitcoin (${summary.bitcoin.length})` },
                ]).map((pill) => {
                  const active = filter === pill.id;
                  return (
                    <TouchableOpacity
                      key={pill.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => { feedback.select(); setFilter(pill.id); }}
                      style={{
                        paddingHorizontal: t.spacing[3.5], paddingVertical: t.spacing[1.5],
                        borderRadius: t.borderRadius.full,
                        backgroundColor: active ? t.colors.primary[500] : t.colors.surface.primary,
                        borderWidth: 1,
                        borderColor: active ? t.colors.primary[500] : t.colors.border.light,
                      }}
                    >
                      <Text style={{
                        fontSize: t.typography.fontSize.xs, fontWeight: '700',
                        color: active ? t.colors.text.inverse : t.colors.text.secondary,
                      }}>
                        {pill.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Expandable UTXO Cards */}
              <View style={{ gap: t.spacing[2.5] }}>
                {taggedOutputs.length === 0 ? (
                  <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.sm, textAlign: 'center', paddingVertical: t.spacing[3] }}>
                    No outputs in this category.
                  </Text>
                ) : taggedOutputs.map(({ utxo, category, indexInCategory }) => {
                  const isOpen = expandedOutpoint === utxo.outpoint;
                  const isPendingEmpty = category === 'asset' && !utxo.assets.length && utxo.pending;
                  const tint = isPendingEmpty
                    ? t.colors.warning[500]
                    : category === 'asset'
                      ? assetAccent
                      : category === 'free'
                        ? t.colors.primary[500]
                        : t.colors.warning[500];
                  const iconName: keyof typeof Ionicons.glyphMap = isPendingEmpty
                    ? 'time-outline'
                    : category === 'asset'
                      ? 'layers-outline'
                      : category === 'free'
                        ? 'radio-button-off-outline'
                        : 'flash-outline';
                  const title = category === 'asset'
                    ? allocationText(utxo)
                    : category === 'free'
                      ? `Free receive slot #${indexInCategory}`
                      : indexInCategory === 1 ? 'Spendable Bitcoin' : `Spendable Bitcoin #${indexInCategory}`;
                  const subtitle = isPendingEmpty
                    ? 'Unpaid invoice · cancel to reuse slot'
                    : category === 'asset'
                      ? 'RGB asset container'
                      : category === 'free'
                        ? (utxo.pending ? 'Reserved for open invoice' : 'Ready for blinded invoice')
                        : 'Regular on-chain BTC · sends, fees & new slots';
                  const statusBadge = isPendingEmpty
                    ? 'Reserved'
                    : category === 'asset'
                      ? (utxo.assets.some(a => !a.settled) ? 'Incoming' : 'Confirmed')
                      : category === 'free'
                        ? (utxo.pending ? 'Reserved' : 'Ready')
                        : 'Spendable';
                  const satsSub = category === 'asset' ? 'Protected' : category === 'free' ? 'Colorable' : 'Spendable';
                  const isWarnBadge = statusBadge === 'Incoming' || statusBadge === 'Reserved';
                  const badgeColor = isWarnBadge
                    ? t.colors.warning[500]
                    : category === 'fee'
                      ? t.colors.warning[500]
                      : t.colors.success[500];

                  return (
                    <View
                      key={utxo.outpoint}
                      style={{
                        borderRadius: t.borderRadius.lg,
                        backgroundColor: t.colors.surface.primary,
                        borderWidth: 1,
                        borderColor: isOpen ? t.colors.border.medium : t.colors.border.light,
                        overflow: 'hidden',
                      }}
                    >
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isOpen }}
                        activeOpacity={0.75}
                        onPress={() => {
                          feedback.select();
                          setExpandedOutpoint(cur => (cur === utxo.outpoint ? null : utxo.outpoint));
                        }}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[3], padding: t.spacing[3.5] }}
                      >
                        <View style={{
                          width: 38, height: 38, borderRadius: t.borderRadius.md,
                          backgroundColor: tint + '1F', alignItems: 'center', justifyContent: 'center',
                        }}>
                          <Ionicons name={iconName} size={18} color={tint} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5] }}>
                            <Text numberOfLines={1} style={{ flexShrink: 1, color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700' }}>
                              {title}
                            </Text>
                            <View style={{
                              paddingHorizontal: 7, paddingVertical: 2, borderRadius: t.borderRadius.full,
                              backgroundColor: badgeColor + '1F',
                            }}>
                              <Text style={{ fontSize: t.typography.fontSize.xs, fontWeight: '700', color: badgeColor }}>
                                {statusBadge}
                              </Text>
                            </View>
                          </View>
                          <Text numberOfLines={1} style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs }}>
                            {subtitle}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 2 }}>
                          <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                            {sats(utxo.sats)}
                          </Text>
                          <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>{satsSub}</Text>
                        </View>
                      </TouchableOpacity>

                      {isOpen && (
                        <View style={{
                          paddingHorizontal: t.spacing[3.5], paddingVertical: t.spacing[3],
                          borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.border.light,
                          backgroundColor: t.colors.background.primary, gap: t.spacing[2],
                        }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing[2] }}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                                Outpoint
                              </Text>
                              <Text selectable numberOfLines={1} ellipsizeMode="middle"
                                style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontFamily: t.typography.fontFamily.mono, marginTop: 2 }}>
                                {utxo.outpoint}
                              </Text>
                            </View>
                            <CopyButton value={utxo.outpoint} size={15} />
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            </>
          )}

          {/* Create Slots Trigger Button (opens dedicated modal instead of cluttering the UTXO list) */}
          {support.createUtxos && (
            <Button
              title="Prepare receive slots"
              variant="primary"
              fullWidth
              onPress={() => {
                feedback.select();
                setResult(null);
                setShowCreateModal(true);
              }}
              icon={<Ionicons name="add-circle-outline" size={18} color={t.colors.text.inverse} />}
            />
          )}
        </ScrollView>

      {/* Nested on purpose: iOS never presents a second modal that is a sibling of an open one. */}
      {support.createUtxos && (
        <Sheet
          visible={visible && showCreateModal}
          onClose={() => setShowCreateModal(false)}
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
                  {sats(feeBtcSats)}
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

            {caption('Network fee')}
            <SegmentedTabs<Speed> scrollable={false} fill value={speed} onChange={setSpeed}
              options={(['slow', 'normal', 'fast'] as Speed[]).map(s => ({
                key: s,
                label: `${SPEED_LABEL[s]} · ${sats(createUtxosEstimate({ num, size, feeRate: fees[s], bitcoinSats: summary?.bitcoinSats }).feeSats)}`,
              }))} />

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

            {summary && !estimate.enough && (
              <Callout
                tone="warning"
                message={`This needs about ${sats(estimate.totalSats)} of plain bitcoin; you have ${sats(summary.bitcoinSats)}. Pick fewer or smaller slots, or add bitcoin first.`}
              />
            )}
            {result && <Callout tone={result.tone} message={result.message} />}

            <Button
              title={`Create ${num} slot${num === 1 ? '' : 's'}`}
              onPress={create}
              loading={creating}
              disabled={creating || (!!summary && !estimate.enough)}
              fullWidth
              icon={<Ionicons name="add-circle-outline" size={16} color={t.colors.text.inverse} />}
            />
          </ScrollView>
        </Sheet>
      )}
      </Sheet>
  );
}
