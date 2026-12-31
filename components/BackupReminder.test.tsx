import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BackupReminder } from './BackupReminder';

const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima';
const mockReveal = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: (fn: any) => require('react').useEffect(fn, [fn]) }));
jest.mock('../services/SecurityService', () => ({ __esModule: true, default: { getInstance: () => ({ revealMnemonic: (...a: any[]) => mockReveal(...a) }) } }));
jest.mock('./RevealMnemonicModal', () => ({
  RevealMnemonicModal: ({ visible, onClose }: any) => visible
    ? require('react').createElement(require('react-native').Text, { onPress: onClose }, 'Phrase shown') : null,
}));
jest.mock('./Sheet', () => ({
  Sheet: ({ visible, children, footer }: any) => visible ? require('react').createElement(require('react-native').View, {}, children, footer) : null,
}));

const reminder = 'Your funds aren’t backed up';
beforeEach(async () => { await AsyncStorage.clear(); mockReveal.mockReset().mockResolvedValue(words); });
afterEach(() => { jest.useRealTimers(); });
const settle = () => act(async () => {});

it('stays until the saved words are checked, then records it for this wallet', async () => {
  jest.useFakeTimers();
  const ui = render(<BackupReminder walletId={7} />);
  await settle();
  fireEvent.press(ui.getByText(reminder));
  await settle();
  expect(mockReveal).toHaveBeenCalledWith(7);
  fireEvent.press(ui.getByText('Phrase shown'));
  await act(async () => { jest.advanceTimersByTime(500); });
  // Seeing the phrase is not enough.
  expect(await AsyncStorage.getItem('rate:seed-backed-up:7')).toBeNull();
  fireEvent.changeText(ui.getByLabelText('Word 3'), 'charlie');
  fireEvent.changeText(ui.getByLabelText('Word 7'), 'golf');
  fireEvent.changeText(ui.getByLabelText('Word 11'), 'wrong');
  fireEvent.press(ui.getByText('Finish backup'));
  await settle();
  expect(await AsyncStorage.getItem('rate:seed-backed-up:7')).toBeNull();
  fireEvent.changeText(ui.getByLabelText('Word 11'), 'kilo');
  fireEvent.press(ui.getByText('Finish backup'));
  await settle();
  expect(await AsyncStorage.getItem('rate:seed-backed-up:7')).toBe('1');
  expect(ui.queryByText(reminder)).toBeNull();
});
it('is absent for a wallet already backed up', async () => {
  await AsyncStorage.setItem('rate:seed-backed-up:7', '1');
  const ui = render(<BackupReminder walletId={7} />);
  await settle();
  expect(ui.queryByText(reminder)).toBeNull();
});
it('keeps the reminder when authentication is cancelled', async () => {
  mockReveal.mockResolvedValue(null);
  const ui = render(<BackupReminder walletId={7} />);
  await settle();
  fireEvent.press(ui.getByText(reminder));
  await settle();
  expect(ui.queryByText('Phrase shown')).toBeNull();
  expect(ui.getByText(reminder)).toBeTruthy();
});
