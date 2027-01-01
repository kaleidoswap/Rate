import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import SendScreen from './SendScreen';
import { quotePaymentOffers, executePaymentOffer, previewInput } from '../services/kaleidoPay';

const mockPreview = { code: { kind: 'bolt11', raw: 'lnbc1', invoice: 'lnbc1' }, request: { amountSat: 1000, acceptedRails: ['ln'], networks: ['mainnet'], network: 'mainnet' }, plan: { status: 'ready' } };
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
jest.mock('../utils/feedback', () => ({ feedback: { select: jest.fn(), send: jest.fn(), error: jest.fn(), warning: jest.fn(), success: jest.fn(), tap: jest.fn() } }));
const { feedback: mockFeedback } = jest.requireMock('../utils/feedback');
const mockDispatch = jest.fn();
let mockState: any;
const baseState = () => ({ settings: { bitcoinUnit: 'sats' }, wallet: { activeWallet: { id: 1 } } });
jest.mock('../store/hooks', () => ({
  useAppSelector: (f: any) => f(mockState),
  useAppDispatch: () => mockDispatch,
}));
jest.mock('../store/slices/walletSlice', () => ({ loadBtcBalance: () => ({ type: 'loadBtcBalance' }) }));
jest.mock('../hooks/useFiatRates', () => ({ useFiatRates: () => ({ usd: 100000 }) }));
jest.mock('../components/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('../components/NostrContactsSelector', () => () => null);
jest.mock('../components/Button', () => ({ Button: ({ title, onPress, disabled }: any) => {
  const { Text, TouchableOpacity } = require('react-native'); return <TouchableOpacity disabled={disabled} onPress={onPress}><Text>{title}</Text></TouchableOpacity>;
} }));
const mockUsdb = { id: 'btkn1usdb', ticker: 'USDB', name: 'USDB', precision: 6, available: 5_000_000 };
jest.mock('../services/kaleidoPay/connect', () => ({
  usePayAccounts: () => {}, inspectRgbRequest: jest.fn(), prepareRgbRequest: jest.fn(),
  prepareSparkTokenRequest: jest.fn(), sendableSparkTokens: jest.fn(async () => [mockUsdb]),
}));
jest.mock('../services/kaleidoPay/attempts', () => ({ loadPaymentAttempt: jest.fn(async () => null), loadPaymentAttempts: jest.fn(async () => []), beginPaymentAttempt: jest.fn(), savePaymentAttempt: jest.fn(), updatePaymentAttempt: jest.fn(async () => true), dismissPaymentAttempt: jest.fn(async () => {}), unresolvedAttempt: (a: any) => !a?.dismissedAt && (a?.status === 'pending' || a?.status === 'unknown') }));
jest.mock('../services/contactHistory', () => ({ contactKeyFor: (d: string) => d.trim().toLowerCase(), recordContactEvent: jest.fn(async () => {}), updateContactEventStatus: jest.fn(async () => {}), removeContactEvent: jest.fn(async () => {}) }));
jest.mock('../services/kaleidoPay', () => ({
  paymentAccountNetwork: jest.fn(() => undefined), PaymentNotSentError: jest.requireActual('../services/kaleidoPay/errors').PaymentNotSentError, KALEIDOPAY_DEMO: false, prepareKaleidoPay: async () => {}, railLabel: (r: string) => r,
  decodeTarget: (text: string) => {
    if (text === 'alice@example.com' || text === 'mario@getalby.com') return { kind: 'lnurl', raw: text, lnurl: text };
    if (text === 'lnexpired') throw new Error('This invoice has expired. Please request a new one.');
    if (text.startsWith('rgb:')) return { kind: 'rgb', raw: text, rgbInvoice: text };
    if (text.startsWith('spark1')) return { kind: 'spark', raw: text, sparkAddress: text };
    if (!text.startsWith('ln')) throw new Error('not payable');
    return { kind: 'bolt11', raw: text, invoice: text, amountSat: 1000 };
  },
  previewInput: jest.fn(async () => mockPreview), quotePaymentOffers: jest.fn(), executePaymentOffer: jest.fn(), checkPaymentStatus: jest.fn(),
  quoteSpend: (q: any) => ({ asset: { ticker: 'sats' }, amount: q.recipientSat, fee: q.feeSat, total: q.totalSat }),
  formatSpend: (v: number) => `${v} sats`, bestOffer: (offers: any[]) => offers.filter(o => o.quote).sort((a, b) => a.quote.totalSat - b.quote.totalSat)[0],
}));
let mockFeeOptions: any = null;
let mockAskSlots: any = null;
const mockSetSpeed = jest.fn();
jest.mock('../services/kaleidoPay/rgbL1Pay', () => ({ rgbL1FeeOptions: () => mockFeeOptions, setRgbL1FeeSpeed: (s: string) => mockSetSpeed(s), setRgbSlotApproval: (ask: any) => { mockAskSlots = ask; } }));
jest.mock('../services/orchestra/client', () => ({
  isOrchestraConfigured: () => true, getRoutes: jest.fn(async () => []),
  getEstimate: jest.fn(async () => ({ estimatedOut: '4990000', feeAmount: '10000', totalFeeAmount: '10000', feeBps: 20, feeAsset: 'USDB', route: ['USDB', 'USDC'] })),
}));
jest.mock('../services/crosschainSend', () => {
  class CrossChainNotSentError extends Error {}
  return {
    CrossChainNotSentError, QuoteChangedError: class extends CrossChainNotSentError {},
    loadCrossChainSession: jest.fn(async () => null), clearCrossChainSession: jest.fn(async () => {}), saveCrossChainSession: jest.fn(async () => {}),
    readSparkSource: jest.fn(async () => ({ connected: true, mainnet: true, btcSat: 0, usdb: { id: 'btkn1usdb', ticker: 'USDB', name: 'USDB', precision: 6, available: 10_000_000 } })),
    sendCrossChain: jest.fn(), submitPaid: jest.fn(), refreshOrder: jest.fn(),
  };
});
const offer = (id: string, total: number, expiresAt = Math.floor(Date.now() / 1000) + 60) => ({ id, provider: id, accountName: `Account ${id}`, executable: true, route: { kind: 'direct', sourceId: id, from: 'ln:mainnet', to: 'ln:mainnet' }, quote: { recipientSat: 1000, totalSat: total, feeSat: total - 1000, expiresAt } });
const nav = () => ({ goBack: jest.fn(), navigate: jest.fn() });
async function reviewed(navigation = nav()) {
  const screen = render(<SendScreen navigation={navigation} route={{ params: { prefilledAddress: 'lnbc1' } }} />);
  // The invoice has a fixed amount: the quotes load on their own, no Continue needed.
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  return screen;
}
const pay = (screen: any, label: string) => {
  const control = screen.getByLabelText(label);
  fireEvent(control, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  const confirmButton = jest.mocked(require('react-native').Alert.alert).mock.lastCall?.[2]?.find((b: any) => b.text === 'Confirm');
  confirmButton?.onPress?.();
};
beforeEach(() => { mockState = baseState(); (require('react-native') as any).KeyboardAvoidingView = 'KeyboardAvoidingView'; jest.clearAllMocks(); (require('../services/kaleidoPay').checkPaymentStatus as jest.Mock).mockReset(); });

test('one flow: decode, compare ways to pay, and pay only the reviewed total', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010), offer('Bark', 1020)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'pending' });
  const screen = await reviewed();
  expect(previewInput).toHaveBeenCalledWith('lnbc1', 1000, 'test-uuid', { asset: undefined });
  expect(executePaymentOffer).not.toHaveBeenCalled();
  expect(screen.getByText('Hold to pay 1010 sats')).toBeTruthy();
  // Pay from: all accounts visible inline, the cheapest picked.
  expect(screen.getByLabelText(/^Pay from Spark\. Total 1010 sats/).props.accessibilityState.checked).toBe(true);
  expect(screen.getByLabelText(/^Pay from Bark/).props.accessibilityState.checked).toBe(false);
  fireEvent.press(screen.getByLabelText('Change account'));
  fireEvent.press(screen.getByLabelText(/^Bark\. Total you pay/));
  await act(async () => { pay(screen, 'Pay 1020 sats'); });
  expect(executePaymentOffer).toHaveBeenCalledWith(mockPreview, expect.objectContaining({ id: 'Bark' }), expect.any(String));
  expect(screen.getByText(/^(Verify payment|Check again)$/)).toBeTruthy();
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'loadBtcBalance' });
});

