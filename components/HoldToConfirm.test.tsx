import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import { Gesture } from 'react-native-gesture-handler';
import { HOLD_MS, HoldToConfirm } from './HoldToConfirm';

jest.mock('../utils/feedback', () => ({ feedback: { tap: jest.fn() } }));
jest.mock('../utils/haptics', () => ({
  haptic: { light: jest.fn(() => Promise.resolve()), medium: jest.fn(() => Promise.resolve()) },
}));

const label = 'Pay 1,010 sats';

type HoldHandlers = { enabled: boolean; onBegin?: () => void; onStart?: () => void; onFinalize?: () => void; onTouchesUp?: () => void };

let latestHold: HoldHandlers = { enabled: true };

function installHoldSpy() {
  jest.spyOn(Gesture, 'LongPress').mockImplementation(() => {
    const handlers: HoldHandlers = { enabled: true };
    latestHold = handlers;
    const chain = {
      enabled(v: boolean) { handlers.enabled = v; return chain; },
      minDuration(ms: number) { expect(ms).toBe(HOLD_MS); return chain; },
      maxDistance() { return chain; },
      onBegin(cb: () => void) { handlers.onBegin = cb; return chain; },
      onStart(cb: () => void) { handlers.onStart = cb; return chain; },
      onTouchesUp(cb: () => void) { handlers.onTouchesUp = cb; return chain; },
      onTouchesCancelled() { return chain; },
      onFinalize(cb: () => void) { handlers.onFinalize = cb; return chain; },
    };
    return chain as unknown as ReturnType<typeof Gesture.LongPress>;
  });
}

/** A press: `full` holds until the gesture activates, otherwise the finger lifts early. */
function press(full: boolean) {
  if (!latestHold.enabled) return;
  latestHold.onBegin?.();
  if (full) latestHold.onStart?.();
  latestHold.onFinalize?.();
}

const activate = (element: ReturnType<RenderResult['getByLabelText']>) => {
  fireEvent(element, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
};

function alertAction(text: string) {
  return jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === text)?.onPress;
}

beforeEach(() => {
  jest.clearAllMocks();
  installHoldSpy();
});
afterEach(() => jest.restoreAllMocks());

test('a tap or a short hold cannot confirm a payment', () => {
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  const control = ui.getByLabelText(label);
  expect(ui.getByText('Hold to pay 1,010 sats')).toBeTruthy();
  fireEvent.press(control);
  act(() => {
    press(false);
  });
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
});

test('lifting the finger empties the button even when the gesture is never finalized', () => {
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  act(() => { latestHold.onBegin?.(); });
  expect(ui.getAllByText('Keep holding').length).toBeGreaterThan(0);
  act(() => { latestHold.onTouchesUp?.(); });
  expect(ui.queryByText('Keep holding')).toBeNull();
  act(() => { latestHold.onStart?.(); });
  expect(onConfirm).not.toHaveBeenCalled();
});

test('holding until full confirms once and blocks re-entry while running', async () => {
  let resolvePayment: () => void = () => {};
  const onConfirm = jest.fn(() => new Promise<void>(resolve => { resolvePayment = resolve; }));
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  const control = ui.getByLabelText(label);

  act(() => {
    press(true);
  });
  act(() => {
    press(true);
  });
  activate(control);

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(ui.getAllByText('Processing…').length).toBeGreaterThan(0);

  await act(async () => resolvePayment());
  expect(ui.queryByText('Processing…')).toBeNull();
});

test('assistive activation asks explicitly for confirmation and handles cancellation', async () => {
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  fireEvent(ui.getByLabelText(label), 'accessibilityTap');
  activate(ui.getByLabelText(label));
  expect(Alert.alert).toHaveBeenCalledWith(
    'Confirm transaction',
    label,
    expect.any(Array),
    expect.any(Object),
  );
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();

  const cancelledConfirm = alertAction('Confirm');
  alertAction('Cancel')?.();
  cancelledConfirm?.();
  expect(onConfirm).not.toHaveBeenCalled();

  activate(ui.getByLabelText(label));
  const confirm = alertAction('Confirm');
  await act(async () => {
    confirm?.();
    confirm?.();
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('a new quote invalidates an in-progress hold and an old dialog', async () => {
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} confirmationKey="quote-1" onConfirm={onConfirm} />);
  const control = ui.getByLabelText(label);

  // Start holding on quote-1, then the quote updates before it fills.
  act(() => {
    latestHold.onBegin?.();
  });
  expect(ui.getAllByText('Keep holding').length).toBeGreaterThan(0);
  const staleStart = latestHold.onStart;
  ui.rerender(<HoldToConfirm label={label} confirmationKey="quote-2" onConfirm={onConfirm} />);
  act(() => {
    staleStart?.();
  });
  expect(onConfirm).not.toHaveBeenCalled();

  // Stale alert dialog from quote-2 is invalidated on quote-3.
  activate(control);
  const staleConfirm = alertAction('Confirm');
  expect(staleConfirm).toBeDefined();
  ui.rerender(<HoldToConfirm label={label} confirmationKey="quote-3" onConfirm={onConfirm} />);
  staleConfirm?.();
  expect(onConfirm).not.toHaveBeenCalled();

  // A fresh hold on quote-3 succeeds.
  await act(async () => {
    press(true);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('loading disables confirmation and invalidates a previously opened dialog', () => {
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  activate(ui.getByLabelText(label));
  const staleConfirm = alertAction('Confirm');
  ui.rerender(<HoldToConfirm label={label} onConfirm={onConfirm} loading />);
  staleConfirm?.();
  const control = ui.getByLabelText(label);
  activate(control);
  act(() => {
    press(true);
  });
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(control.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
});

test('Reduce Motion keeps the hold safeguard', async () => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  const onConfirm = jest.fn();
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  await act(async () => {
    press(true);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('an unexpected payment rejection requires a status check and prevents a repeat', async () => {
  const onConfirm = jest.fn(async () => {
    throw new Error('Connection dropped');
  });
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  await act(async () => {
    press(true);
  });
  const locked = ui.getByLabelText('Check Activity before trying again.');
  expect(locked.props.accessibilityState.disabled).toBe(true);
  activate(locked);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(onConfirm).toHaveBeenCalledTimes(1);
});
