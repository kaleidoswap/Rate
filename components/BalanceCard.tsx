import { useAppTheme } from '../theme/ThemeProvider';
import { useSafeAppLanguage } from '../localization/useSafeAppLanguage';
import { AllocationBar } from './AllocationBar';
import React, { useEffect, useState, useRef, useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, AccessibilityInfo, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme, protocolColor } from '../theme';
import { NetworkIcon } from './NetworkIcon';
import { AmountText } from './AmountText';
import { PressableScale } from './PressableScale';
import { Skeleton } from './Skeleton';
import { formatUsd, type BreakdownAssetRow } from '../utils/portfolio';
import { useForegroundClock } from '../hooks/useForegroundClock';
import { updatedLabel } from '../utils/updated-label';

interface ProtocolBalance {
    confirmed: number;
    unconfirmed: number;
    total: number;
}

interface BalanceCardProps {
    totalBalance: number;
    holdingBalance?: boolean;
    hideAmounts?: boolean;
    onTogglePrivacy?: () => void;
    pendingBtc?: number;
    availableBtc?: number;
    stale?: boolean;
    lastUpdatedAt?: number;
    /** Sats on test networks: no value, never part of the total. */
    testBtc?: number;
    /** Everything shown is on test networks: the figure above is test money. */
    testOnly?: boolean;
    /** Accounts on a test network, with the network's name. */
    testNetworks?: Partial<Record<'RGB' | 'SPARK' | 'ARKADE' | 'BARK', string>>;
    /** Other assets, listed under the bitcoin rows (see breakdownAssetRows). */
    assetRows?: BreakdownAssetRow[];
    /** Showing the last known balance while the live one loads. */
    updating?: boolean;
    pendingAccounts?: string[];
    rgbBalanceIsLightning?: boolean;
    /** A Lightning node is connected, so its channel balance has a row. */
    showLightning?: boolean;
    bitcoinUnit: string;
    refreshing: boolean;
    formatSatoshis: (amount: number) => string;
    formatUSD: (amount: number) => string;
    /** Formats an asset's dollar value in the user's currency. */
    formatUsdValue?: (usd: number) => string;
    onChainBalance: number;
    lightningBalance: number;
    byProtocol?: {
        RGB?: ProtocolBalance;
        SPARK?: ProtocolBalance;
        ARKADE?: ProtocolBalance;
        BARK?: ProtocolBalance;
    };
    /** Show a dash until the first balance is available. */
    loading?: boolean;
    /**
     * Denomination-aware display (sats / BTC / fiat). When `primaryText` is
     * provided it overrides the `formatSatoshis`/`bitcoinUnit`/USD rendering of
     * the total, and tapping the balance calls `onCycleDenomination`.
     */
    primaryText?: string;
    primaryUnitLabel?: string;
    secondaryText?: string;
    onCycleDenomination?: () => void;
    /**
     * Rendered inside the card, below the balance/breakdown and separated by an
     * inset divider line. Used to host the action buttons (Receive/Swap/Send) so
     * the whole wallet header reads as one unified card (extension parity).
     */
    footer?: React.ReactNode;
    /** Under the bitcoin accounts, when there are at least two to move between. */
    onMoveFunds?: () => void;
}


/** Its own component, so the clock redraws this line and not the whole card. */
const UpdatedLine: React.FC<{ at: number; style: any }> = ({ at, style }) => (
    <Text style={style}>{updatedLabel(at, useForegroundClock())}</Text>
);

const CONTROL_HIT_SLOP = { top: 7, bottom: 7, left: 7, right: 7 };

const PROTOCOL_DISPLAY: Array<{ key: string; label: string; color: string }> = [
    { key: 'RGB', label: 'Lightning', color: protocolColor('RGB') },
    { key: 'SPARK', label: 'Spark', color: protocolColor('SPARK') },
    { key: 'ARKADE', label: 'Arkade', color: protocolColor('ARKADE') },
    { key: 'BARK', label: 'Bark', color: protocolColor('BARK') },
];