test('the review states the total once and counts down only when the price is about to change', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  const calm = await reviewed();
  expect(calm.getByText('Hold to pay 1010 sats')).toBeTruthy();
  expect(calm.queryByText(/valid/)).toBeNull();
  calm.unmount();

  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010, Math.floor(Date.now() / 1000) + 10)]);
  const closing = await reviewed();
  expect(closing.getByText(/^Price valid for \d+s$/)).toBeTruthy();
  expect(closing.queryByText(/^Total 1010 sats · valid/)).toBeNull();
});

test('anything that is not payable cannot be reviewed', async () => {
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'hello' } }} />);
  await act(async () => {});
  expect(screen.getByText('not payable')).toBeTruthy();
  expect(screen.getByText('Continue')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Continue')); });
  expect(previewInput).not.toHaveBeenCalled();
});

test('an amountless request stays dismissed and Continue can reopen the editor', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'spark1recipient' } }} />);
  await act(async () => {});
  expect(screen.getByText('Amount to send')).toBeTruthy();
  fireEvent.press(screen.getAllByLabelText('Close')[0]);
  expect(screen.queryByText('Amount to send')).toBeNull();
  expect(previewInput).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Continue'));
  expect(screen.getByText('Amount to send')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('2'));
  await act(async () => { fireEvent.press(screen.getByText('Set amount')); });
  expect(previewInput).toHaveBeenCalledWith('spark1recipient', 2, 'test-uuid', { asset: undefined });
});

test('another valid payment request opens the dismissed amount editor again', async () => {
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'spark1recipient' } }} />);
  await act(async () => {});
  fireEvent.press(screen.getAllByLabelText('Close')[0]);
  fireEvent.changeText(screen.getByLabelText('Payment request'), 'spark');
  fireEvent.changeText(screen.getByLabelText('Payment request'), 'spark1recipient');
  expect(screen.queryByText('Amount to send')).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Payment request'), 'spark1another');
  expect(screen.getByText('Amount to send')).toBeTruthy();
});

test('a request with no compatible account exposes the reason and opens Settings', async () => {
  const reason = 'None of your connected accounts can pay this request.';
  (previewInput as jest.Mock).mockResolvedValueOnce({ ...mockPreview, plan: { status: 'unsupported', reason } });
  const navigation = nav();
  const screen = await reviewed(navigation);
  expect(screen.getByText(reason)).toBeTruthy();
  fireEvent.press(screen.getByText('Open Settings'));
  expect(navigation.navigate).toHaveBeenCalledWith('Settings');
  expect(executePaymentOffer).not.toHaveBeenCalled();
});

test('a confirmed expired invoice can be replaced from review', async () => {
  const { loadPaymentAttempt, beginPaymentAttempt, dismissPaymentAttempt } = require('../services/kaleidoPay/attempts');
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'previous', status: 'unknown' });
  const unavailable = 'This invoice has expired. Please request a new one.';
  (quotePaymentOffers as jest.Mock).mockResolvedValue([{ ...offer('Spark', 1010), quote: undefined, unavailable }]);
  const screen = await reviewed();
  expect(screen.getAllByText(unavailable).length).toBeGreaterThan(0);
  expect(screen.queryByText('Refresh price')).toBeNull();
  fireEvent.press(screen.getByText('Replace invoice'));
  expect(screen.getByLabelText('Payment request').props.value).toBe('');
  expect(beginPaymentAttempt).not.toHaveBeenCalled();
  expect(dismissPaymentAttempt).not.toHaveBeenCalled();
  expect(executePaymentOffer).not.toHaveBeenCalled();
});

