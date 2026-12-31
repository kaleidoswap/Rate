import React, { useState } from 'react';
import { Clipboard, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeProvider';
import { DropdownMenu } from '../ui/overlays';

/** iOS drops an alert or share sheet opened while the menu's own modal is still closing. */
const AFTER_CLOSE_MS = 350;

/** The less common actions on an unresolved payment. Removing its record waits until checks can no longer settle it. */
export function PaymentRecordMenu({ text, removable, onShare, onRemove }: {
  text: string; removable: boolean; onShare: () => void; onRemove: () => void;
}) {
  const t = useAppTheme();
  const [open, setOpen] = useState(false);
  const later = (action: () => void) => () => { setTimeout(action, AFTER_CLOSE_MS); };
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Payment options" hitSlop={8} onPress={() => setOpen(true)}
      style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="ellipsis-horizontal" size={22} color={t.colors.text.primary} />
    </TouchableOpacity>
    <DropdownMenu visible={open} onClose={() => setOpen(false)} title="Payment options" items={[
      { id: 'copy', label: 'Copy details', onPress: () => Clipboard.setString(text) },
      { id: 'share', label: 'Share details', onPress: later(onShare) },
      { id: 'remove', label: removable ? 'Remove from Activity' : 'Remove from Activity (available when checks end)', disabled: !removable, destructive: true, onPress: later(onRemove) },
    ]} />
  </>;
}
