import React from 'react';
import { Text, View } from 'react-native';
import { useAppTheme } from '../../theme/ThemeProvider';
import type { MakerV2SwapRecord } from '../../services/makerV2';
import { makerSwapProgress, makerSwapToPay } from '../../utils/maker-swap-progress';
import { CopyButton } from '../CopyButton';

const sats = (n: number) => n.toLocaleString('en-US');

/** What a swap moves: "26,160 sats on-chain → 25,000 sats over Lightning". */
export function makerSwapSummary(swap: MakerV2SwapRecord, lightningSats?: number | null): string {
  if (swap.kind === 'reverse') return `${sats(swap.invoiceAmount)} sats over Lightning → ${sats(swap.onchainAmount)} sats on-chain`;
  return `${sats(swap.expectedAmount)} sats on-chain → ${lightningSats ? `${sats(lightningSats)} sats over ` : ''}Lightning`;
}

/** The wallet's maker swaps and where each one is. Renders nothing without any. */
export function MakerSwapList({ swaps, lightningSatsOf }: { swaps: MakerV2SwapRecord[]; lightningSatsOf: (swap: MakerV2SwapRecord) => number | null }) {
  const t = useAppTheme();
  if (!swaps.length) return null;
  const small = { color: t.colors.text.secondary, fontSize: t.typography.fontSize.xs };
  return (
    <View style={{ marginTop: t.spacing[5], gap: t.spacing[2] }}>
      <Text accessibilityRole="header" style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>Your swaps</Text>
      {swaps.map(swap => {
        const { label, detail, tone } = makerSwapProgress(swap);
        const color = tone === 'done' ? t.colors.success[500] : tone === 'attention' ? t.colors.warning[500] : t.colors.primary[500];
        const txid = swap.kind === 'reverse' ? swap.claimTxid : swap.refundTxid ?? swap.txid;
        const toPay = makerSwapToPay(swap, Date.now());
        return (
          <View key={swap.id} style={{ gap: t.spacing[1], padding: t.spacing[4], borderRadius: t.borderRadius['2xl'], backgroundColor: t.colors.surface.primary }}>
            <Text accessibilityLiveRegion="polite" style={{ color, fontSize: t.typography.fontSize.base }}>{label}</Text>
            <Text style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.sm }}>{makerSwapSummary(swap, lightningSatsOf(swap))}</Text>
            {!!detail && <Text style={small}>{detail}</Text>}
            {!!swap.settleError && tone !== 'done' && <Text accessibilityRole="alert" style={{ ...small, color: t.colors.warning[500] }}>{swap.settleError}</Text>}
            {!!toPay && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
                <Text style={small}>{swap.kind === 'reverse' ? 'Copy the invoice to pay' : `Send exactly ${sats(swap.expectedAmount)} sats`}</Text>
                <CopyButton value={toPay} />
              </View>
            )}
            {!!txid && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
                <Text style={small}>Transaction {txid.slice(0, 12)}…</Text>
                <CopyButton value={txid} />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
