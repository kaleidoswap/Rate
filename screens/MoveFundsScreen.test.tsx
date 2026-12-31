import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import MoveFundsScreen from './MoveFundsScreen';

jest.mock('../components/Sheet', () => { const { View, Text } = require('react-native'); return { Sheet: ({ visible, title, children }: any) => (visible ? <View>{title ? <Text>{title}</Text> : null}{children}</View> : null) }; });
jest.mock('../components/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('../components/HoldToConfirm', () => { const { Text } = require('react-native'); return { HoldToConfirm: ({ label, onConfirm }: any) => <Text onPress={onConfirm}>{`Hold to ${label.toLowerCase()}`}</Text> }; });
jest.mock('../services/kaleidoPay/connect', () => ({ usePayAccounts: jest.fn() }));
jest.mock('../store/hooks', () => ({ useAppSelector: () => 7 }));
const mock = { accounts: jest.fn(), estimate: jest.fn(), max: jest.fn(), quote: jest.fn(), start: jest.fn(), moves: jest.fn(), follow: jest.fn() };
jest.mock('../services/moveFunds', () => {
  const name = { onchain: 'On-chain', arkade: 'Arkade', spark: 'Spark' };
  return {
    MOVE_ACCOUNT_NAME: name,
    moveRoute: (a: string, b: string) => ([a, b].includes('onchain') ? { via: 'Bitcoin network', icon: 'onchain', instant: false } : { via: 'Lightning', icon: 'lightning', instant: true }),
    moveTargets: (accounts: any[], from: string) => accounts.filter(a => a.account !== from),
    isMoveOpen: (m: any) => m.state === 'sending' || m.state === 'sent',
    moveAccounts: () => mock.accounts(), estimateMove: (a: unknown) => mock.estimate(a), maxMove: () => mock.max(), quoteMove: (a: unknown) => mock.quote(a),
    startMove: (...a: unknown[]) => mock.start(...a), loadMoves: () => mock.moves(), followMoves: () => mock.follow(),
  };
});

const accounts = [{ account: 'arkade', network: 'mainnet', sats: 100_000 }, { account: 'spark', network: 'mainnet', sats: 42_000 }];
const quote = { from: 'arkade', to: 'spark', sats: 20_000, feeSat: 100, totalSat: 20_100, expiresAt: 9e9, offer: { id: 'o' } };
const move = { id: 'm', from: 'arkade', to: 'spark', network: 'mainnet', sats: 20_000, feeSat: 100, totalSat: 20_100, state: 'sent', createdAt: 1 };
const navigation = { goBack: jest.fn(), navigate: jest.fn() };
const show = async () => { const view = render(<MoveFundsScreen navigation={navigation} />); await act(async () => undefined); return view; };

beforeEach(() => {
  jest.useFakeTimers();
  Object.values(mock).forEach(m => m.mockReset());
  mock.accounts.mockResolvedValue(accounts); mock.moves.mockResolvedValue([]); mock.follow.mockResolvedValue(undefined);
  mock.estimate.mockResolvedValue({ feeSat: 100, estimated: false }); mock.quote.mockResolvedValue(quote);
});
afterEach(() => jest.useRealTimers());

const review = async (view: Awaited<ReturnType<typeof show>>) => {
  fireEvent.changeText(view.getByLabelText('Amount to move in sats'), '20000');
  await act(async () => { jest.advanceTimersByTime(700); });
  await act(async () => { fireEvent.press(view.getByText('Review')); });
};

test('starts from the fullest account, prices the move and pays only what was reviewed', async () => {
  const view = await show();
  expect(view.getByLabelText('From Arkade. Change account')).toBeTruthy();
  await review(view);
  expect(mock.quote).toHaveBeenCalledWith(expect.objectContaining({ from: 'arkade', to: 'spark', sats: 20_000, binding: true }));
  expect(view.getByText('−20,100 sats')).toBeTruthy();
  expect(view.getByText('Then 79,900 sats')).toBeTruthy();
  expect(view.getByText('Then 62,000 sats')).toBeTruthy();
  expect(mock.start).not.toHaveBeenCalled();
  mock.start.mockResolvedValue(move); mock.moves.mockResolvedValue([move]);
  await act(async () => { fireEvent.press(view.getByText('Hold to move')); });
  expect(mock.start).toHaveBeenCalledWith(quote, { from: 100_000, to: 42_000 });
  expect(view.getByText('Your move')).toBeTruthy();
  mock.moves.mockResolvedValue([{ ...move, state: 'arrived', doneAt: 9_001, before: { from: 100_000, to: 42_000 } }]);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(view.getByText('20,000 sats moved')).toBeTruthy();
  expect(view.getByText('It was 42,000 sats')).toBeTruthy();
});

test('a move that was just sent is shown even while the saved ones cannot be read', async () => {
  const view = await show();
  await review(view);
  mock.start.mockResolvedValue(move); mock.moves.mockRejectedValue(new Error('no database'));
  await act(async () => { fireEvent.press(view.getByText('Hold to move')); });
  expect(view.getByText('Your move')).toBeTruthy();
});

test('a refused price or payment says why, with nothing to confirm', async () => {
  mock.quote.mockRejectedValueOnce(new Error('No provider right now.'));
  const view = await show();
  await review(view);
  expect(view.getByText('No provider right now.')).toBeTruthy();
  expect(view.queryByText('Hold to move')).toBeNull();
  await act(async () => { fireEvent.press(view.getByText('Check again')); });
  mock.start.mockRejectedValue(new Error('The price expired.'));
  await act(async () => { fireEvent.press(view.getByText('Hold to move')); });
  expect(view.getByText('The price expired.')).toBeTruthy();
  expect(view.queryByText('Hold to move')).toBeNull();
});

test('more than the account holds, cost included, cannot be reviewed', async () => {
  const view = await show();
  fireEvent.changeText(view.getByLabelText('Amount to move in sats'), '100001');
  expect(view.getByText('You have 100,000 sats in Arkade.')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('Amount to move in sats'), '99950');
  await act(async () => { jest.advanceTimersByTime(700); });
  expect(view.getByText('This move needs 100,050 sats with its cost. You have 100,000 sats.')).toBeTruthy();
  fireEvent.press(view.getByText('Review'));
  expect(mock.quote).not.toHaveBeenCalled();
});

test('MAX asks for the most that fits, and a flip starts over', async () => {
  mock.max.mockResolvedValue(99_800);
  const view = await show();
  await act(async () => { fireEvent.press(view.getByLabelText('Move MAX')); });
  await waitFor(() => expect(view.getByLabelText('Amount to move in sats').props.value).toBe('99800'));
  fireEvent.press(view.getByLabelText('Flip direction'));
  expect(view.getByLabelText('From Spark. Change account')).toBeTruthy();
  expect(view.getByLabelText('Amount to move in sats').props.value).toBe('');
});

test('one account alone is told what is missing', async () => {
  mock.accounts.mockResolvedValue([accounts[0]]);
  const view = render(<MoveFundsScreen navigation={navigation} />);
  await act(async () => undefined);
  expect(view.queryByLabelText('Amount to move in sats')).toBeNull();
  expect(view.getByText('Open Settings')).toBeTruthy();
});
