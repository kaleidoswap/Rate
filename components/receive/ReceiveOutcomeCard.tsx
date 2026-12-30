import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { AssetIcon } from '../AssetIcon';
import { Button } from '../Button';
import { FlowVisual, resolvePaymentVisual } from '../FlowVisual';
import { shortContractId } from '../../utils/rgb-receive';

export interface ReceiveOutcomeCardProps {
  status: string;
  onRefresh?: () => void;
  onActivity?: () => void;
  onDone?: () => void;
  hint?: string;
  requestedAmount?: string;
  /** What arrived, e.g. "100 USDT" or "12,000 sats", once the watcher knows it. */
  detectedAmount?: string;
  /** Optional fiat value shown directly under detectedAmount, e.g. "≈ $100.00 USD". */
  fiatAmount?: string;
  /** Where a detected payment stands, e.g. waiting for the sender's transaction to confirm. */
  message?: string;
  /** Asset identity (ticker, display name, contract ID for RGB). */
  assetTicker?: string;
  assetName?: string;
  assetId?: string;
  /** Receiving account & network/layer labels. */
  accountLabel?: string;
  networkLabel?: string;
  layer?: string;
  /** Live confirmation progress (when available). */
  confirmations?: number | null;
  minConfirmations?: number | null;
}

function confirmationCopy(
  confirmations: number | null | undefined,
  target: number | null | undefined,
  isRgb: boolean,
  received: boolean,
): string | null {
  if (received) return 'Confirmed on Bitcoin';
  const req = target && target > 0 ? target : null;
  if (confirmations == null) {
    if (req) return `0 / ${req} confirmations · ${req} remaining`;
    return 'Waiting for Bitcoin confirmation';
  }
  if (req) {
    const remaining = Math.max(0, req - confirmations);
    if (remaining === 0) {
      return isRgb
        ? `${confirmations} / ${req} · Waiting for RGB validation`
        : `${confirmations} / ${req} confirmations`;
    }
    return `${confirmations} / ${req} · ${remaining} ${remaining === 1 ? 'confirmation' : 'confirmations'} left`;
  }
  return confirmations === 0 ? 'In mempool · Waiting for block' : `${confirmations} ${confirmations === 1 ? 'confirmation' : 'confirmations'}`;
}