test('an already expired invoice can be replaced as soon as it is pasted', async () => {
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'lnexpired' } }} />);
  await act(async () => {});
  expect(screen.getByText('This invoice has expired. Please request a new one.')).toBeTruthy();
  expect(screen.queryByText('Continue')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByText('Replace invoice')); });
  expect(screen.getByLabelText('Payment request').props.value).toBe('');
  expect(quotePaymentOffers).not.toHaveBeenCalled();
});

test('a higher auto-refreshed quote needs review before it can be confirmed', async () => {
  jest.useFakeTimers();
  try {
    const expiry = Math.floor(Date.now() / 1000) + 1;
    const updated = offer('Arkade', 1035);
    (quotePaymentOffers as jest.Mock).mockResolvedValueOnce([offer('Arkade', 1010, expiry)]).mockResolvedValueOnce([updated]);
    (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'pending' });
    const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'lnbc1' } }} />);
    await act(async () => {});
    expect(screen.getByLabelText('Pay 1010 sats')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(screen.getByText('Price updated from 1010 sats to 1035 sats.')).toBeTruthy();
    expect(screen.queryByLabelText('Pay 1035 sats')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByText('Review updated price')); });
    expect(executePaymentOffer).not.toHaveBeenCalled();
    await act(async () => { pay(screen, 'Pay 1035 sats'); });
    expect(executePaymentOffer).toHaveBeenCalledWith(mockPreview, updated, expect.any(String));
  } finally { jest.useRealTimers(); }
});

test.each([
  ['retry-price', 'The provider price expired.', 'Refresh price'],
  ['replace-invoice', 'The Lightning invoice expired.', 'Replace invoice'],
] as const)('a known pre-funding %s failure shows its action', async (recovery, message, action) => {
  const { PaymentNotSentError } = require('../services/kaleidoPay');
  const { updatePaymentAttempt } = require('../services/kaleidoPay/attempts');
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Arkade', 1010)]);
  (executePaymentOffer as jest.Mock).mockRejectedValueOnce(new PaymentNotSentError(message, recovery));
  const screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  expect(screen.getByText(action)).toBeTruthy();
  expect(screen.queryByText(/^(Verify payment|Check again)$/)).toBeNull();
  expect(updatePaymentAttempt).toHaveBeenCalledWith(1, expect.objectContaining({ recovery, status: 'failed' }));
});

test('an uncertain payment offers status verification without a payment retry', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Arkade', 1010)]);
  (executePaymentOffer as jest.Mock).mockRejectedValueOnce(new Error('connection lost'));
  const screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  expect(screen.getByText(/^(Verify payment|Check again)$/)).toBeTruthy();
  expect(screen.queryByText('Refresh price')).toBeNull();
  expect(screen.queryByText('Check for a new price')).toBeNull();
});

test('a confirmation is abandoned if the active wallet changes during the journal write', async () => {
  const { beginPaymentAttempt, updatePaymentAttempt } = require('../services/kaleidoPay/attempts');
  let finishWrite!: () => void;
  beginPaymentAttempt.mockImplementationOnce(() => new Promise<void>(resolve => { finishWrite = resolve; }));
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  const route = { params: { prefilledAddress: 'lnbc1' } };
  const navigation = nav();
  const screen = render(<SendScreen navigation={navigation} route={route} />);
  await act(async () => {});
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  expect(beginPaymentAttempt).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'pending' }));
  mockState = { ...mockState, wallet: { activeWallet: { id: 2 } } };
  screen.rerender(<SendScreen navigation={navigation} route={route} />);
  await act(async () => { finishWrite(); });
  expect(executePaymentOffer).not.toHaveBeenCalled();
  expect(updatePaymentAttempt).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'failed', recovery: 'retry-price' }));
  expect(screen.queryByText('Payment failed')).toBeNull();
});

test('a completed payment can be closed and refreshes balances', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'completed' });
  const navigation = nav();
  const screen = await reviewed(navigation);
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  // The sent payment celebrates full screen, once, over the receipt.
  expect(screen.getByText('Sent')).toBeTruthy();
  expect(screen.getByText('1,000 sats')).toBeTruthy();
  expect(screen.getByText('See receipt')).toBeTruthy();
  fireEvent.press(screen.getByText('See receipt'));
  expect(screen.queryByText('See receipt')).toBeNull();
  // Behind it, the outcome with key info always visible.
  expect(screen.getByText('Payment completed')).toBeTruthy();
  expect(screen.queryByText('Pay again')).toBeNull();
  expect(require('../services/kaleidoPay/attempts').beginPaymentAttempt).toHaveBeenCalledWith(1, expect.objectContaining({ recipientName: expect.any(String), feeDisplay: '10 sats', accountName: 'Account Spark' }));
  // Key rows are always shown, no toggle.
  expect(screen.getByText('From')).toBeTruthy();
  expect(screen.getByText('Fee')).toBeTruthy();
  expect(screen.getByText('Total')).toBeTruthy();
  expect(screen.getByText('Done')).toBeTruthy();
  expect(mockFeedback.send).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText('Done'));
  expect(navigation.goBack).toHaveBeenCalled();
});

test('an unresolved payment does not replace a new payment form', async () => {
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'pending', sourceId: 'A', provider: 'A', total: '1010 sats', recipient: '1000 sats', status: 'pending' });
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  expect(screen.queryByText(/^(Verify payment|Check again)$/)).toBeNull();
  expect(screen.getByText('Continue')).toBeTruthy();
  expect(quotePaymentOffers).not.toHaveBeenCalled();
});

