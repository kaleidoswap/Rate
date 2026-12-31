import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Alert } from '../utils/appAlert';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useAppTheme } from '../theme/ThemeProvider';
import SecurityService from '../services/SecurityService';
import { isSeedBackedUp, markSeedBackedUp } from '../utils/seedBackup';
import { BackupWordCheck, backupWordsMatch } from './BackupWordCheck';
import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { RevealMnemonicModal } from './RevealMnemonicModal';
import { Sheet } from './Sheet';

const NO_ANSWERS = ['', '', ''];
/** iOS can't present a modal while another is still closing. */
const MODAL_SWAP_MS = 400;

/** Stays on the wallet screen while it holds funds and its recovery phrase was never saved. Mount with key={walletId}. */
export function BackupReminder({ walletId }: { walletId: number }) {
  const t = useAppTheme();
  // Unknown reads as backed up: a storage error must not raise a false alarm.
  const [backedUp, setBackedUp] = useState(true);
  const [phrase, setPhrase] = useState<string | null>(null);
  const [step, setStep] = useState<'phrase' | 'check' | null>(null);
  const [answers, setAnswers] = useState(NO_ANSWERS);
  const opening = useRef(false);
  const swap = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useFocusEffect(useCallback(() => {
    let active = true;
    isSeedBackedUp(walletId).then(done => { if (active) setBackedUp(done); }, () => {});
    return () => { active = false; clearTimeout(swap.current); };
  }, [walletId]));

  const close = () => { clearTimeout(swap.current); setStep(null); setPhrase(null); setAnswers(NO_ANSWERS); };
  const swapTo = (next: 'phrase' | 'check') => { setStep(null); swap.current = setTimeout(() => setStep(next), MODAL_SWAP_MS); };

  const start = async () => {
    if (opening.current) return;
    opening.current = true;
    try {
      const mnemonic = await SecurityService.getInstance().revealMnemonic(walletId);
      if (mnemonic === null) return; // the user cancelled authentication
      if (!mnemonic) { Alert.alert('Unavailable', 'No recovery phrase is stored for this wallet on this device.'); return; }
      setAnswers(NO_ANSWERS); setPhrase(mnemonic); setStep('phrase');
    } catch (e) {
      Alert.alert('Security required', e instanceof Error ? e.message : 'Could not authenticate this device.');
    } finally { opening.current = false; }
  };

  const matches = !!phrase && backupWordsMatch(phrase, answers);
  const finish = async () => {
    if (!matches) return;
    try { await markSeedBackedUp(walletId); setBackedUp(true); close(); }
    catch { Alert.alert('Could not save', 'Your words are correct, but this could not be recorded. Try again.'); }
  };

  if (backedUp) return null;
  return <>
    <PressableScale accessibilityRole="button" accessibilityLabel="Your funds aren’t backed up. Back up now" onPress={() => void start()}
      style={{ flexDirection: 'row', gap: t.spacing[3], marginBottom: t.spacing[4], padding: t.spacing[4], borderRadius: t.borderRadius.lg, borderWidth: 1, borderColor: t.colors.warning[500], backgroundColor: t.colors.surface.primary }}>
      <Ionicons name="shield-outline" size={22} color={t.colors.warning[500]} />
      <View style={{ flex: 1, gap: t.spacing[1] }}>
        <Text style={{ color: t.colors.warning[500], fontSize: t.typography.fontSize.base, fontWeight: '600' }}>Your funds aren’t backed up</Text>
        <Text style={{ color: t.colors.text.secondary, fontSize: t.typography.fontSize.sm }}>If you lose this phone, you need your recovery phrase to restore them.</Text>
        <Text style={{ color: t.colors.primary[500], fontSize: t.typography.fontSize.sm, fontWeight: '600', marginTop: t.spacing[1] }}>Back up now</Text>
      </View>
    </PressableScale>
    <RevealMnemonicModal visible={step === 'phrase'} mnemonic={phrase} onClose={() => swapTo('check')} />
    <Sheet visible={step === 'check'} onClose={() => { if (step === 'check') close(); }} title="Check your backup"
      footer={<Button title="Finish backup" fullWidth disabled={!matches} onPress={() => void finish()} />}>
      <View style={{ gap: t.spacing[3], paddingBottom: t.spacing[3] }}>
        <BackupWordCheck answers={answers} onChange={setAnswers} />
        {!matches && answers.every(a => a.trim()) && <Text accessibilityLiveRegion="polite" style={{ color: t.colors.warning[500], fontSize: t.typography.fontSize.sm }}>The words do not match yet. Check your saved copy.</Text>}
        <Button title="Show the phrase again" variant="ghost" onPress={() => swapTo('phrase')} />
      </View>
    </Sheet>
  </>;
}
