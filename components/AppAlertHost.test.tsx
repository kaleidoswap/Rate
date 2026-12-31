import React from 'react';
import { Alert as SystemAlert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppAlertHost } from './AppAlertHost';
import { Alert } from '../utils/appAlert';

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
