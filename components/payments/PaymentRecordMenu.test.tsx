import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { PaymentRecordMenu } from './PaymentRecordMenu';

it.each([[false, 0], [true, 1]])('removal follows whether checks have ended (%s)', async (removable, calls) => {
  jest.useFakeTimers();
  const onRemove = jest.fn();
  const ui = render(<PaymentRecordMenu text="receipt" removable={removable} onShare={jest.fn()} onRemove={onRemove} />);
  fireEvent.press(ui.getAllByLabelText('Payment options')[0]);
  fireEvent.press(ui.getByText(/^Remove from Activity/));
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(onRemove).toHaveBeenCalledTimes(calls);
  jest.useRealTimers();
});
