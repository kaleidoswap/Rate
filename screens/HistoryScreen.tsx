import { reconcilePendingActivity } from '../utils/activity-reconciliation';
import { ActiveFilterBar, FilterButton, FilterChipGroup, type ActiveFilter, type FilterOption } from '../components/FilterChips';
import { matchesActivityPeriod, matchesActivitySearch, type ActivityPeriod } from '../utils/activity-search';
import { walletContactEvents, type ContactEvent } from '../services/contactHistory';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    SectionList,
    TouchableOpacity,
    Platform,
    RefreshControl,
    StatusBar,
    ActivityIndicator,
} from 'react-native';
import { Alert } from '../utils/appAlert';
import { paymentRecordRemovable } from '../utils/payment-presentation';
import { PressableScale } from '../components/PressableScale';
import { feedback } from '../utils/feedback';
import { useAppSelector } from '../store/hooks';
import { usePolicy } from '../hooks/usePolicy';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useActivityFeed } from '../hooks/useActivityFeed';
import { RootState } from '../store';
import { MainHeader } from '../components/MainHeader';
import { Sheet } from '../components/Sheet';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { RefreshSpinner } from '../components/RefreshSpinner';
import { useAppTheme } from '../theme/ThemeProvider';
import {
    ACTIVITY_NETWORK_LABEL,
    LAYER_LABEL,
    activityNetworks,
    isRgbPaymentInProgress,
    layerNetworkIcon,
    matchesActivityFilter,
    type ActivityNetwork,
    type ActivityTab,
} from '../utils/activity-layers';
import { NetworkIcon } from '../components/NetworkIcon';
import {
    type ActivityItem,
    type ActivityLayer,
    type AssetMeta,
} from '../services/ActivityService';
import { dismissPendingPayment, loadPendingPaymentActivity, loadSwapAttemptActivity, PAYMENT_ATTEMPT_KIND, paymentAttemptIdOf } from '../services/kaleidoPay/activity';
import { confirmRemovePayment } from '../components/payments/confirmRemovePayment';
import { ACTIVITY_STATUS_VISUAL } from '../utils/paymentStatus';
import { hasMarketValue } from '../utils/test-money';
import { activityAmountIsIncoming, activityAmountPrefix, activityIcon, activityShortTime, activityTypeLabel, activityToneColor, activitySwapNote } from '../utils/activity-presentation';
import { rgbTransferProgressLabel } from '../utils/rgb-wallet';
import { SearchField } from '../components/SearchField';
import { useFiatRates } from '../hooks/useFiatRates';
import { formatSatoshisToUSD } from '../utils/bitcoinUnits';
import { ActivityDetailSheet } from '../components/ActivityDetailSheet';
import { AgentWalletStore, type AgentLedgerEntry } from '../services/agentWallet/store';
import { agentActivityItems } from '../services/agentWallet/activity';

const QUICK_FILTERS: { key: ActivityTab; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'receive', label: 'Received' },
    { key: 'send', label: 'Sent' },
    { key: 'swap', label: 'Swaps' },
];

const FILTERS: { key: ActivityTab; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'In progress' },
    { key: 'receive', label: 'Received' },
    { key: 'send', label: 'Sent' },
    { key: 'swap', label: 'Swaps' },
    { key: 'agent', label: 'Agent' },
];

const PERIODS: FilterOption<ActivityPeriod>[] = [
    { key: 'all', label: 'Any time' },
    { key: '7d', label: '7 days' },
    { key: '30d', label: '30 days' },
    { key: '90d', label: '90 days' },
];

// Per-type visual identity and names live in utils/activity-presentation,
// shared with the recent-activity widget and the detail sheet so one payment
// looks the same wherever it appears.
const typeLabel = activityTypeLabel;

