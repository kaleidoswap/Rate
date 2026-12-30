import React, { useEffect, useRef, useState } from 'react';
import { Clipboard, Share, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { PaymentNetworkLabel } from '../payments/PaymentNetworkLabel';
import { PressableScale } from '../PressableScale';
import { AddressChunks, AddressGroups } from './AddressChunks';
import { feedback } from '../../utils/feedback';

/** Copy/share feedback belongs to the exact request, never to another method. */
export function ReceiveRequestActions({
  value,
  label = 'Payment request',
  showValue = false,
  showNetworkLabel = true,
  network,
  summary,
  part = 'all',
}: {
  value: string;
  label?: string;
  showValue?: boolean;
  showNetworkLabel?: boolean;
  network?: string;
  summary?: string;
  /** `details` and `buttons` split the request from its Share/Copy bar, for a bar pinned under the scroll. */
  part?: 'all' | 'details' | 'buttons';
}) {
  const t = useAppTheme();
  const { fontScale } = useWindowDimensions();
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    generation.current++;
    setCopied(false);
    setExpanded(false);
    setError('');
    return () => {
      generation.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value]);

  const copy = async () => {
    const current = generation.current;
    try {
      await Clipboard.setString(value);
      if (current !== generation.current) return;
      feedback.select();
      setError('');
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      if (current === generation.current) setError('Could not copy. Try again or share the request.');
    }
  };

  const share = async () => {
    const current = generation.current;
    try {
      await Share.share({ message: summary ? `${summary}\n${value}` : value, title: label });
      if (current === generation.current) setError('');
    } catch {
      if (current === generation.current) setError('Could not share. Try again or copy the request.');
    }
  };

  const details = part !== 'buttons';
  const buttons = part !== 'details';
  const ink = t.colors.text.inverse;
  // Full-width pill so long invoices/addresses use horizontal space cleanly.
  const addressBox = {
    width: '100%' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: t.spacing[2],
    paddingHorizontal: t.spacing[3.5],
    paddingVertical: t.spacing[2.5],
    borderRadius: t.borderRadius.lg,
    backgroundColor: t.colors.surface.primary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.colors.border.light,
  };
  const button = {
    minHeight: 50,
    borderRadius: t.borderRadius.full,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: t.spacing[2],
    paddingHorizontal: t.spacing[5],
    paddingVertical: t.spacing[3],
  };

  return (
    <View style={{ width: '100%', gap: t.spacing[3], paddingTop: buttons && !details ? 0 : t.spacing[2] }}>
      {details && showNetworkLabel && <PaymentNetworkLabel request={value} network={network} />}

      {details && showValue && (
        <View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${expanded ? 'Hide' : 'Show'} full ${label}`}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(v => !v)}
            style={{
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: t.spacing[2],
              paddingHorizontal: t.spacing[3.5],
              borderRadius: t.borderRadius.full,
              backgroundColor: t.colors.surface.primary,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.colors.border.light,
            }}
          >
            <View style={{ flex: 1 }}>
              <AddressChunks value={value} head={18} tail={14} />
            </View>
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={t.colors.text.secondary}
            />
          </TouchableOpacity>
          {expanded && (
            <Text
              selectable
              style={{
                color: t.colors.text.primary,
                fontSize: t.typography.fontSize.xs,
                fontFamily: t.typography.fontFamily.mono,
                marginTop: t.spacing[2],
                paddingHorizontal: t.spacing[2],
              }}
            >
              {value}
            </Text>
          )}
        </View>
      )}

      {details && !buttons && !showValue && !!value && (
        // The pinned bar copies; here the address is checked: one line, or all of it on tap.
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`${expanded ? 'Hide' : 'Show'} full ${label}`}
          accessibilityState={{ expanded }}
          activeOpacity={0.7}
          onPress={() => setExpanded(v => !v)}
          hitSlop={{ top: 8, bottom: 8 }}
          // Closed it is a caption under the code; it gets a full-width frame once opened.
          style={expanded ? addressBox : { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: t.spacing[1.5], paddingVertical: t.spacing[1] }}
        >
          <View style={expanded ? { flex: 1, minWidth: 0 } : undefined}>
            <AddressGroups value={value} collapsed={!expanded} />
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={t.colors.text.tertiary} />
        </TouchableOpacity>
      )}

      {details && buttons && !showValue && !!value && (
        <View style={{ width: '100%' }}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${expanded ? 'Hide' : 'Show'} full ${label}`}
            accessibilityState={{ expanded }}
            activeOpacity={0.75}
            onPress={() => setExpanded(v => !v)}
            style={addressBox}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              {expanded ? (
                <Text
                  selectable
                  style={{
                    color: t.colors.text.primary,
                    fontSize: t.typography.fontSize.xs,
                    fontFamily: t.typography.fontFamily.mono,
                    lineHeight: 18,
                  }}
                >
                  {value}
                </Text>
              ) : (
                <AddressChunks value={value} head={14} tail={10} />
              )}
            </View>
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={t.colors.text.tertiary}
            />
          </TouchableOpacity>
        </View>
      )}

      {buttons && <View style={{ flexDirection: fontScale > 1.3 ? 'column' : 'row', gap: t.spacing[2.5] }}>
        {/* Share is the primary: the code is meant to be shown, not pasted. */}
        <PressableScale
          scaleTo={0.97}
          accessibilityRole="button"
          accessibilityLabel={`Share ${label}`}
          disabled={!value}
          onPress={() => void share()}
          style={[
            button,
            { flex: 1, backgroundColor: t.colors.primary[500], opacity: value ? 1 : 0.5 },
          ]}
        >
          <Ionicons name="share-outline" size={18} color={ink} />
          <Text style={{ color: ink, fontWeight: '700' }}>Share</Text>
        </PressableScale>
        <PressableScale
          scaleTo={0.97}
          accessibilityRole="button"
          accessibilityLabel={`Copy ${label}`}
          disabled={!value}
          onPress={() => void copy()}
          style={[
            button,
            {
              backgroundColor: t.colors.surface.elevated,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.colors.border.light,
              opacity: value ? 1 : 0.5,
            },
          ]}
        >
          <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={18} color={t.colors.text.primary} />
          <Text style={{ color: t.colors.text.primary, fontWeight: '600' }}>
            {copied ? 'Copied' : 'Copy'}
          </Text>
        </PressableScale>
      </View>}

      {!!error && (
        <Text accessibilityRole="alert" style={{ color: t.colors.warning[500] }}>
          {error}
        </Text>
      )}
    </View>
  );
}