export const BalanceCard: React.FC<BalanceCardProps> = ({
    totalBalance,
    hideAmounts = false,
    onTogglePrivacy,
    pendingBtc = 0,
    availableBtc,
    stale = false,
    lastUpdatedAt,
    testBtc = 0,
    testOnly = false,
    testNetworks = {},
    assetRows = [],
    holdingBalance = false,
    updating = false,
    pendingAccounts = [],
    rgbBalanceIsLightning = false,
    showLightning = true,
    bitcoinUnit,
    refreshing,
    formatSatoshis,
    formatUSD,
    formatUsdValue = formatUsd,
    lightningBalance,
    byProtocol,
    loading,
    primaryText,
    primaryUnitLabel,
    secondaryText,
    onCycleDenomination,
    footer,
    onMoveFunds,
}) => {
    const theme = useAppTheme();
    const { t } = useSafeAppLanguage();
    const styles = useMemo(() => makeStyles(theme), [theme]);
    const [slow, setSlow] = useState(false);
    const syncing = !!(updating || loading || refreshing || pendingAccounts.length);
    // Pull-to-refresh already shows the screen spinner. Keep the card button still
    // so the balance card does not grow a second loader.
    const buttonBusy = !refreshing && !!(updating || loading || pendingAccounts.length);
    useEffect(() => {
        setSlow(false);
        if (!syncing) return;
        const timer = setTimeout(() => setSlow(true), 12_000);
        return () => clearTimeout(timer);
    }, [syncing]);
    const amountOpacity = useRef(new Animated.Value(1)).current;
    const previousAmount = useRef(primaryText);
    const [reduceMotion, setReduceMotion] = useState(true);
    useEffect(() => {
        let active = true;
        void AccessibilityInfo?.isReduceMotionEnabled?.().then(value => { if (active) setReduceMotion(value); });
        const listener = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', setReduceMotion);
        return () => { active = false; listener?.remove(); };
    }, []);
    useEffect(() => {
        if (previousAmount.current === primaryText) return;
        previousAmount.current = primaryText;
        if (reduceMotion) { amountOpacity.setValue(1); return; }
        amountOpacity.setValue(0.65);
        const animation = Animated.timing(amountOpacity, { toValue: 1, duration: 180, useNativeDriver: true });
        animation.start();
        return () => animation.stop?.();
    }, [primaryText, reduceMotion, amountOpacity]);
    const useDenominated = primaryText !== undefined;
    const testNames = Array.from(new Set(Object.entries(testNetworks)
        .filter(([account, name]) => !!name && (account === 'LN' || !!byProtocol?.[account as keyof typeof byProtocol]))
        .map(([, name]) => name))).join(', ');
    // Filter to only protocols with balance data
    const activeProtocols = byProtocol
        ? PROTOCOL_DISPLAY.filter(p => byProtocol[p.key as keyof typeof byProtocol])
        : [];
    const hasBreakdown = activeProtocols.length > 0 || assetRows.length > 0 || availableBtc !== undefined || !!lastUpdatedAt
        || pendingBtc > 0 || testBtc > 0 || stale;
    // Per-network balances are collapsed behind a chevron (extension parity).
    const [showBreakdown, setShowBreakdown] = useState(false);
    // The on-chain row belongs to the RGB node's wallet.
    const testOf = (key: string) => testNetworks[(key === 'BITCOIN' ? 'RGB' : key) as keyof typeof testNetworks];

    // Show on-chain funds only when the adapter reports them; the protocol legs
    // (RLN / Spark / Arkade) appear only when that key exists in `byProtocol`,
    // mirroring the `activeProtocols` presence logic as individual rows.
    const breakdownRows: Array<{
        key: 'BITCOIN' | 'RGB' | 'SPARK' | 'ARKADE' | 'BARK';
        name: string;
        subtitle: string;
        accent: string;
        value: number;
    }> = rgbBalanceIsLightning || !byProtocol?.RGB ? [] : [
        {
            key: 'BITCOIN',
            name: 'BTC on-chain',
            subtitle: 'Standard Bitcoin balance',
            accent: theme.colors.networks.bitcoin,
            // On-chain = the RGB/RLN node's L1 balance (mirrors the extension's
            // `btcOnchain = onchainData.confirmedSat`). `onChainBalance` is the
            // aggregate spendable total, so it can't be used for this row.
            value: byProtocol?.RGB?.confirmed ?? 0,
        },
    ];
    if (byProtocol && 'RGB' in byProtocol && (rgbBalanceIsLightning || showLightning)) {
        breakdownRows.push({
            key: 'RGB',
            name: 'BTC on Lightning',
            subtitle: 'RGB Lightning node',
            accent: protocolColor('RGB'),
            // RLN = Lightning channel balance (extension's `btcLightning`).
            value: rgbBalanceIsLightning ? (byProtocol.RGB?.total ?? 0) : lightningBalance,
        });
    }
    if (byProtocol && 'SPARK' in byProtocol) {
        breakdownRows.push({
            key: 'SPARK',
            name: 'BTC on Spark',
            subtitle: 'Spark balance',
            accent: protocolColor('SPARK'),
            value: byProtocol?.SPARK?.total ?? 0,
        });
    }
    if (byProtocol && 'ARKADE' in byProtocol) {
        breakdownRows.push({
            key: 'ARKADE',
            name: 'BTC on Arkade',
            subtitle: (byProtocol?.ARKADE?.unconfirmed ?? 0) > 0 && !hideAmounts
                ? `Available · ${formatSatoshis(byProtocol.ARKADE!.unconfirmed)} ${bitcoinUnit} unavailable` : 'Available on Arkade',
            accent: protocolColor('ARKADE'),
            value: byProtocol?.ARKADE?.confirmed ?? 0,
        });
    }
    if (byProtocol && 'BARK' in byProtocol) {
        breakdownRows.push({
            key: 'BARK',
            name: 'BTC on Bark',
            // Pending covers rounds, boarding and in-flight Lightning (old Bark screen).
            subtitle: (byProtocol?.BARK?.unconfirmed ?? 0) > 0 && !hideAmounts
                ? `Bark balance · ${formatSatoshis(byProtocol.BARK!.unconfirmed)} ${bitcoinUnit} pending`
                : 'Bark balance',
            accent: protocolColor('BARK'),
            value: byProtocol?.BARK?.total ?? 0,
        });
    }

    return (
        <View style={styles.container}>
            <View style={styles.cardHeader}>
                <Text accessibilityRole="header" style={styles.cardTitle}>Wallet balance</Text>
                <View style={styles.topControls}>
                    {onTogglePrivacy && (
                        <TouchableOpacity
                            style={styles.controlButton}
                            accessibilityRole="button"
                            onPress={onTogglePrivacy}
                            accessibilityLabel={hideAmounts ? t('Show balances') : t('Hide balances')}
                            hitSlop={CONTROL_HIT_SLOP}
                        >
                            <Ionicons
                                name={hideAmounts ? 'eye-off-outline' : 'eye-outline'}
                                size={16}
                                color={hideAmounts ? theme.colors.primary[500] : theme.colors.text.secondary}
                            />
                        </TouchableOpacity>
                    )}
                    {/* Pull down to refresh; this only reports that an update is running. */}
                    {buttonBusy && <ActivityIndicator size="small" accessibilityLabel="Updating balance" color={theme.colors.text.secondary} />}
                </View>
            </View>
            {testOnly && !loading && (
                <View style={styles.testBadge}>
                    <Ionicons name="flask-outline" size={12} color={theme.colors.warning[500]} />
                    <Text style={styles.testBadgeText}>{testNames ? `Test network · ${testNames}` : 'Test network'}</Text>
                </View>
            )}
            <Animated.View style={[styles.totalBalanceContainer, { opacity: amountOpacity }]}>
                {loading ? (
                    <>
                        <Skeleton width={180} height={44} radius={12} label="Balance loading" />
                        <Skeleton width={110} height={13} style={{ marginTop: theme.spacing[2], alignSelf: 'center' }} label="Balance equivalent loading" />
                        <Text style={styles.balanceUsd}>Your balance will appear here</Text>
                    </>
                ) : useDenominated ? (
                    <>
                        {/* Tap the amount to cycle sats / BTC / fiat. The unit sits inline
                            next to the figure; no separate picker row below it. */}
                        <TouchableOpacity style={styles.primaryBalance} onPress={onCycleDenomination} disabled={!onCycleDenomination}
                            accessibilityRole="button"
                            accessibilityLabel={`${holdingBalance ? 'Last balance' : syncing ? 'Balance so far' : 'Total balance'} ${primaryText} ${primaryUnitLabel ?? ''}.${onCycleDenomination ? ' Tap to change unit.' : ''}`}>
                            <View style={styles.balanceRow}>
                                <AmountText style={styles.balanceAmount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>{primaryText}</AmountText>
                                {/* Fiat figures already carry their symbol, so only sats/BTC get a unit label. */}
                                {!hideAmounts && (primaryUnitLabel === 'sats' || primaryUnitLabel === 'BTC') && (
                                    <Text style={styles.balanceCurrency}>{primaryUnitLabel}</Text>
                                )}
                                {onCycleDenomination && !hideAmounts && (
                                    <Ionicons name="swap-horizontal" size={16} color={theme.colors.text.secondary} />
                                )}
                            </View>
                        </TouchableOpacity>
                        {!!secondaryText && <AmountText style={styles.balanceUsd}>{secondaryText}</AmountText>}
                    </>
                ) : (
                    <>
                        <View style={styles.balanceRow}>
                            <AmountText style={styles.balanceAmount}>
                                {formatSatoshis(totalBalance)}
                            </AmountText>
                            <Text style={styles.balanceCurrency}>{bitcoinUnit}</Text>
                        </View>
                        <AmountText style={styles.balanceUsd}>
                            {formatUSD(totalBalance) !== '0.00' ? `$${formatUSD(totalBalance)} USD` : ''}
                        </AmountText>
                    </>
                )}
                {!loading && pendingBtc > 0 && <Text style={styles.subLine}>
                    {hideAmounts ? 'Some funds are not available yet' : `${formatSatoshis(pendingBtc)} ${bitcoinUnit} not available yet`}
                </Text>}
                {!loading && !testOnly && testBtc > 0 && <Text style={styles.subLine}>
                    {hideAmounts ? 'Test funds are not in the total' : `${formatSatoshis(testBtc)} ${bitcoinUnit} in test funds, not in the total`}
                </Text>}
                {!loading && !syncing && stale ? <Text accessibilityLiveRegion="polite" style={[styles.subLine, { color: theme.colors.warning[500] }]}>Balance may be incomplete</Text>
                    : !loading && !!lastUpdatedAt && <UpdatedLine at={lastUpdatedAt} style={styles.subLine} />}
                {/* The details toggle reads as words, not a twin of the refresh
                    button: one control per corner job. */}
                {hasBreakdown && (
                    <TouchableOpacity
                        style={styles.detailsToggle}
                        accessibilityRole="button"
                        onPress={() => setShowBreakdown(v => !v)}
                        accessibilityState={{ expanded: showBreakdown }}
                        accessibilityLabel={showBreakdown ? 'Hide network balances' : 'Show network balances'}
                    >
                        <Text style={styles.detailsToggleText}>{showBreakdown ? t('Hide details') : t('Details')}</Text>
                        <Ionicons
                            name={showBreakdown ? 'chevron-up' : 'chevron-down'}
                            size={12}
                            color={theme.colors.primary[500]}
                        />
                    </TouchableOpacity>
                )}
            </Animated.View>

            {/* The actions stay under the balance: opening the details never pushes them off a small screen. */}
            {footer !== undefined && footer !== null && (
                <>
                    <View style={styles.footerDivider} />
                    {footer}
                </>
            )}

            {/* Per-network breakdown — vertical row list, collapsed behind the
                chevron above. Mirrors the extension's BITCOIN section. */}
            {hasBreakdown && showBreakdown && (
                <View style={styles.breakdownSection}>
                    <View style={styles.breakdownHairline} />
                    <View style={styles.detailLines}>
                        {/* Slow accounts are named in the details only. */}
                        {syncing && slow && <Text accessibilityLiveRegion="polite" style={styles.subLine}>
                            Still syncing{pendingAccounts.length ? ` · ${pendingAccounts.join(', ')}` : ''}
                        </Text>}
                        {!loading && (availableBtc !== undefined || pendingBtc > 0) && (
                            <View style={{ gap: theme.spacing[2], marginTop: theme.spacing[3] }}>
                                {availableBtc !== undefined && <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing[3] }}>
                                    <Text style={styles.subLine}>{stale || updating ? 'Last known available BTC' : 'Available bitcoin'}</Text>
                                    <AmountText style={[styles.subLine, { color: theme.colors.text.primary, fontWeight: '600' }]}>{hideAmounts ? '••••' : `${formatSatoshis(availableBtc)} ${bitcoinUnit}`}</AmountText>
                                </View>}
                                {pendingBtc > 0 && <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing[3] }}>
                                    <Text style={styles.subLine}>Not yet available</Text>
                                    <AmountText style={[styles.subLine, { color: theme.colors.text.primary, fontWeight: '600' }]}>{hideAmounts ? '••••' : `${formatSatoshis(pendingBtc)} ${bitcoinUnit}`}</AmountText>
                                </View>}
                                {pendingBtc > 0 && <Text style={styles.subLine}>Some funds are still confirming.</Text>}
                            </View>
                        )}
                        {!loading && !syncing && !!lastUpdatedAt && <Text style={styles.subLine}>
                            {`Updated · ${new Date(lastUpdatedAt).toLocaleString()}`}
                        </Text>}
                    </View>
                    {breakdownRows.length > 0 && <Text style={styles.breakdownEyebrow}>Bitcoin</Text>}
                    <AllocationBar hideAmounts={hideAmounts} items={breakdownRows.filter(row => !testOf(row.key)).map(row => ({ label: row.name, value: row.value, color: row.accent }))} />
                    <View style={styles.breakdownList}>
                        {breakdownRows.map((row) => (
                            <View
                                key={row.key}
                                style={[styles.networkRow, row.value === 0 && styles.networkRowDimmed]}
                            >
                                <View style={[styles.networkAccentBar, { backgroundColor: row.accent }]} />
                                <View style={[styles.networkIconChip, { backgroundColor: row.accent + '22' }]}>
                                    <NetworkIcon network={row.key === 'BITCOIN' ? 'onchain' : row.key === 'RGB' ? 'rln' : row.key} size={16} />
                                </View>
                                <View style={styles.networkTextBlock}>
                                    <Text style={styles.networkName}>{row.name}</Text>
                                    <Text style={styles.networkSubtitle}>
                                        {testOf(row.key) && !testOnly ? `${testOf(row.key)} · Test network` : row.subtitle}
                                    </Text>
                                </View>
                                <View style={styles.networkValueBlock}>
                                    <AmountText style={styles.networkValueFiat}>
                                        {hideAmounts ? '••••' : `${formatSatoshis(row.value)} ${bitcoinUnit}`}
                                    </AmountText>
                                    <AmountText style={styles.networkValueSats}>
                                        {hideAmounts ? '••••' : testOnly ? '' : testOf(row.key) ? 'Test' : `$${formatUSD(row.value)}`}
                                    </AmountText>
                                </View>
                            </View>
                        ))}
                    </View>
                    {!!onMoveFunds && breakdownRows.length > 1 && (
                        <PressableScale scaleTo={0.98} style={styles.moveFunds} onPress={onMoveFunds} accessibilityRole="button" accessibilityLabel="Move funds between your accounts">
                            <Ionicons name="swap-vertical" size={18} color={theme.colors.primary[500]} />
                            <Text style={styles.moveFundsText}>Move funds</Text>
                        </PressableScale>
                    )}
                    {/* Other assets (extension parity): priced ones count in the
                        total at their dollar value; unpriced ones show no fiat. */}
                    {assetRows.length > 0 && (
                        <>
                            <Text style={[styles.breakdownEyebrow, breakdownRows.length > 0 && styles.breakdownEyebrowSpaced]}>Assets</Text>
                            <View style={styles.breakdownList}>
                                {assetRows.map((row) => {
                                    const accent = row.network ? protocolColor(row.network.toUpperCase()) : theme.colors.success[500];
                                    return (
                                        <View key={row.key} style={styles.networkRow} accessibilityLabel={hideAmounts
                                            ? `${row.ticker}${row.networkLabel ? ` on ${row.networkLabel}` : ''}`
                                            : `${row.amount} ${row.ticker}${row.networkLabel ? ` on ${row.networkLabel}` : ''}${row.usdValue !== undefined ? `, about ${formatUsdValue(row.usdValue)}` : ''}`}>
                                            <View style={[styles.networkAccentBar, { backgroundColor: accent }]} />
                                            <View style={[styles.networkIconChip, { backgroundColor: accent + '22' }]}>
                                                {row.network
                                                    ? <NetworkIcon network={row.network} size={16} />
                                                    : <Ionicons name="cash-outline" size={16} color={accent} />}
                                            </View>
                                            <View style={styles.networkTextBlock}>
                                                <Text style={styles.networkName} numberOfLines={1}>{row.ticker}</Text>
                                                <Text style={styles.networkSubtitle} numberOfLines={1}>
                                                    {row.networkLabel ? `${row.name} · ${row.networkLabel}` : row.name}
                                                </Text>
                                            </View>
                                            <View style={styles.networkValueBlock}>
                                                {row.usdValue !== undefined && (
                                                    <AmountText style={styles.networkValueFiat}>
                                                        {hideAmounts ? '••••' : `≈ ${formatUsdValue(row.usdValue)}`}
                                                    </AmountText>
                                                )}
                                                <AmountText style={row.usdValue !== undefined ? styles.networkValueSats : styles.networkValueFiat}>
                                                    {hideAmounts ? '••••' : `${row.amount} ${row.ticker}`}
                                                </AmountText>
                                            </View>
                                        </View>
                                    );
                                })}
                            </View>
                        </>
                    )}
                </View>
            )}

        </View>
    );
};

