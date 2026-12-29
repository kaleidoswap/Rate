import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Clipboard } from 'react-native';
import { ReceiveRequestActions } from './ReceiveRequestActions';
jest.mock('../../utils/feedback', () => ({ feedback: { select: jest.fn() } }));
const share = jest.fn();
beforeEach(() => {
  (require('react-native') as any).useWindowDimensions = () => ({ width: 390, height: 844, fontScale: 1, scale: 3 });
  jest.useFakeTimers(); jest.clearAllMocks();
  (require('react-native') as any).Share = { share };
  share.mockResolvedValue({ action: 'sharedAction' });
  (Clipboard.setString as jest.Mock).mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());
test('copies and shares exactly the current request, resetting feedback on method changes', async () => {
  const screen = render(<ReceiveRequestActions value="bitcoin:first" />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Copy Payment request')); });
  expect(Clipboard.setString).toHaveBeenCalledWith('bitcoin:first');
  expect(screen.getByText('Copied')).toBeTruthy();
  screen.rerender(<ReceiveRequestActions value="spark:second" label="Spark" />);
  expect(screen.queryByText('Copied')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('Share Spark')); });
  expect(share).toHaveBeenCalledWith({ message: 'spark:second', title: 'Spark' });
});
test('copy failure leaves a recoverable error and does not claim success', async () => {
  (Clipboard.setString as jest.Mock).mockRejectedValueOnce(new Error('clipboard unavailable'));
  const screen = render(<ReceiveRequestActions value="request" />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Copy Payment request')); });
  expect(screen.getByText(/Could not copy/)).toBeTruthy();
  expect(screen.queryByText('Copied')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('Copy Payment request')); });
  expect(screen.queryByText(/Could not copy/)).toBeNull();
  expect(screen.getByText('Copied')).toBeTruthy();
});
test('late copy completion cannot label a different request as copied', async () => {
  let complete!: () => void;
  (Clipboard.setString as jest.Mock).mockReturnValueOnce(new Promise<void>(resolve => { complete = resolve; }));
  const screen = render(<ReceiveRequestActions value="old" />);
  fireEvent.press(screen.getByLabelText('Copy Payment request'));
  screen.rerender(<ReceiveRequestActions value="new" />);
  await act(async () => { complete(); });
  expect(screen.queryByText('Copied')).toBeNull();
});
test('share failure is visible and full addresses are available on demand', async () => {
  share.mockRejectedValueOnce(new Error('sharing unavailable'));
  const value = 'spark:' + 'a'.repeat(80);
  const screen = render(<ReceiveRequestActions value={value} label="Spark" showValue />);
  expect(screen.queryByText(value)).toBeNull();
  fireEvent.press(screen.getByLabelText('Show full Spark'));
  expect(screen.getByText(value)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Share Spark')); });
  expect(screen.getByText(/Could not share/)).toBeTruthy();
});
test('shares an RGB invoice with its asset and route and copies the raw invoice', async () => {
  const ui = render(<ReceiveRequestActions value="rgb:invoice" summary="USDT · RGB on-chain" />);
  await act(async () => { fireEvent.press(ui.getByText('Share')); });
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: 'USDT · RGB on-chain\nrgb:invoice' }));
  await act(async () => { fireEvent.press(ui.getByText('Copy')); });
  expect(Clipboard.setString).toHaveBeenCalledWith('rgb:invoice');
});
test('splits into the request details and a Share/Copy bar', () => {
  const details = render(<ReceiveRequestActions value="bitcoin:first" part="details" />);
  expect(details.queryByLabelText('Tap to copy Payment request')).toBeNull();
  fireEvent.press(details.getByLabelText('Show full Payment request')); // the address opens to be checked
  expect(details.getByLabelText('Hide full Payment request')).toBeTruthy();
  expect(details.queryByLabelText('Share Payment request')).toBeNull();
  const bar = render(<ReceiveRequestActions value="bitcoin:first" part="buttons" />);
  expect(bar.getByLabelText('Share Payment request')).toBeTruthy();
  expect(bar.getByLabelText('Copy Payment request')).toBeTruthy();
  expect(bar.queryByLabelText('Tap to copy Payment request')).toBeNull();
});
