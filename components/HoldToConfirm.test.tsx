import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import { Gesture } from 'react-native-gesture-handler';
import { HoldToConfirm, SlideToConfirm } from './HoldToConfirm';

jest.mock('../utils/feedback', () => ({ feedback: { tap: jest.fn() } }));
jest.mock('../utils/haptics', () => ({
  haptic: { light: jest.fn(() => Promise.resolve()), medium: jest.fn(() => Promise.resolve()) },
}));

const label = 'Pay 1,010 sats';

type PanHandlers = {
  enabled: boolean;
  onStart?: () => void;
  onUpdate?: (e: { translationX: number }) => void;
  onEnd?: () => void;
  onFinalize?: () => void;
};

let latestPan: PanHandlers = { enabled: true };

function installPanSpy() {
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const handlers: PanHandlers = { enabled: true };
    latestPan = handlers;
    const chain = {
      enabled(v: boolean) {
        handlers.enabled = v;
        return chain;
      },
      activeOffsetX() {
        return chain;
      },
      failOffsetY() {
        return chain;
      },
      onStart(cb: () => void) {
        handlers.onStart = cb;
        return chain;
      },
      onUpdate(cb: (e: { translationX: number }) => void) {
        handlers.onUpdate = cb;
        return chain;
      },
      onEnd(cb: () => void) {
        handlers.onEnd = cb;
        return chain;
      },
      onFinalize(cb: () => void) {
        handlers.onFinalize = cb;
        return chain;
      },
    };
    return chain as unknown as ReturnType<typeof Gesture.Pan>;
  });
}

function measureTrack(ui: RenderResult, width = 300) {
  fireEvent(ui.getByLabelText(label), 'layout', { nativeEvent: { layout: { width, height: 58 } } });
}

function swipe(distance: number) {
  if (!latestPan.enabled) return;
  latestPan.onStart?.();
  latestPan.onUpdate?.({ translationX: distance });
  latestPan.onEnd?.();
  latestPan.onFinalize?.();
}

const activate = (element: ReturnType<RenderResult['getByLabelText']>) => {
  fireEvent(element, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
};

function alertAction(text: string) {
  return jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === text)?.onPress;
}

beforeEach(() => {
  jest.clearAllMocks();
  installPanSpy();
});
afterEach(() => jest.restoreAllMocks());

test('a tap or short swipe cannot confirm a payment', () => {
  const onConfirm = jest.fn();
  const ui = render(<SlideToConfirm label={label} onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  const control = ui.getByLabelText(label);
  expect(ui.getByText('Slide to pay 1,010 sats')).toBeTruthy();
  fireEvent.press(control);
  // maxTravel = 300 - 8 - 50 = 242; 50% < 78% threshold
  act(() => {
    swipe(120);
  });
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
});

test('sliding past the threshold confirms once and blocks re-entry while running', async () => {
  let resolvePayment: () => void = () => {};
  const onConfirm = jest.fn(() => new Promise<void>(resolve => { resolvePayment = resolve; }));
  const ui = render(<HoldToConfirm label={label} onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  const control = ui.getByLabelText(label);

  act(() => {
    swipe(242);
  });
  act(() => {
    swipe(242);
  });
  activate(control);

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(ui.getByText('Processing…')).toBeTruthy();

  await act(async () => resolvePayment());
  expect(ui.queryByText('Processing…')).toBeNull();
});

test('assistive activation asks explicitly for confirmation and handles cancellation', async () => {
  const onConfirm = jest.fn();
  const ui = render(<SlideToConfirm label={label} onConfirm={onConfirm} />);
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

test('a new quote invalidates an in-progress slide and an old dialog', async () => {
  const onConfirm = jest.fn();
  const ui = render(<SlideToConfirm label={label} confirmationKey="quote-1" onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  const control = ui.getByLabelText(label);

  // Start dragging on quote-1, then quote updates before release.
  act(() => {
    latestPan.onStart?.();
    latestPan.onUpdate?.({ translationX: 242 });
  });
  const stalePanEnd = latestPan.onEnd;
  ui.rerender(<SlideToConfirm label={label} confirmationKey="quote-2" onConfirm={onConfirm} />);
  act(() => {
    stalePanEnd?.();
  });
  expect(onConfirm).not.toHaveBeenCalled();

  // Stale alert dialog from quote-2 is invalidated on quote-3.
  activate(control);
  const staleConfirm = alertAction('Confirm');
  expect(staleConfirm).toBeDefined();
  ui.rerender(<SlideToConfirm label={label} confirmationKey="quote-3" onConfirm={onConfirm} />);
  staleConfirm?.();
  expect(onConfirm).not.toHaveBeenCalled();

  // Fresh slide on quote-3 succeeds.
  measureTrack(ui, 300);
  await act(async () => {
    swipe(242);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('loading disables confirmation and invalidates a previously opened dialog', () => {
  const onConfirm = jest.fn();
  const ui = render(<SlideToConfirm label={label} onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  activate(ui.getByLabelText(label));
  const staleConfirm = alertAction('Confirm');
  ui.rerender(<SlideToConfirm label={label} onConfirm={onConfirm} loading />);
  staleConfirm?.();
  const control = ui.getByLabelText(label);
  activate(control);
  act(() => {
    swipe(242);
  });
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(control.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
});

test('Reduce Motion keeps the slide safeguard functional without spring animations', async () => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  const onConfirm = jest.fn();
  const ui = render(<SlideToConfirm label={label} onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  await act(async () => {
    swipe(242);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

test('an unexpected payment rejection requires a status check and prevents a repeat', async () => {
  const onConfirm = jest.fn(async () => {
    throw new Error('Connection dropped');
  });
  const ui = render(<SlideToConfirm label={label} onConfirm={onConfirm} />);
  measureTrack(ui, 300);
  await act(async () => {
    swipe(242);
  });
  const locked = ui.getByLabelText('Check Activity before trying again.');
  expect(locked.props.accessibilityState.disabled).toBe(true);
  activate(locked);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(onConfirm).toHaveBeenCalledTimes(1);
});