const makeStyles = (theme: typeof import('../theme').theme) => StyleSheet.create({
    detailLines: { alignItems: 'stretch', marginBottom: theme.spacing[2] },
    container: {
        // Borderless hero balance breathing directly on the dark canvas.
        backgroundColor: 'transparent',
        paddingHorizontal: theme.spacing[1],
        paddingTop: theme.spacing[1],
        paddingBottom: theme.spacing[2],
    },
    cardHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing[3],
    },
    cardTitle: {
        flex: 1,
        color: theme.colors.text.tertiary,
        fontSize: theme.typography.fontSize.xs,
        fontWeight: theme.typography.fontWeight.semibold,
        textTransform: 'uppercase',
        letterSpacing: 1.1,
    },
    totalBalanceContainer: {
        alignItems: 'center', paddingTop: theme.spacing[2], paddingBottom: theme.spacing[3],
    },
    primaryBalance: { width: '100%', minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    testBadge: {
        flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: theme.spacing[1.5],
        paddingHorizontal: theme.spacing[2.5], paddingVertical: theme.spacing[1], marginTop: theme.spacing[2],
        borderRadius: theme.borderRadius.full, backgroundColor: theme.colors.warning[500] + '22',
    },
    testBadgeText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: theme.typography.fontWeight.semibold,
        color: theme.colors.text.primary,
    },
    subLine: {
        fontSize: theme.typography.fontSize.xs,
        color: theme.colors.text.secondary,
        marginTop: theme.spacing[1],
    },
    balanceRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        justifyContent: 'center',
        gap: theme.spacing[1.5],
    },
    balanceAmount: {
        // Large display headline, black (900 — Satoshi Black face via the global
        // text patch), tight tracking — matches the extension's prominent
        // TOTAL BALANCE figure. The tracking stays a literal: it is the
        // extension's own -0.7, which no token covers.
        fontSize: theme.typography.fontSize['4xl'],
        fontWeight: theme.typography.fontWeight.black,
        letterSpacing: -0.7,
        color: theme.colors.text.primary,
        textAlign: 'center',
    },
    detailsToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'center',
        marginTop: theme.spacing[2.5],
        minHeight: 36,
        paddingHorizontal: theme.spacing[3],
        borderRadius: theme.borderRadius.full,
        backgroundColor: theme.colors.surface.secondary,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border.light,
    },
    detailsToggleText: {
        color: theme.colors.text.primary,
        fontSize: theme.typography.fontSize.xs,
        fontWeight: '600',
    },
    balanceCurrency: {
        fontSize: theme.typography.fontSize.base,
        fontWeight: theme.typography.fontWeight.medium,
        color: theme.colors.text.secondary,
    },
    balanceUsd: {
        // Equivalent balance (e.g. "0.00003652 BTC") — monospaced like the extension.
        fontFamily: theme.typography.fontFamily.mono,
        fontSize: theme.typography.fontSize.sm,
        color: theme.colors.text.tertiary,
        marginTop: theme.spacing[0.5],
    },
    topControls: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing[2],
    },
    controlButton: {
        width: 38,
        height: 38,
        borderRadius: theme.borderRadius.full,
        backgroundColor: theme.colors.surface.elevated,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border.light,
        justifyContent: 'center',
        alignItems: 'center',
    },
    breakdownSection: {
        marginTop: theme.spacing[3],
    },
    moveFunds: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing[2], minHeight: 44, marginTop: theme.spacing[2],
        borderRadius: theme.borderRadius.lg, borderWidth: 1, borderColor: theme.colors.border.medium,
    },
    moveFundsText: { color: theme.colors.text.primary, fontSize: theme.typography.fontSize.sm, fontWeight: '600' },
    breakdownHairline: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.border.medium,
        marginBottom: theme.spacing[3],
    },
    breakdownEyebrow: {
        fontSize: theme.typography.fontSize.xs,
        letterSpacing: 1.4,
        textTransform: 'uppercase',
        color: theme.colors.text.muted,
        marginBottom: theme.spacing[2],
    },
    breakdownEyebrowSpaced: {
        marginTop: theme.spacing[3],
    },
    breakdownList: {
        gap: theme.spacing[1.5],
    },
    networkRow: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: theme.spacing[2],
        borderRadius: theme.borderRadius.lg,
        backgroundColor: theme.colors.surface.secondary,
    },
    networkRowDimmed: {
        opacity: 0.75,
    },
    networkAccentBar: {
        width: 3,
        alignSelf: 'stretch',
        borderRadius: 2,
        marginRight: theme.spacing[3],
    },
    networkIconChip: {
        width: 28,
        height: 28,
        borderRadius: theme.borderRadius.md,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: theme.spacing[3],
    },
    networkTextBlock: {
        flex: 1,
    },
    networkName: {
        fontSize: theme.typography.fontSize.sm,
        fontWeight: theme.typography.fontWeight.semibold,
        color: theme.colors.text.primary,
    },
    networkSubtitle: {
        fontSize: theme.typography.fontSize.xs,
        color: theme.colors.text.muted,
    },
    networkValueBlock: {
        alignItems: 'flex-end',
        marginLeft: theme.spacing[2],
    },
    networkValueFiat: {
        fontSize: theme.typography.fontSize.sm,
        fontWeight: theme.typography.fontWeight.semibold,
        color: theme.colors.text.primary,
    },
    networkValueSats: {
        fontFamily: theme.typography.fontFamily.mono,
        fontSize: theme.typography.fontSize.xs,
        color: theme.colors.text.muted,
    },
    footerDivider: {
        height: 0,
        marginTop: theme.spacing[2],
        marginBottom: theme.spacing[1],
    },
});