test('a payment in progress is re-checked on its own until it settles', async () => {
  const { checkPaymentStatus } = require('../services/kaleidoPay');
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'pending' });
  (checkPaymentStatus as jest.Mock).mockResolvedValue({ status: 'pending' });
  const screen = await reviewed();
  jest.useFakeTimers();
  try {
    await act(async () => { pay(screen, 'Pay 1010 sats'); });
    expect(screen.getByText('Confirming')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(3_000); });
    expect(checkPaymentStatus).toHaveBeenCalledWith('Spark', expect.any(String));
    const calls = (checkPaymentStatus as jest.Mock).mock.calls.length;
    (checkPaymentStatus as jest.Mock).mockResolvedValue({ status: 'completed', reference: 'h' });
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect((checkPaymentStatus as jest.Mock).mock.calls.length).toBe(calls + 1);
    // Settling while the screen is open celebrates the completion.
    expect(screen.getByText('Sent')).toBeTruthy();
    fireEvent.press(screen.getByText('See receipt'));
    expect(screen.getByText('Payment completed')).toBeTruthy();
    expect(screen.queryByText(/^(Verify payment|Check again)$/)).toBeNull();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect((checkPaymentStatus as jest.Mock).mock.calls.length).toBe(calls + 1);
  } finally { jest.useRealTimers(); }
});

test('an unresolved payment stops being re-checked when Send closes', async () => {
  const { checkPaymentStatus } = require('../services/kaleidoPay');
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  (checkPaymentStatus as jest.Mock).mockResolvedValue({ status: 'pending' });
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'p', sourceId: 'A', provider: 'A', total: '1010 sats', recipient: '1000 sats', status: 'pending', createdAt: Date.now() });
  jest.useFakeTimers();
  try {
    const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true } }} />);
    await act(async () => {});
    await act(async () => {});
    expect(checkPaymentStatus).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(3_000); });
    expect(checkPaymentStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/^(Verify payment|Check again)$/)).toBeTruthy();
    screen.unmount();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(checkPaymentStatus).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

test('rapid confirmation taps create only one payment', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'pending' });
  const screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); pay(screen, 'Pay 1010 sats'); });
  expect(executePaymentOffer).toHaveBeenCalledTimes(1);
});

test('a failed payment plays the error cue, a pending one stays silent until it completes', async () => {
  const { PaymentNotSentError, checkPaymentStatus } = require('../services/kaleidoPay');
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  (executePaymentOffer as jest.Mock).mockRejectedValueOnce(new PaymentNotSentError('No route.'));
  let screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  expect(mockFeedback.error).toHaveBeenCalledTimes(1);
  expect(mockFeedback.send).not.toHaveBeenCalled();
  screen.unmount();

  (executePaymentOffer as jest.Mock).mockResolvedValueOnce({ status: 'pending' });
  screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  expect(mockFeedback.send).not.toHaveBeenCalled();
  (checkPaymentStatus as jest.Mock).mockResolvedValueOnce({ status: 'completed' });
  await act(async () => { fireEvent.press(screen.getByText(/^(Verify payment|Check again)$/)); });
  expect(mockFeedback.send).toHaveBeenCalledTimes(1);
});

/** The options menu Send puts in its header while a payment is unresolved. */
const paymentMenu = (screen: any) => screen.UNSAFE_getByType('ScreenHeader' as any).props.rightAction.props;

test('a payment still being checked cannot be removed from Activity', async () => {
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  const { checkPaymentStatus } = require('../services/kaleidoPay');
  (checkPaymentStatus as jest.Mock).mockResolvedValue({ status: 'unknown' });
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'u', sourceId: 'A', provider: 'A', total: '1010 sats', recipient: '1000 sats', status: 'unknown', createdAt: Date.now() });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true, paymentAttemptId: 'u' } }} />);
  await act(async () => {});
  await act(async () => {});
  expect(paymentMenu(screen).removable).toBe(false);
  expect(screen.getByText('Checked just now')).toBeTruthy();
  screen.unmount();
});

test('a payment that needs checking can be removed from Activity only after confirming the warning', async () => {
  const { loadPaymentAttempt, dismissPaymentAttempt } = require('../services/kaleidoPay/attempts');
  const unknown = { id: 'u', sourceId: 'A', provider: 'A', total: '1010 sats', recipient: '1000 sats', status: 'unknown', createdAt: 1 };
  loadPaymentAttempt.mockResolvedValueOnce(unknown);
  const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
  const navigation = { ...nav(), canGoBack: () => true };
  const screen = render(<SendScreen navigation={navigation} route={{ params: { resumePayment: true, paymentAttemptId: 'u' } }} />);
  await act(async () => {});
  const menu = paymentMenu(screen);
  expect(menu.removable).toBe(true);
  await act(async () => { menu.onRemove(); });
  expect(dismissPaymentAttempt).not.toHaveBeenCalled();
  expect(alert.mock.calls[0][1]).toMatch(/does not cancel the payment or move any funds/);
  const buttons = alert.mock.calls[0][2] as any[];
  await act(async () => { await buttons.find(b => b.style === 'destructive').onPress(); });
  expect(dismissPaymentAttempt).toHaveBeenCalledWith(1, unknown);
  expect(require('../services/contactHistory').removeContactEvent).toHaveBeenCalledWith(1, 'u');
  expect(screen.queryByText(/^(Verify payment|Check again)$/)).toBeNull();
  expect(navigation.goBack).toHaveBeenCalled();
  alert.mockRestore();
});

test('a payment stuck pending can be removed from Activity too', async () => {
  const { loadPaymentAttempt, dismissPaymentAttempt } = require('../services/kaleidoPay/attempts');
  const pending = { id: 'p', sourceId: 'A', provider: 'A', total: '1010 sats', recipient: '1000 sats', status: 'pending', createdAt: 1 };
  loadPaymentAttempt.mockResolvedValueOnce(pending);
  const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
  const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true, paymentAttemptId: 'p' } }} />);
  await act(async () => {});
  const menu = paymentMenu(screen);
  expect(menu.removable).toBe(true);
  await act(async () => { menu.onRemove(); });
  const buttons = alert.mock.calls[0][2] as any[];
  await act(async () => { buttons.find(b => b.style === 'cancel').onPress?.(); });
  expect(dismissPaymentAttempt).not.toHaveBeenCalled();
  await act(async () => { await buttons.find(b => b.style === 'destructive').onPress(); });
  expect(dismissPaymentAttempt).toHaveBeenCalledWith(1, pending);
  alert.mockRestore();
});

