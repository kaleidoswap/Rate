import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useAppTheme } from '../theme/ThemeProvider';
import { isAppUnlocked, onAppLock, subscribeAppLockState } from '../services/appLockState';
import { setAppAlertHost, type AppAlertButton, type AppAlertRequest } from '../utils/appAlert';

/**
 * Draws the app's alerts, one at a time. iOS cannot present a second modal over an
 * open sheet, so there it is an overlay above every window; Android stacks modals.
 * Being above every window, it must never sit over the app lock: locking cancels what
 * is open, and an alert raised while locked waits for the unlock.
 */
export function AppAlertHost() {
  const t = useAppTheme();
  const [queue, setQueue] = useState<AppAlertRequest[]>([]);
  const unlocked = useSyncExternalStore(subscribeAppLockState, isAppUnlocked);
  const current = unlocked ? queue[0] : undefined;
  const pending = useRef(queue);
  pending.current = queue;

  useEffect(() => setAppAlertHost(request => setQueue(q => [...q, request])), []);

  useEffect(() => onAppLock(() => {
    const open = pending.current;
    setQueue([]);
    for (const request of open) {
      const cancel = request.buttons?.find(b => b.style === 'cancel');
      if (cancel) cancel.onPress?.(); else request.options?.onDismiss?.();
    }
  }), []);

  const close = (button?: AppAlertButton) => {
    if (!isAppUnlocked()) return;
    setQueue(q => q.slice(1));
    if (button) button.onPress?.(); else current?.options?.onDismiss?.();
  };
  const buttons = current?.buttons?.length ? current.buttons : [{ text: 'OK' }];
  const cancel = buttons.find(b => b.style === 'cancel');
  const dismiss = () => {
    if (cancel) close(cancel);
    else if (current?.options?.cancelable) close();
  };

  useEffect(() => {
    if (!current || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { dismiss(); return true; });
    return () => sub.remove();
  });

  if (!current) return null;
  const row = buttons.length === 2;
  const body = (
    <View style={[styles.fill, { backgroundColor: t.colors.background.backdrop, padding: t.spacing[6] }]} accessibilityViewIsModal>
      <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={dismiss} accessible={false} />
      <View accessibilityRole="alert" style={[styles.card, {
        backgroundColor: t.colors.surface.primary, borderColor: t.colors.border.light, borderRadius: t.borderRadius.xl,
        padding: t.spacing[5], gap: t.spacing[2],
      }]}>
        <Text accessibilityRole="header" style={{ color: t.colors.text.primary, fontSize: t.typography.fontSize.lg, fontWeight: '700' }}>{current.title}</Text>
        {!!current.message && <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm, lineHeight: 20 }}>{current.message}</Text>}
        <View style={{ flexDirection: row ? 'row' : 'column', gap: t.spacing[2], marginTop: t.spacing[3] }}>
          {buttons.map((b, i) => {
            const danger = b.style === 'destructive';
            const main = !danger && b.style !== 'cancel' && (buttons.length === 1 || i === buttons.length - 1);
            return (
              <TouchableOpacity key={`${b.text}-${i}`} accessibilityRole="button" activeOpacity={0.8} onPress={() => close(b)}
                style={[styles.button, row && styles.half, {
                  borderRadius: t.borderRadius.full, paddingHorizontal: t.spacing[4],
                  backgroundColor: main ? t.colors.primary[500] : danger ? `${t.colors.error[500]}22` : t.colors.surface.elevated,
                }]}>
                <Text style={{ textAlign: 'center', fontSize: t.typography.fontSize.sm, fontWeight: '600',
                  color: main ? t.colors.text.inverse : danger ? t.colors.error[500] : t.colors.text.primary }}>{b.text ?? 'OK'}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
  if (Platform.OS === 'ios') return <FullWindowOverlay>{body}</FullWindowOverlay>;
  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>{body}</Modal>;
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 420, borderWidth: StyleSheet.hairlineWidth },
  button: { minHeight: 48, justifyContent: 'center', paddingVertical: 8 },
  half: { flex: 1 },
});