// Map an activity layer to a per-network chip colour pair (background + text)
// sourced from the shared kaleido-ui tokens, so the chips stay contrast-safe
// and match the web. Layers without a network token fall back to the neutral
// surface chip.
function layerChipColors(layer: ActivityLayer, theme: ReturnType<typeof useAppTheme>): { bg: string; text: string } {
    switch (layer) {
        case 'L1':
            return { bg: theme.colors.networkChip.bitcoin, text: theme.colors.networkText.bitcoin };
        case 'RGB-L1':
        case 'RGB-LN':
            return { bg: theme.colors.networkChip.rgb, text: theme.colors.networkText.rgb };
        case 'LN':
            return { bg: theme.colors.networkChip.lightning, text: theme.colors.networkText.lightning };
        case 'Spark':
            return { bg: theme.colors.networkChip.spark, text: theme.colors.networkText.spark };
        case 'Arkade':
            return { bg: theme.colors.networkChip.arkade, text: theme.colors.networkText.arkade };
        default:
            return { bg: theme.colors.surface.tertiary, text: theme.colors.text.secondary };
    }
}

// Status → label/color now lives in utils/paymentStatus (single source of truth).
const statusVisual = ACTIVITY_STATUS_VISUAL;

// Group items by relative day for section headers.
function sectionTitle(ts?: number): string {
    if (!ts) return 'Earlier';
    const d = new Date(ts);
    const now = new Date();
    const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
    if (diffDays <= 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
    return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

export default function HistoryScreen({ previewItems, previewPeriod }: { previewItems?: ActivityItem[]; previewPeriod?: ActivityPeriod } = {}) {
    const theme = useAppTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const demo = __DEV__ ? previewItems : undefined;
    const [period, setPeriod] = useState<ActivityPeriod>('all');
    useEffect(() => { if (demo) setPeriod(previewPeriod ?? 'all'); }, [demo, previewPeriod]);
    const [contactEvents, setContactEvents] = useState<ContactEvent[]>([]);
    const navigation = useNavigation<any>();
    const policy = usePolicy();
    const swapHistory = useAppSelector((state: RootState) => state.swap.swapHistory);
    const rgbAssets = useAppSelector((state: RootState) => state.assets.rgbAssets);
    const walletId = useAppSelector((state: RootState) => state.wallet.activeWallet?.id);

    const [pendingPayment, setPendingPayment] = useState<ActivityItem[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [pulling, setPulling] = useState(false);
    const [filtersVisible, setFiltersVisible] = useState(false);
    const [filter, setFilter] = useState<ActivityTab>('all');
    const [network, setNetwork] = useState<ActivityNetwork | 'all'>('all');
    const [selectedItem, setSelectedItem] = useState<ActivityItem | null>(null);
    // Search over everything the filters leave visible; the field toggles from the header.
    const [query, setQuery] = useState('');
    const [searchVisible, setSearchVisible] = useState(false);
    const rates = useFiatRates();
    const usdRate = rates.usd;

    // A new array on every asset refresh used to restart the feed and leave
    // Activity on "Updating…". The signature changes only when the list does.
    const assetSignature = (rgbAssets || []).map((a: any) => `${a.protocol ?? ''}:${a.asset_id}:${a.ticker}:${a.precision ?? 0}`).join('|');
    const feedOptions = useMemo(() => ({
        assets: (rgbAssets || []).map((a: any): AssetMeta => ({
            asset_id: a.asset_id,
            ticker: a.ticker,
            name: a.name,
            precision: a.precision ?? 0,
            protocol: a.protocol,
        })),
        swaps: swapHistory ?? [],
        loadSwapAttempts: () => loadSwapAttemptActivity(),
        walletId,
    }), [assetSignature, swapHistory, walletId]);
    const feed = useActivityFeed(feedOptions, 15000);
    const { result, refresh } = feed;

    // A payment still being checked sits in the history like any other pending item.
    useEffect(() => {
        let active = true;
        loadPendingPaymentActivity(walletId).then((list) => { if (active) setPendingPayment(list); }, () => {});
        return () => { active = false; };
    }, [walletId, result]);

    // The Agent wallet is not a protocol account: its log is read here. Top-ups and
    // withdrawals already show as the main wallet's Spark transfers, so only the
    // Agent tab lists them.
    const [agentEntries, setAgentEntries] = useState<AgentLedgerEntry[]>([]);
    useEffect(() => {
        let active = true;
        if (!walletId) { setAgentEntries([]); return; }
        new AgentWalletStore(walletId).entries().then((list) => { if (active) setAgentEntries(list); }, () => {});
        return () => { active = false; };
    }, [walletId, result]);

    useEffect(() => {
        let active = true;
        if (walletId != null) void walletContactEvents(walletId).then(events => { if (active) setContactEvents(events); });
        return () => { active = false; };
    }, [walletId, result]);
    useEffect(() => { setContactEvents([]); setSelectedItem(null); setPendingPayment([]); setAgentEntries([]); }, [walletId]);
    const items = useMemo(() => demo ?? [...reconcilePendingActivity(pendingPayment, feed.items), ...agentActivityItems(agentEntries, { spendsOnly: true })].map(item => {
        const contact = contactEvents.find(event => item.type === 'send' && event.direction === 'sent' && (
            (event.reference && [item.txid, item.paymentHash, item.requestId].includes(event.reference)) ||
            (event.attemptId && item.id === `payment-attempt-${event.attemptId}`)));
        return contact ? { ...item, contactName: contact.contactName } : item;
    }), [demo, pendingPayment, feed.items, agentEntries, contactEvents]);
    const visibleItems = useMemo(() => items.filter(item => !isRgbPaymentInProgress(item)), [items]);
    const agentItems = useMemo(() => agentActivityItems(agentEntries), [agentEntries]);
    // Skeletons only before the first result. Once the feed has answered, an
    // empty wallet keeps its empty state instead of flashing placeholder rows.
    const loadingFirst = !demo && feed.updating && visibleItems.length === 0 && result == null;

    const softError = useMemo(() => {
        if (demo || !result) return null;
        if (!result.hadConnectedAdapter && result.items.length === 0) return 'Wallet is offline. Connect a protocol to see your activity.';
        if (result.failedSources > 0) return 'Some accounts could not be checked. Pull to refresh.';
        return null;
    }, [result, demo]);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        try { if (!demo) await refresh(); } finally { setRefreshing(false); }
    }, [refresh, demo]);

    // Which network a payment used is Advanced detail: Lite has no network filter.
    const networks = useMemo(() => (policy.showNetworks ? activityNetworks(visibleItems) : []), [visibleItems, policy.showNetworks]);
    const activeNetwork = networks.includes(network as ActivityNetwork) ? network : 'all';
    const networkOptions = useMemo((): FilterOption<ActivityNetwork | 'all'>[] => [
        { key: 'all' as const, label: 'All networks' },
        ...networks.map((n) => ({
            key: n,
            label: ACTIVITY_NETWORK_LABEL[n],
            renderIcon: (_color: string, size: number) => <NetworkIcon network={n} size={size} />,
        })),
    ], [networks]);

    const resetFilters = () => { setPeriod('all'); setFilter('all'); setNetwork('all'); };
    const activeFilters: ActiveFilter[] = [
        ...(filter !== 'all' ? [{ key: 'type', label: FILTERS.find((f) => f.key === filter)?.label ?? filter, onRemove: () => setFilter('all') }] : []),
        ...(period !== 'all' ? [{ key: 'period', label: `Last ${PERIODS.find((p) => p.key === period)?.label ?? period}`, onRemove: () => setPeriod('all') }] : []),
        ...(activeNetwork !== 'all' ? [{ key: 'network', label: ACTIVITY_NETWORK_LABEL[activeNetwork], onRemove: () => setNetwork('all') }] : []),
    ];

    const filtered = (filter === 'agent' ? agentItems : visibleItems)
        .filter((it) => matchesActivityFilter(it, filter, activeNetwork) && matchesActivityPeriod(it, period))
        .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    const searched = query.trim()
        ? filtered.filter((it) => matchesActivitySearch(it, query.trim(), 'all'))
        : filtered;

    // Build sections grouped by day.
    const sections = (() => {
        const map = new Map<string, ActivityItem[]>();
        for (const it of searched) {
            const key = it.status === 'unknown' ? 'Needs checking' : it.status === 'pending' ? 'In progress' : sectionTitle(it.timestamp);
            if (!map.has(key)) map.set(key, []);
            map.get(key)!.push(it);
        }
        return Array.from(map.entries()).sort(([a], [b]) => ({ 'Needs checking': 0, 'In progress': 1 }[a] ?? 2) - ({ 'Needs checking': 0, 'In progress': 1 }[b] ?? 2)).map(([title, data]) => ({ title, data }));
    })();

    // Long-press a payment still pending or needing a check to remove its local record.
    const removePayment = (item: ActivityItem) => {
        const attemptId = paymentAttemptIdOf(item);
        if (walletId == null || !attemptId || (item.status !== 'pending' && item.status !== 'unknown')) return;
        if (!paymentRecordRemovable(item.timestamp)) {
            Alert.alert('Still checking this payment', 'You can remove it once its outcome is known or automatic checks have stopped.');
            return;
        }
        confirmRemovePayment(async () => {
            await dismissPendingPayment(walletId, attemptId).catch(() => false);
            setPendingPayment((list) => list.filter((it) => it.id !== item.id));
            setContactEvents((list) => list.filter((e) => e.id !== attemptId && e.attemptId !== attemptId));
        });
    };

    const renderItem = ({ item }: { item: ActivityItem }) => {
        const v = activityIcon(item.type);
        const vColor = activityToneColor(v.tone, theme);
        const st = statusVisual[item.status];
        const pendingRgb = item.status === 'pending' ? item.rgbTransfer : undefined;
        const progressLabel = item.status !== 'confirmed' && item.rgbTransfer
            ? rgbTransferProgressLabel(item.rgbTransfer) : item.swap?.label ?? st.label;
        const chip = layerChipColors(item.layer, theme);
        const hasAmount = item.amount !== '';
        const fiat = hasAmount && item.rawSats != null && usdRate && hasMarketValue(item.network) ? `≈ $${formatSatoshisToUSD(item.rawSats, usdRate)}` : '';
        return (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${typeLabel(item)}${item.contactName ? ` · ${item.contactName}` : ''}, ${item.swap ? item.assetName : `${item.amount} ${item.assetTicker}`}${fiat ? `, ${fiat}` : ''}, ${progressLabel}. ${pendingRgb ? 'View status' : 'Open details'}`} activeOpacity={0.7} style={styles.row} onPress={() => item.kind === PAYMENT_ATTEMPT_KIND ? navigation.navigate('Send', { resumePayment: true, paymentAttemptId: item.id.replace('payment-attempt-', '') }) : setSelectedItem(item)}
                onLongPress={paymentAttemptIdOf(item) ? () => removePayment(item) : undefined}
                accessibilityActions={paymentAttemptIdOf(item) ? [{ name: 'longpress', label: 'Remove from Activity' }] : undefined}
                onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'longpress') removePayment(item); }}>
                <View style={[styles.iconWrap, { backgroundColor: vColor + '1A' }]}>
                    <Ionicons name={v.icon} size={20} color={vColor} />
                </View>

                <View style={styles.rowBody}>
                    <View style={styles.rowTopLine}>
                        <Text style={styles.rowTitle} numberOfLines={1}>{item.contactName ? `${typeLabel(item)} · ${item.contactName}` : typeLabel(item)}</Text>
                        {hasAmount && (
                            <View style={styles.amountColumn}>
                                <Text
                                    style={[
                                        styles.rowAmount,
                                        { color: activityAmountIsIncoming(item) ? theme.colors.tx.receive : theme.colors.text.primary },
                                    ]}
                                    numberOfLines={1}
                                >
                                    {item.status === 'failed' ? '' : activityAmountPrefix(item)}{item.amount} {item.assetTicker}
                                </Text>
                                {!!fiat && <Text style={styles.fiatText} numberOfLines={1}>{fiat}</Text>}
                                {!!item.swap && item.status !== 'failed' && <Text style={styles.fiatText} numberOfLines={1}>{activitySwapNote(item)}</Text>}
                            </View>
                        )}
                    </View>
                    <View style={styles.rowBottomLine}>
                        <View style={styles.metaRow}>
                            {/* Which network a payment used is Advanced detail. */}
                            {policy.showNetworks && (
                                <View style={[styles.layerChip, { backgroundColor: chip.bg }]}>
                                    {layerNetworkIcon(item.layer) && <NetworkIcon network={layerNetworkIcon(item.layer)!} size={12} />}
                                    <Text style={[styles.layerChipText, { color: chip.text }]}>{LAYER_LABEL[item.layer]}</Text>
                                </View>
                            )}
                            {item.timestamp != null && (
                                <Text style={styles.timeText}>
                                    {activityShortTime(item.timestamp)}
                                </Text>
                            )}
                        </View>
                        {pendingRgb ? (
                            <View style={styles.statusRow}>
                                <Text style={styles.statusAction}>View status</Text>
                                <Ionicons name="chevron-forward" size={12} color={theme.colors.primary[500]} />
                            </View>
                        ) : item.status !== 'confirmed' ? (
                            <View style={styles.statusRow}>
                                <View style={[styles.statusDot, { backgroundColor: st.color }]} />
                                <Text style={[styles.statusText, { color: st.color }]}>{progressLabel}</Text>
                            </View>
                        ) : null}
                    </View>
                    {pendingRgb && <View style={styles.statusRow}>
                        <View style={[styles.statusDot, { backgroundColor: st.color }]} />
                        <Text style={[styles.statusText, styles.progressText, { color: st.color }]}>{progressLabel}</Text>
                    </View>}
                </View>
            </TouchableOpacity>
        );
    };

    return (
        <View style={styles.container}>
            <StatusBar barStyle="light-content" />
            {!demo && <MainHeader title="Activity"
                rightAction={<View style={styles.headerActions}>
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel={searchVisible ? 'Hide search' : 'Search activity'} onPress={() => { setSearchVisible(v => !v); if (searchVisible) setQuery(''); }} activeOpacity={0.7} style={styles.headerActionButton}>
                        <Ionicons name={searchVisible ? 'close' : 'search'} size={20} color={searchVisible || query ? theme.colors.primary[500] : theme.colors.text.primary} />
                    </TouchableOpacity>
                    <FilterButton activeCount={activeFilters.length} onPress={() => setFiltersVisible(true)} />
                </View>} />}

            {!demo && searchVisible && (
                <View style={styles.searchRow}>
                    <SearchField value={query} onChangeText={setQuery} placeholder="Search activity" autoFocus />
                </View>
            )}

            {demo && (
                <View style={styles.previewRow}>
                    <Text style={[styles.loadingText, { color: theme.colors.warning[500] }]}>PREVIEW · Example activity</Text>
                    <FilterButton activeCount={activeFilters.length} onPress={() => setFiltersVisible(true)} />
                </View>
            )}
            {!demo && !filtersVisible && (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.quickFilterRow}
                    style={styles.quickFilterWrap}
                >
                    {QUICK_FILTERS.map(opt => {
                        const active = filter === opt.key;
                        return (
                            <PressableScale
                                key={opt.key}
                                scaleTo={0.95}
                                accessibilityRole="button"
                                accessibilityState={{ selected: active }}
                                onPress={() => {
                                    feedback.select();
                                    setFilter(opt.key);
                                }}
                                style={[styles.quickPill, active && styles.quickPillActive]}
                            >
                                <Text style={[styles.quickPillText, active && styles.quickPillTextActive]}>
                                    {opt.label}
                                </Text>
                            </PressableScale>
                        );
                    })}
                </ScrollView>
            )}
            <ActiveFilterBar filters={activeFilters} onClearAll={resetFilters} />
            <Sheet visible={filtersVisible} onClose={() => setFiltersVisible(false)} title="Filter activity"
                footer={<View style={styles.sheetFooter}>
                    <Button title="Reset" variant="ghost" style={styles.sheetFooterReset} disabled={activeFilters.length === 0} onPress={resetFilters} />
                    <Button title={filtered.length === 1 ? 'Show 1 result' : `Show ${filtered.length} results`} style={styles.sheetFooterApply} onPress={() => setFiltersVisible(false)} />
                </View>}>
                <View style={styles.sheetBody}>
                    <FilterChipGroup label="Type" options={FILTERS} value={filter} onChange={setFilter} />
                    <FilterChipGroup label="Period" options={PERIODS} value={period} onChange={setPeriod} />
                    {networks.length > 1 && (
                        <FilterChipGroup label="Network" options={networkOptions} value={activeNetwork} onChange={setNetwork} />
                    )}
                </View>
            </Sheet>

            {softError && (
                <View style={styles.errorBanner}>
                    <Ionicons name="cloud-offline-outline" size={16} color={theme.colors.warning[500]} />
                    <Text style={styles.errorBannerText}>{softError}</Text>
                </View>
            )}

            {!demo && feed.updating && !refreshing && visibleItems.length > 0 && (
                <View style={styles.updatingRow}>
                    <ActivityIndicator size="small" color={theme.colors.text.tertiary} />
                    <Text style={styles.loadingText}>Updating…</Text>
                </View>
            )}

            <View style={{ flex: 1 }}>
            <RefreshSpinner visible={pulling || refreshing} />
            <SectionList
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    sections={sections}
                    keyExtractor={(item) => item.id}
                    renderItem={renderItem}
                    renderSectionHeader={({ section }) => (
                        <Text style={styles.sectionHeader}>{section.title}</Text>
                    )}
                    stickySectionHeadersEnabled={false}
                    contentContainerStyle={styles.listContent}
                    scrollEventThrottle={16}
                    onScroll={(event) => setPulling(event.nativeEvent.contentOffset.y < -8)}
                    refreshControl={
                        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Platform.OS === 'ios' ? 'transparent' : theme.colors.primary[500]} colors={[theme.colors.primary[500]]} />
                    }
                    ListEmptyComponent={loadingFirst ? (
                        <View style={{ gap: theme.spacing[2], paddingTop: theme.spacing[2] }}>
                            {[0, 1, 2, 3].map((idx) => (
                                <View key={idx} style={styles.row}>
                                    <Skeleton width={44} height={44} radius={22} style={{ marginRight: theme.spacing[3] }} />
                                    <View style={{ flex: 1, gap: theme.spacing[1.5] }}>
                                        <Skeleton width="55%" height={14} radius={6} />
                                        <Skeleton width="35%" height={11} radius={5} />
                                    </View>
                                    <View style={{ alignItems: 'flex-end', gap: theme.spacing[1.5] }}>
                                        <Skeleton width={76} height={14} radius={6} />
                                        <Skeleton width={48} height={11} radius={5} />
                                    </View>
                                </View>
                            ))}
                        </View>
                    ) : (
                        <EmptyState
                            icon="receipt-outline"
                            actionLabel={activeFilters.length > 0 || !!query.trim() ? 'Reset filters' : undefined}
                            onAction={() => { resetFilters(); setQuery(''); }}
                            title={period !== 'all' || activeNetwork !== 'all' || !!query.trim() ? 'No matching activity' : filter === 'pending' ? 'No pending payments' : filter === 'agent' ? 'No agent payments yet' : 'No activity yet'}
                            message={period !== 'all' || activeNetwork !== 'all' || !!query.trim() ? 'Try different search terms, a wider period or another network.' : filter === 'pending' ? 'Payments waiting for confirmation or needing a check appear here.' : filter === 'agent' ? 'What the assistant pays from its Agent wallet, and your top-ups, appear here.' : 'Your payments and transfers will appear here.'}
                        />
                    )}
                />
            </View>

            <ActivityDetailSheet onRefresh={demo ? undefined : refresh} item={items.find(item => item.id === selectedItem?.id) ?? selectedItem} onClose={() => setSelectedItem(null)} />
        </View>
    );
}

const createStyles = (theme: ReturnType<typeof useAppTheme>) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.colors.background.primary,
    },
    previewRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: theme.spacing[4],
        paddingBottom: theme.spacing[2],
    },
    sheetBody: {
        gap: theme.spacing[5],
        paddingBottom: theme.spacing[4],
    },
    sheetFooter: {
        flexDirection: 'row',
        gap: theme.spacing[3],
    },
    sheetFooterReset: {
        flex: 1,
    },
    sheetFooterApply: {
        flex: 2,
    },
    errorBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing[2],
        marginHorizontal: theme.spacing[4],
        marginTop: theme.spacing[2],
        padding: theme.spacing[3],
        borderRadius: theme.borderRadius.lg,
        backgroundColor: theme.colors.warning[50],
        borderWidth: 1,
        borderColor: theme.colors.warning[100],
    },
    errorBannerText: {
        flex: 1,
        fontSize: theme.typography.fontSize.sm,
        color: theme.colors.text.secondary,
    },
    updatingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing[2],
        paddingVertical: theme.spacing[1],
    },
    loadingWrap: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing[3],
    },
    loadingText: {
        color: theme.colors.text.tertiary,
        fontSize: theme.typography.fontSize.sm,
    },
    listContent: {
        paddingHorizontal: theme.spacing[4],
        paddingBottom: theme.spacing[10],
        flexGrow: 1,
    },
    sectionHeader: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '700',
        color: theme.colors.text.tertiary,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        marginTop: theme.spacing[4],
        marginBottom: theme.spacing[2],
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.surface.primary,
        borderRadius: theme.borderRadius.lg,
        padding: theme.spacing[3.5],
        marginBottom: theme.spacing[2],
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border.light,
    },
    quickFilterWrap: {
        flexGrow: 0,
    },
    quickFilterRow: {
        paddingHorizontal: theme.spacing[4],
        paddingTop: theme.spacing[2],
        paddingBottom: theme.spacing[1.5],
        gap: theme.spacing[2],
    },
    quickPill: {
        paddingHorizontal: theme.spacing[3.5],
        paddingVertical: theme.spacing[1.5],
        borderRadius: theme.borderRadius.full,
        backgroundColor: theme.colors.surface.primary,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border.light,
    },
    quickPillActive: {
        backgroundColor: theme.colors.text.primary,
        borderColor: theme.colors.text.primary,
    },
    quickPillText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '600',
        color: theme.colors.text.secondary,
    },
    quickPillTextActive: {
        color: theme.colors.text.inverse,
    },
    iconWrap: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: theme.spacing[3],
    },
    rowBody: {
        flex: 1,
        gap: theme.spacing[1],
    },
    rowTopLine: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.spacing[2],
    },
    rowTitle: {
        flex: 1,
        fontSize: theme.typography.fontSize.base,
        fontWeight: '600',
        color: theme.colors.text.primary,
    },
    rowAmount: {
        fontSize: theme.typography.fontSize.base,
        fontWeight: '700',
    },
    rowBottomLine: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        columnGap: theme.spacing[2],
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing[2],
    },
    layerChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: theme.spacing[2],
        paddingVertical: 2,
        borderRadius: theme.borderRadius.sm,
        backgroundColor: theme.colors.surface.tertiary,
    },
    layerChipText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '600',
        color: theme.colors.text.secondary,
    },
    timeText: {
        fontSize: theme.typography.fontSize.xs,
        color: theme.colors.text.tertiary,
    },
    statusRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    statusDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    statusText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '600',
    },
    progressText: {
        flexShrink: 1,
        fontSize: theme.typography.fontSize.sm,
    },
    statusAction: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '600',
        color: theme.colors.primary[500],
    },
    amountColumn: {
        alignItems: 'flex-end',
        gap: 1,
    },
    fiatText: {
        fontSize: theme.typography.fontSize.xs,
        color: theme.colors.text.tertiary,
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing[2],
    },
    headerActionButton: {
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchRow: {
        paddingHorizontal: theme.spacing[4],
        paddingTop: theme.spacing[2],
    },
});