test('picking an account card pays from it', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010), offer('Bark', 1020)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'pending' });
  const screen = await reviewed();
  fireEvent.press(screen.getByLabelText('Change account'));
  fireEvent.press(screen.getByLabelText(/^Bark\. Total you pay/));
  await act(async () => { pay(screen, 'Pay 1020 sats'); });
  expect(executePaymentOffer).toHaveBeenCalledWith(mockPreview, expect.objectContaining({ id: 'Bark' }), expect.any(String));
});

test('Lite leaves Bark out unless it holds funds', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010), offer('Bark', 1005)]);
  mockState = { ...baseState(), settings: { bitcoinUnit: 'sats', disclosureLevel: 'lite' } };
  let screen = await reviewed();
  expect(screen.queryByLabelText(/^Pay from Bark/)).toBeNull();
  expect(screen.getByText('Hold to pay 1010 sats')).toBeTruthy();
  screen.unmount();
  mockState = { ...mockState, wallet: { activeWallet: { id: 1 }, btcBalance: { byProtocol: { BARK: { confirmed: 5000, unconfirmed: 2000, total: 7000 } } } } };
  screen = await reviewed();
  expect(screen.getByLabelText(/^Pay from Bark, balance 5,000 sats/)).toBeTruthy();
});

test('typing a name autocompletes contacts and jumps straight to the amount', async () => {
  mockState = { ...baseState(), contacts: { contacts: [{ id: 'c1', name: 'Mario Rossi', lightning_address: 'mario@getalby.com', is_favorite: true, updated_at: 2 }] } };
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  fireEvent.changeText(screen.getByLabelText('Payment request'), 'mar');
  expect(screen.getByText('Mario Rossi')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Pay Mario Rossi'));
  // Amount-first: the keypad opens without pressing Continue.
  expect(screen.getByText('Amount to send')).toBeTruthy();
  fireEvent.press(screen.getAllByLabelText('Close')[0]);
  expect(screen.queryByText('Amount to send')).toBeNull();
  fireEvent.press(screen.getByText('Continue'));
  fireEvent.press(screen.getByLabelText('2'));
  await act(async () => { fireEvent.press(screen.getByText('Set amount')); });
  expect(previewInput).toHaveBeenCalledWith('mario@getalby.com', 2, 'test-uuid', { asset: undefined });
});

test('a Spark address can be paid in a Spark token the wallet holds', async () => {
  const { prepareSparkTokenRequest } = require('../services/kaleidoPay/connect');
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('spark-token', 1000)]);
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'spark1recipient' } }} />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText(/^Pay in USDB/));
  fireEvent.press(screen.getByLabelText('Amount in USDB'));
  fireEvent.press(screen.getByLabelText('2'));
  fireEvent.press(screen.getByLabelText('Decimal point'));
  fireEvent.press(screen.getByLabelText('5'));
  await act(async () => { fireEvent.press(screen.getByText('Set amount')); });
  await act(async () => { fireEvent.press(screen.getByText('Continue')); });
  expect(prepareSparkTokenRequest).toHaveBeenLastCalledWith(mockUsdb);
  expect(previewInput).toHaveBeenCalledWith('spark1recipient', undefined, 'test-uuid',
    { asset: { id: 'btkn1usdb', ticker: 'USDB', precision: 6, amount: 2_500_000 } });
});

test('quotes show as they arrive; the first payable one is picked and kept', async () => {
  (quotePaymentOffers as jest.Mock).mockImplementation(async (_p: any, onProgress: any) => {
    onProgress([offer('Bark', 1020)]);
    return [offer('Bark', 1020), offer('Spark', 1010)];
  });
  const screen = await reviewed();
  expect(screen.getByLabelText(/^Pay from Bark/).props.accessibilityState.checked).toBe(true);
  expect(screen.getByLabelText(/^Pay from Spark/).props.accessibilityState.checked).toBe(false);
  fireEvent.press(screen.getByLabelText('Change account'));
  expect(screen.getByLabelText(/^Spark\. Total you pay/)).toBeTruthy();
});

test('an empty Send lists what it can send to, including other chains', async () => {
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  expect(screen.getByText('You can send to')).toBeTruthy();
  expect(screen.getByText('Lightning invoice or address')).toBeTruthy();
  expect(screen.getByText('USDC / USDT to other chains')).toBeTruthy();
  expect(screen.queryByText('Liquid')).toBeNull();
});

test('after a first payment the destinations fold into a row that opens on tap', async () => {
  const { loadPaymentAttempts } = require('../services/kaleidoPay/attempts');
  (loadPaymentAttempts as jest.Mock).mockResolvedValueOnce([{ id: 'a1' }]);
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  expect(loadPaymentAttempts).toHaveBeenCalledWith(1);
  expect(screen.queryByText('You can send to')).toBeNull();
  expect(screen.queryByText('Lightning invoice or address')).toBeNull();
  fireEvent.press(screen.getByLabelText('What can I pay?'));
  expect(screen.getByText('Lightning invoice or address')).toBeTruthy();
  expect(screen.getByText('USDC / USDT to other chains')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('What can I pay?'));
  expect(screen.queryByText('Lightning invoice or address')).toBeNull();
});

test('a payment history that cannot be read keeps the full list', async () => {
  const { loadPaymentAttempts } = require('../services/kaleidoPay/attempts');
  (loadPaymentAttempts as jest.Mock).mockRejectedValueOnce(new Error('unreadable'));
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  expect(screen.getByText('You can send to')).toBeTruthy();
});

