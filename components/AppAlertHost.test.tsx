import React from 'react';
import { Alert as SystemAlert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppAlertHost } from './AppAlertHost';
import { setAppUnlocked } from '../services/appLockState';
import { Alert } from '../utils/appAlert';

beforeEach(() => act(() => setAppUnlocked(true)));

jest.mock('react-native-screens', () => ({ FullWindowOverlay: ({ children }: any) => children }));

it('shows alerts one at a time and runs the pressed button', () => {
  const remove = jest.fn(); const view = render(<AppAlertHost />);
  act(() => {
    Alert.alert('Remove wallet?', 'This cannot be undone.', [{ text: 'Keep', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: remove }]);
    Alert.alert('Second');
  });
  expect(view.getByText('This cannot be undone.')).toBeTruthy();
  expect(view.queryByText('Second')).toBeNull();
  fireEvent.press(view.getByText('Remove'));
  expect(remove).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByText('OK'));
  expect(view.queryByText('Second')).toBeNull();
});

it('falls back to the system alert when the app is not mounted', () => {
  const spy = jest.spyOn(SystemAlert, 'alert').mockImplementation(() => undefined);
  const view = render(<AppAlertHost />); view.unmount();
  Alert.alert('Title', 'Message');
  expect(spy).toHaveBeenCalledWith('Title', 'Message');
});

it('never shows over the app lock: locking cancels an open alert, and a new one waits', () => {
  const remove = jest.fn(); const keep = jest.fn(); const view = render(<AppAlertHost />);
  act(() => Alert.alert('Remove wallet?', undefined, [{ text: 'Keep', style: 'cancel', onPress: keep }, { text: 'Remove', style: 'destructive', onPress: remove }]));
  act(() => setAppUnlocked(false));
  expect(view.queryByText('Remove')).toBeNull();
  expect(keep).toHaveBeenCalledTimes(1);
  act(() => Alert.alert('Later'));
  expect(view.queryByText('Later')).toBeNull();
  act(() => setAppUnlocked(true));
  expect(view.queryByText('Remove wallet?')).toBeNull();
  expect(view.getByText('Later')).toBeTruthy();
  expect(remove).not.toHaveBeenCalled();
});