export function ReceiveOutcomeCard({
  status,
  onRefresh,
  onActivity,
  onDone,
  hint,
  requestedAmount,
  detectedAmount,
  fiatAmount,
  message,
  assetTicker,
  assetName,
  assetId,
  accountLabel,
  networkLabel,
  layer,
  confirmations,
  minConfirmations,
}: ReceiveOutcomeCardProps) {
  const t = useAppTheme();
  const received = status === 'confirmed' || status === 'claimed';
  const pending = status === 'pending';
  const expired = status === 'expired';
  const isRgb = layer === 'rgb' || Boolean(assetId?.startsWith('rgb:'));
  const showProgress = pending || received;

  const badgeTone = received ? t.colors.success[500] : pending ? t.colors.warning[500] : t.colors.error[500];
  const badgeText = received ? 'Confirmed' : pending ? 'Pending' : expired ? 'Expired' : 'Needs checking';
  const visual = resolvePaymentVisual(accountLabel, isRgb ? 'RGB' : (networkLabel ?? layer));
  const confText = confirmationCopy(confirmations, minConfirmations, isRgb, received);

  const detailRows: Array<{ label: string; value: string }> = [];
  if (assetTicker || assetName) {
    const contract = assetId?.startsWith('rgb:') ? shortContractId(assetId) : '';
    const name = assetName && assetName !== assetTicker ? assetName : assetTicker;
    detailRows.push({
      label: 'Asset',
      value: [name, contract].filter(Boolean).join(' · '),
    });
  }
  if (accountLabel) detailRows.push({ label: 'Account', value: accountLabel });
  if (networkLabel) detailRows.push({ label: 'Network', value: networkLabel });

  const renderStep = (stepIndex: number, title: string, subtitle: string | null, state: 'done' | 'current' | 'upcoming') => {
    const isDone = state === 'done';
    const isCurrent = state === 'current';
    const circleBg = isDone
      ? t.colors.success[500] + '26'
      : isCurrent
        ? t.colors.warning[500] + '26'
        : t.colors.surface.secondary;
    const circleBorder = isCurrent ? t.colors.warning[500] : 'transparent';
    const titleColor = isDone
      ? t.colors.success[500]
      : isCurrent
        ? t.colors.text.primary
        : t.colors.text.tertiary;
    return (
      <View key={title} style={styles.stepRow}>
        <View
          style={[
            styles.stepCircle,
            { backgroundColor: circleBg, borderColor: circleBorder, borderWidth: isCurrent ? 1.5 : 0 },
          ]}
        >
          {isDone ? (
            <Ionicons name="checkmark" size={14} color={t.colors.success[500]} />
          ) : isCurrent ? (
            <View style={[styles.stepPulseDot, { backgroundColor: t.colors.warning[500] }]} />
          ) : (
            <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>
              {stepIndex}
            </Text>
          )}
        </View>
        <View style={styles.stepBody}>
          <Text style={[styles.stepTitle, { color: titleColor }]}>{title}</Text>
          {!!subtitle && (
            <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs, fontVariant: ['tabular-nums'] }}>
              {subtitle}
            </Text>
          )}
        </View>
      </View>
    );
  };

  return (
    <View
      style={[
        styles.card,
        {
          padding: t.spacing[5],
          gap: t.spacing[4],
          borderRadius: t.borderRadius['2xl'],
          backgroundColor: t.colors.surface.primary,
          borderColor: t.colors.border.light,
        },
      ]}
    >
      {/* Centered hero: protocol visual + status pill + amount + fiat */}
      <View style={styles.hero}>
        {showProgress ? (
          <FlowVisual
            kind={visual.kind}
            subNetwork={visual.subNetwork}
            state={received ? 'done' : 'active'}
            size={104}
          />
        ) : (
          <View style={[styles.alertIconWrap, { backgroundColor: badgeTone + '1A' }]}>
            <Ionicons name={expired ? 'time-outline' : 'alert-circle-outline'} size={34} color={badgeTone} />
          </View>
        )}

        <View style={[styles.statusPill, { backgroundColor: badgeTone + '1E', borderColor: badgeTone + '44' }]}>
          <View style={[styles.statusDot, { backgroundColor: badgeTone }]} />
          <Text style={[styles.statusPillText, { color: badgeTone }]}>{badgeText}</Text>
        </View>

        {showProgress && !!assetTicker && (
          <View style={[styles.assetPill, { backgroundColor: t.colors.surface.secondary, borderColor: t.colors.border.light }]}>
            <AssetIcon
              ticker={assetTicker}
              protocol={isRgb ? 'RGB' : undefined}
              size={18}
              showBadge={false}
            />
            <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.xs, fontWeight: '600' }}>
              {assetTicker}
            </Text>
          </View>
        )}

        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={[
            styles.headline,
            { color: t.colors.text.primary, fontSize: t.typography.fontSize.xl },
          ]}
        >
          {received ? 'Payment received' : pending ? 'Receiving payment' : expired ? 'Refresh your request' : 'Payment needs checking'}
        </Text>

        {!!detectedAmount && showProgress && (
          <View style={styles.amountBlock}>
            <Text
              style={[
                styles.detectedAmount,
                { color: t.colors.success[500], fontSize: t.typography.fontSize['2xl'] },
              ]}
            >
              +{detectedAmount}
            </Text>
            {!!fiatAmount && (
              <Text
                style={{
                  color: t.colors.text.secondary,
                  fontSize: t.typography.fontSize.base,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                }}
              >
                {fiatAmount}
              </Text>
            )}
          </View>
        )}

        {!received && (
          <Text style={[styles.subtitle, { color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }]}>
            {pending
              ? (message || 'Confirming. The sender does not need to pay again.')
              : expired
                ? 'Invoice expired. Create a new request.'
                : 'Check Activity before asking the sender to pay again.'}
          </Text>
        )}

        {!!requestedAmount && (
          <Text style={{ color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }}>
            Requested · {requestedAmount}
          </Text>
        )}
      </View>

      {/* Live confirmation stepper for pending / received payments */}
      {showProgress && (
        <View
          style={[
            styles.sectionBox,
            {
              padding: t.spacing[4],
              gap: t.spacing[3],
              borderRadius: t.borderRadius.xl,
              backgroundColor: t.colors.surface.secondary,
              borderColor: t.colors.border.light,
            },
          ]}
        >
          {renderStep(1, isRgb ? 'Transfer detected' : 'Payment detected', null, 'done')}
          {renderStep(
            2,
            received ? 'Verification completed' : 'Bitcoin confirmations',
            confText,
            received ? 'done' : 'current',
          )}
          {isRgb && renderStep(3, 'Available in wallet', received ? 'Ready to spend' : 'Unlocks once confirmed', received ? 'done' : 'upcoming')}
        </View>
      )}

      {/* Details summary */}
      {showProgress && detailRows.length > 0 && (
        <View
          style={[
            styles.sectionBox,
            {
              paddingHorizontal: t.spacing[4],
              paddingVertical: t.spacing[3],
              gap: t.spacing[2],
              borderRadius: t.borderRadius.xl,
              backgroundColor: t.colors.surface.secondary,
              borderColor: t.colors.border.light,
            },
          ]}
        >
          {detailRows.map(r => (
            <View key={r.label} style={styles.detailRow}>
              <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>{r.label}</Text>
              <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm, fontWeight: '600', flexShrink: 1, textAlign: 'right' }} numberOfLines={1}>
                {r.value}
              </Text>
            </View>
          ))}
        </View>
      )}

      {pending && !!hint && (
        <Text style={[styles.hintText, { color: t.colors.warning[500], fontSize: t.typography.fontSize.xs }]}>
          {hint}
        </Text>
      )}

      {pending && !hint && isRgb && (
        <Text style={[styles.hintText, { color: t.colors.text.tertiary, fontSize: t.typography.fontSize.xs }]}>
          You can close this screen. The asset appears in your wallet once it’s confirmed.
        </Text>
      )}

      {/* Actions */}
      <View style={{ gap: t.spacing[2.5] }}>
        {expired && onRefresh && <Button title="Create a fresh request" fullWidth onPress={onRefresh} />}
        {(!!onActivity || (received && !!onRefresh)) && (
          <View style={styles.secondaryRow}>
            {!!onActivity && (
              <Button title="View in Activity" variant="secondary" size="sm" style={styles.flex} onPress={onActivity} />
            )}
            {received && onRefresh && (
              <Button title="New request" variant="secondary" size="sm" style={styles.flex} onPress={onRefresh} />
            )}
          </View>
        )}
        {showProgress && !!onDone && <Button title="Done" fullWidth onPress={onDone} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    borderWidth: 1,
  },
  hero: {
    alignItems: 'center',
    gap: 10,
  },
  alertIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  assetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  headline: {
    fontWeight: '700',
    textAlign: 'center',
  },
  amountBlock: {
    alignItems: 'center',
    gap: 2,
  },
  detectedAmount: {
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  subtitle: {
    textAlign: 'center',
    lineHeight: 20,
  },
  sectionBox: {
    borderWidth: 1,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  stepBody: {
    flex: 1,
    gap: 2,
  },
  stepTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  hintText: {
    textAlign: 'center',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
});