test('an EVM address sends USDC from Spark after review, and the transfer is tracked', async () => {
  const { sendCrossChain } = require('../services/crosschainSend');
  (sendCrossChain as jest.Mock).mockResolvedValue({
    version: 1, id: 's1', phase: 'submitted', recipient: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', family: 'evm', destChain: 'base', destToken: 'USDC',
    destDecimals: 6, source: 'USDB', mode: 'exact_in', quoteId: 'q1', depositAddress: 'spark1dep', sourceSparkAddress: 'spark1me',
    sourceAmountRaw: '5000000', expectedOutRaw: '4990000', order: { id: 'o1', status: 'processing', readToken: 'rt' }, createdAt: 1, updatedAt: 1,
  });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed' } }} />);
  await act(async () => {});
  expect(screen.getByText('EVM address')).toBeTruthy();
  expect(screen.queryByText("This isn't something this wallet can pay.")).toBeNull();
  expect(screen.getByLabelText(/^Send bitcoin/).props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByLabelText('Amount to send in USDB'), '5');
  await act(async () => { await new Promise(r => setTimeout(r, 450)); });
  expect(screen.getByText('≈ 4.99 USDC')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Review')); });
  expect(sendCrossChain).not.toHaveBeenCalled();
  expect(screen.getByText(/can't be reversed/)).toBeTruthy();
  await act(async () => { pay(screen, 'Send 5 USDB'); });
  expect(sendCrossChain).toHaveBeenCalledWith(expect.objectContaining({
    walletId: 1, destDecimals: 6, reviewed: expect.objectContaining({ estimatedOut: '4990000' }),
    form: expect.objectContaining({ source: 'USDB', destChain: 'base', destToken: 'USDC', recipient: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', amountRaw: '5000000', mode: 'exact_in' }),
  }));
  expect(screen.getByText('Bridging')).toBeTruthy();
  expect(screen.getByText('Reference: o1')).toBeTruthy();
});

test('paying from RGB on this phone offers Slow, Normal and Fast with their fee; Normal by default', async () => {
  mockFeeOptions = [
    { speed: 'slow', rate: 3, feeSat: 900, live: true },
    { speed: 'normal', rate: 7, feeSat: 2100, live: true },
    { speed: 'fast', rate: 12, feeSat: 3600, live: true },
  ];
  const rgbOffer = { ...offer('rgb-btc', 3100), route: { kind: 'direct', sourceId: 'rgb-btc', from: 'btc:mainnet', to: 'btc:mainnet' } };
  (quotePaymentOffers as jest.Mock).mockResolvedValue([rgbOffer]);
  const screen = await reviewed();
  expect(screen.getByText('Network fee')).toBeTruthy();
  expect(screen.getByText(/About 2,100 sats network fee/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Fast · 3,600 sats')); });
  expect(mockSetSpeed).toHaveBeenLastCalledWith('fast');
  expect(quotePaymentOffers).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/About 3,600 sats network fee/)).toBeTruthy();
  expect(screen.queryByText('Review updated quote')).toBeNull(); // the user chose it: no second review
  mockFeeOptions = null;
});

test('speeds that cost the same are not offered as a choice', async () => {
  mockFeeOptions = (['slow', 'normal', 'fast'] as const).map(speed => ({ speed, rate: 1, feeSat: 300, live: true }));
  const rgbOffer = { ...offer('rgb-btc', 1300), route: { kind: 'direct', sourceId: 'rgb-btc', from: 'btc:mainnet', to: 'btc:mainnet' } };
  (quotePaymentOffers as jest.Mock).mockResolvedValue([rgbOffer]);
  const screen = await reviewed();
  expect(screen.getByText('About 300 sats network fee. Every speed costs the same right now.')).toBeTruthy();
  expect(screen.queryByText(/^Fast/)).toBeNull();
  mockFeeOptions = null;
});

test('no fee speed for other accounts', async () => {
  mockFeeOptions = [{ speed: 'normal', rate: 2, feeSat: 600, live: false }];
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  const screen = await reviewed();
  expect(screen.queryByText('Network fee')).toBeNull();
  mockFeeOptions = null;
});

test('an amount handed over in sats is used as is, whatever the display unit', async () => {
  mockState = { ...baseState(), settings: { bitcoinUnit: 'BTC' } };
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 2510)]);
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'spark1abc', prefilledAmountSat: 2500, contactName: 'Mario' } }} />);
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  expect(previewInput).toHaveBeenCalledWith('spark1abc', 2500, expect.anything(), expect.anything());
});

test('completed address payments have one exit and optional receipt sharing', async () => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('Spark', 1010)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'completed' });
  const navigation = nav();
  const screen = render(<SendScreen navigation={navigation} route={{ params: { prefilledAddress: 'alice@example.com', prefilledAmountSat: 1000 } }} />);
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  // The celebration covers the receipt; see through it and the receipt is open.
  fireEvent.press(screen.getByText('See receipt'));
  expect(screen.queryByText('Save contact')).toBeNull();
  expect(screen.queryByText('Pay again')).toBeNull();
  expect(screen.getByText('Share receipt')).toBeTruthy();
  fireEvent.press(screen.getByText('Done'));
  expect(navigation.goBack).toHaveBeenCalled();
  expect(executePaymentOffer).toHaveBeenCalledTimes(1);
});

test.each([[false, 'Sent to the network'], [true, 'Confirmed on-chain']] as const)('on-chain receipt uses block confirmation evidence (%s)', async (confirmed, title) => {
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('bark-onchain', 1010)]);
  (executePaymentOffer as jest.Mock).mockResolvedValue({ status: 'completed', reference: 'provider-receipt', onchainConfirmed: confirmed });
  const screen = await reviewed();
  await act(async () => { pay(screen, 'Pay 1010 sats'); });
  fireEvent.press(screen.getByText('See receipt'));
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.queryByText('Payment completed')).toBeNull();
  if (!confirmed) expect(screen.getByText("Broadcast. A Bitcoin block will confirm it shortly.")).toBeTruthy();
  screen.unmount();
});

test('a reopened 26-minute-old unknown payment does not restart automatic checking', async () => {
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  const { checkPaymentStatus } = require('../services/kaleidoPay');
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'old-arkade', sourceId: 'arkade', provider: 'Arkade', total: '10 sats', recipient: '10 sats', status: 'unknown', createdAt: Date.now() - 26 * 60_000 });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true } }} />);
  await act(async () => {});
  expect(screen.getByText('Taking longer')).toBeTruthy();
  expect(screen.queryByLabelText('Checking payment automatically')).toBeNull();
  expect(checkPaymentStatus).not.toHaveBeenCalled();
  expect(screen.getByText('Done')).toBeTruthy();
});


