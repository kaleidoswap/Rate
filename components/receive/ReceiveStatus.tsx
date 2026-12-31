import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import type { DepositDetectionStatus } from '../../hooks/useDepositDetection';

export type ReceiveStatusValue = 'idle' | 'generating' | DepositDetectionStatus;
export function ReceiveStatus({ visible, status, message, hint, amountLabel, requestedLabel, requestOnly = false }: {
  visible: boolean; status: ReceiveStatusValue; message?: string;
  /** What arrived, e.g. "100 USDT", once the watcher knows it. */
  amountLabel?: string;
  /** What was asked for, e.g. "30 USDT". */
  requestedLabel?: string;
  /** What the user must do while waiting, e.g. keep the app open. */
  hint?: string;
  requestOnly?: boolean;
}) {
  const t = useAppTheme();
  if (!visible) return null;
  const problem = status === 'failed' || status === 'expired';
  const received = status === 'confirmed' || status === 'claimed';
  const busy = status === 'pending' || status === 'generating';
  const title = received ? (amountLabel ? `${amountLabel} received` : 'Payment received')
    : status === 'pending' ? (amountLabel ? `${amountLabel} incoming · confirming` : 'Payment detected · confirming')
    : status === 'generating' ? 'Preparing your request' : status === 'expired' ? 'Request expired'
    : status === 'failed' ? 'Could not confirm payment' : requestedLabel ? `Waiting for ${requestedLabel}` : requestOnly ? 'Waiting for a transfer' : 'Waiting for payment';
  const guidance = message || (status === 'pending' ? 'The sender does not need to pay again.' : requestOnly && !hint ? 'No transfer detected yet. Share this request with the sender.' : undefined);
  const color = problem ? t.colors.warning[500] : received ? t.colors.success[500] : t.colors.text.secondary;
  return <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', gap: t.spacing[2], paddingVertical: t.spacing[3] }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing[2] }}>
      {/* The QR card already spins while the request is prepared. */}
      {status === 'generating' ? null : busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={received ? 'checkmark-circle' : problem ? 'alert-circle-outline' : 'time-outline'} size={18} color={color} />}
      <Text style={{ color, fontSize: t.typography.fontSize.sm }}>{title}</Text>
    </View>
    {!!hint && !received && !problem && <Text style={{ color: t.colors.warning[500], textAlign: 'center', fontSize: t.typography.fontSize.xs }}>{hint}</Text>}
    {!!guidance && (problem || status === 'pending' || (requestOnly && !received && !busy)) && <Text style={{ color: t.colors.text.secondary, textAlign: 'center', fontSize: t.typography.fontSize.sm }}>{guidance}</Text>}
  </View>;
}