test('shows the decoded RGB asset and amount before Continue', async () => {
  const { inspectRgbRequest } = require('../services/kaleidoPay/connect');
  inspectRgbRequest.mockResolvedValue({ asset: { id: 'rgb-usd', ticker: 'USD', precision: 2, amount: 250 }, choices: [] });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:fixed' } }} />);
  await act(async () => {});
  expect(inspectRgbRequest).toHaveBeenCalledWith('rgb:fixed');
  expect(screen.queryByText('Ready to pay')).toBeNull();
  expect(screen.getByText(/USD ·/)).toBeTruthy();
});

test('an assetless RGB invoice offers owned assets and an amount field', async () => {
  const { inspectRgbRequest } = require('../services/kaleidoPay/connect');
  inspectRgbRequest.mockResolvedValue({ asset: null, choices: [{ id: 'rgb-usd', ticker: 'USD', precision: 2 }] });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:any' } }} />);
  await act(async () => {});
  fireEvent.press(screen.getByText('USD'));
  expect(screen.getByLabelText('Amount in USD')).toBeTruthy();
});

test('an old RGB receipt keeps transfer guidance and refuses verification on another network', async () => {
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  const { checkPaymentStatus, paymentAccountNetwork } = require('../services/kaleidoPay');
  paymentAccountNetwork.mockReturnValueOnce('mainnet');
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'old-rgb', sourceId: 'rgb-asset', provider: 'RGB wallet', network: 'mutinynet', reference: 'rgb-tx', total: '1 USDT', recipient: '1 USDT', status: 'pending', detail: 'Waiting for the recipient to sync their wallet.', createdAt: Date.now() - 26 * 60_000 });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true } }} />);
  await act(async () => {});
  expect(screen.getByText('RGB transfer in progress')).toBeTruthy();
  expect(screen.getByText('Waiting for the recipient to sync their wallet.')).toBeTruthy();
  expect(screen.getByText('Automatic checks have stopped. You can still check it yourself.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText(/^(Verify payment|Check again)$/)); });
  expect(screen.getByText('Connect your RGB wallet on mutinynet to verify this payment.')).toBeTruthy();
  expect(checkPaymentStatus).not.toHaveBeenCalled();
  expect(executePaymentOffer).not.toHaveBeenCalled();
});

test('the RGB review offers a speed only when it changes the fee', async () => {
  const { inspectRgbRequest, prepareRgbRequest } = require('../services/kaleidoPay/connect');
  const asset = { id: 'rgb-usd', ticker: 'USD', precision: 2, available: 500 };
  const review = async (fees: number[]) => {
    mockFeeOptions = (['slow', 'normal', 'fast'] as const).map((speed, i) => ({ speed, rate: fees[i] / 300, feeSat: fees[i], live: true }));
    inspectRgbRequest.mockResolvedValue({ asset, choices: [], bitcoinAvailable: 2500 });
    prepareRgbRequest.mockResolvedValue(asset);
    (previewInput as jest.Mock).mockResolvedValueOnce({ ...mockPreview, code: { kind: 'rgb', raw: 'rgb:any' }, request: { ...mockPreview.request, asset: { ...asset, amount: 100 } } });
    (quotePaymentOffers as jest.Mock).mockResolvedValue([{ ...offer('rgb-asset', 100), route: { kind: 'direct', sourceId: 'rgb-asset', from: 'rgb', to: 'rgb' } }]);
    const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:any' } }} />);
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('Amount in USD'));
    fireEvent.press(screen.getByLabelText('1'));
    await act(async () => { fireEvent.press(screen.getByText('Set amount')); });
    await act(async () => { await new Promise(r => setTimeout(r, 100)); });
    return screen;
  };
  const same = await review([300, 300, 300]);
  expect(same.getByText('Estimated network fee')).toBeTruthy();
  expect(same.queryByText('Fee speed')).toBeNull();
  expect(same.queryByText('Next block')).toBeNull();
  same.unmount();
  const different = await review([300, 600, 900]);
  expect(different.getByText('Fee speed')).toBeTruthy();
  expect(different.getByText('Next block')).toBeTruthy();
  mockFeeOptions = null;
});

test('RGB has a visible balance and amount, accepts decimal comma and reviews a direct transfer', async () => {
  const { inspectRgbRequest, prepareRgbRequest } = require('../services/kaleidoPay/connect');
  const asset = { id: 'rgb-usd', ticker: 'USD', precision: 2, available: 500 };
  inspectRgbRequest.mockResolvedValue({ asset, choices: [], bitcoinAvailable: 2500, display: { recipient: 'BYk5Naaa…aRQkJAQ', expiresAt: 1798677169000 } });
  prepareRgbRequest.mockResolvedValue(asset);
  const rgbPreview = { ...mockPreview, code: { kind: 'rgb', raw: 'rgb:any' }, request: { ...mockPreview.request, asset: { ...asset, amount: 125 } } };
  (previewInput as jest.Mock).mockResolvedValueOnce(rgbPreview);
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('rgb-asset', 125)]);
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:any' } }} />);
  await act(async () => {});
  expect(screen.getByText('Bitcoin available for fees: 2,500 sats')).toBeTruthy();
  expect(screen.getByText('Available: 500 sats')).toBeTruthy(); // shared formatter mocked above
  fireEvent.press(screen.getByLabelText('Amount in USD'));
  fireEvent.press(screen.getByLabelText('1'));
  fireEvent.press(screen.getByLabelText('Decimal point'));
  fireEvent.press(screen.getByLabelText('2'));
  fireEvent.press(screen.getByLabelText('5'));
  await act(async () => { fireEvent.press(screen.getByText('Set amount')); });
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  expect(previewInput).toHaveBeenCalledWith('rgb:any', undefined, expect.any(String), { asset: { id: 'rgb-usd', ticker: 'USD', precision: 2, amount: 125 } });
  expect(screen.getByText('Review RGB transfer')).toBeTruthy();
  expect(screen.getAllByText(/BYk5Naaa…aRQkJAQ/).length).toBeGreaterThan(0);
  expect(screen.getByText('Invoice expires')).toBeTruthy();
  expect(screen.queryByText(/quote valid|Best price|Compare all|Refresh quotes/)).toBeNull();
});

test('a local RGB wallet with no bitcoin can refresh the balance before sending', async () => {
  const { inspectRgbRequest, prepareRgbRequest } = require('../services/kaleidoPay/connect');
  const asset = { id: 'rgb-usd', ticker: 'USDT', precision: 2, amount: 100, available: 500 };
  inspectRgbRequest.mockResolvedValueOnce({ asset, choices: [], bitcoinAvailable: 0 });
  inspectRgbRequest.mockResolvedValueOnce({ asset, choices: [], bitcoinAvailable: 1000 });
  prepareRgbRequest.mockResolvedValueOnce(asset).mockResolvedValueOnce(asset);
  const rgbPreview = { ...mockPreview, code: { kind: 'rgb', raw: 'rgb:fixed' }, request: { ...mockPreview.request, asset } };
  (previewInput as jest.Mock).mockResolvedValueOnce(rgbPreview).mockResolvedValueOnce(rgbPreview);
  const quoted = offer('rgb-asset', 100);
  (quotePaymentOffers as jest.Mock).mockResolvedValue([{ ...quoted, quote: { ...quoted.quote, feeSat: 600 } }]);
  mockFeeOptions = [{ speed: 'normal', rate: 2, feeSat: 600, live: false }];
  try {
    const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:fixed' } }} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(screen.getByText(/This RGB wallet has no bitcoin for fees/)).toBeTruthy();
    expect(screen.queryByLabelText('Send 100 sats')).toBeNull();
    expect(executePaymentOffer).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(screen.getByText('Refresh transfer')); });
    expect(screen.queryByText(/This RGB wallet has no bitcoin for fees/)).toBeNull();
    expect(screen.getByLabelText('Send 100 sats')).toBeTruthy();
  } finally { mockFeeOptions = null; }
});

test('a definite RGB failure explains the cause and saves it for reopening', async () => {
  const { inspectRgbRequest, prepareRgbRequest } = require('../services/kaleidoPay/connect');
  const { PaymentNotSentError } = require('../services/kaleidoPay');
  const { updatePaymentAttempt } = require('../services/kaleidoPay/attempts');
  const asset = { id: 'rgb-usd', ticker: 'USD', precision: 2, amount: 125, available: 500 };
  inspectRgbRequest.mockResolvedValue({ asset, choices: [] });
  prepareRgbRequest.mockResolvedValue(asset);
  (previewInput as jest.Mock).mockResolvedValueOnce({ ...mockPreview, code: { kind: 'rgb', raw: 'rgb:any' }, request: { ...mockPreview.request, asset } });
  (quotePaymentOffers as jest.Mock).mockResolvedValue([offer('rgb-asset', 125)]);
  (executePaymentOffer as jest.Mock).mockRejectedValueOnce(new PaymentNotSentError('Not enough bitcoin for the network fee.'));
  const screen = render(<SendScreen navigation={nav()} route={{ params: { prefilledAddress: 'rgb:any' } }} />);
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  await act(async () => { pay(screen, 'Send 125 sats'); });
  expect(screen.getByText('Not enough bitcoin for the network fee. Nothing was sent.')).toBeTruthy();
  expect(updatePaymentAttempt).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'failed', detail: 'Not enough bitcoin for the network fee. Nothing was sent.' }));
});

test('reopening a failed RGB payment shows its saved cause without expanding details', async () => {
  const { loadPaymentAttempt } = require('../services/kaleidoPay/attempts');
  loadPaymentAttempt.mockResolvedValueOnce({ id: 'failed-rgb', sourceId: 'rgb-asset', provider: 'RGB wallet', status: 'failed', recipient: '1 USDT', total: '1 USDT', detail: 'The invoice has expired. Nothing was sent.', createdAt: Date.now() });
  const screen = render(<SendScreen navigation={nav()} route={{ params: { resumePayment: true, paymentAttemptId: 'failed-rgb' } }} />);
  await act(async () => {});
  expect(screen.getByText('The invoice has expired. Nothing was sent.')).toBeTruthy();
  expect(screen.getByText('Review transfer')).toBeTruthy();
});

test('an empty wallet is told to receive first instead of being asked for an amount', async () => {
  mockState = { ...baseState(), wallet: { activeWallet: { id: 1 }, btcBalance: { byProtocol: { SPARK: { confirmed: 0, unconfirmed: 0, total: 0 } } } } };
  const navigation = nav();
  const screen = render(<SendScreen navigation={navigation} route={{ params: { prefilledAddress: 'spark1recipient' } }} />);
  await act(async () => {});
  expect(screen.queryByText('Amount to send')).toBeNull();
  expect(screen.getByText('Your wallet is empty')).toBeTruthy();
  expect(screen.queryByText('Ready to pay')).toBeNull();
  fireEvent.press(screen.getByText('Receive bitcoin'));
  expect(navigation.navigate).toHaveBeenCalledWith('Receive');
  mockState = baseState();
});

test('an RGB send that needs a slot asks first, with what it costs', async () => {
  const { Alert } = require('react-native');
  const screen = render(<SendScreen navigation={nav()} route={{ params: {} }} />);
  await act(async () => {});
  const plan = { num: 3, size: 1000, feeSat: 478, feeRate: 2 };
  for (const [button, answer] of [['Cancel', false], ['Prepare and send', true]] as const) {
    const asked = mockAskSlots(plan);
    const [, message, buttons] = jest.mocked(Alert.alert).mock.lastCall as any;
    expect(message).toMatch(/3,000 sats.*478 sats/);
    buttons.find((b: any) => b.text === button).onPress();
    await expect(asked).resolves.toBe(answer);
  }
  screen.unmount();
  expect(mockAskSlots).toBeNull();
});
