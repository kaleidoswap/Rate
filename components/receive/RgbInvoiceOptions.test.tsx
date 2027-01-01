import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { RgbInvoiceOptions, rgbInvoiceSummary } from './RgbInvoiceOptions';
import { DEFAULT_RGB_RECEIVE_OPTIONS, rgbReceiveSupport } from '../../utils/rgb-receive';

const onClose = jest.fn();
const all = rgbReceiveSupport({ protocolName: 'RGB_L1', listUnspents: jest.fn(), createRgbUtxos: jest.fn() });
const nwc = rgbReceiveSupport({ walletType: () => 'rln' });

test('the summary names expiry and type, and confirmations only above one', () => {
  expect(rgbInvoiceSummary(all, DEFAULT_RGB_RECEIVE_OPTIONS, 3600)).toEqual(['1 hour', 'Standard']);
  expect(rgbInvoiceSummary(all, { kind: 'blinded', durationSeconds: 86_400, minConfirmations: 3 }, 3600)).toEqual(['1 day', 'Private', '3 confirmations']);
  expect(rgbInvoiceSummary(all, { ...DEFAULT_RGB_RECEIVE_OPTIONS, durationSeconds: 600 }, 3600, true)).toEqual(['30 min', 'Standard']);
});

test('only loads slots when Private is selected', () => {
  const onLoad = jest.fn();
  const onChange = jest.fn();
  const screen = render(<RgbInvoiceOptions onClose={onClose} support={all} options={DEFAULT_RGB_RECEIVE_OPTIONS} onChange={onChange}
    requestExpirySeconds={3600} utxos={null} onLoadUtxos={onLoad} onCreateUtxos={jest.fn()} />);
  expect(screen.getByText('Invoice type')).toBeTruthy();
  expect(onLoad).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Private'));
  expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_RGB_RECEIVE_OPTIONS, kind: 'blinded' });
  expect(onLoad).toHaveBeenCalledTimes(1);
});

test('Private with no free slot warns and offers to add some', () => {
  const onChange = jest.fn();
  const onCreate = jest.fn();
  const screen = render(<RgbInvoiceOptions onClose={onClose} support={all} options={{ ...DEFAULT_RGB_RECEIVE_OPTIONS, kind: 'blinded' }} onChange={onChange}
    requestExpirySeconds={3600} utxos={{ loading: false, list: [{ outpoint: 'aa:0', sats: 1000, colorable: true, allocations: 1, pending: 0, assets: [] }] }}
    onLoadUtxos={jest.fn()} onCreateUtxos={onCreate} />);
  expect(screen.getByText('No free receive slot')).toBeTruthy();
  fireEvent.press(screen.getByText('1 day'));
  expect(onChange).toHaveBeenCalledWith({ kind: 'blinded', durationSeconds: 86_400, minConfirmations: 1 });
  fireEvent.press(screen.getByText('Add slots'));
  expect(onCreate).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});

test('the node over NWC offers invoice kind, expiry and confirmations without local UTXOs', () => {
  const screen = render(<RgbInvoiceOptions onClose={onClose} support={nwc} options={DEFAULT_RGB_RECEIVE_OPTIONS} onChange={jest.fn()}
    requestExpirySeconds={3600} utxos={null} onLoadUtxos={jest.fn()} />);
  expect(screen.getByText('Invoice type')).toBeTruthy();
  expect(screen.getByText('Standard')).toBeTruthy();
  expect(screen.getByText('Private')).toBeTruthy();
  expect(screen.queryByText('Add slots')).toBeNull();
  expect(screen.getByText('Expires in')).toBeTruthy();
  expect(screen.getByText('10 min')).toBeTruthy();
  expect(screen.getByText('Confirmations')).toBeTruthy();
});

test('proxy v1 uses a 30 minute minimum in the inline picker', () => {
  const onChange = jest.fn();
  const options = { ...DEFAULT_RGB_RECEIVE_OPTIONS, durationSeconds: 600 };
  const screen = render(<RgbInvoiceOptions onClose={onClose} support={all} options={options} onChange={onChange}
    requestExpirySeconds={3600} proxyV1 utxos={null} onLoadUtxos={jest.fn()} />);
  expect(screen.queryByLabelText('10 min')).toBeNull();
  expect(screen.getByLabelText('30 min').props.accessibilityState.selected).toBe(true);
  fireEvent.press(screen.getByLabelText('30 min'));
  expect(onChange).toHaveBeenCalledWith({ ...options, durationSeconds: 1800 });
});

test('both types explain themselves in plain words, and Private shows its free slots', () => {
  const list = [0, 1].map(pending => ({ outpoint: `aa:${pending}`, sats: 1000, colorable: true, allocations: 0, pending, assets: [] }));
  const props = { onClose, support: all, onChange: jest.fn(), requestExpirySeconds: 3600, onLoadUtxos: jest.fn(), onCreateUtxos: jest.fn() };
  const screen = render(<RgbInvoiceOptions {...props} options={{ ...DEFAULT_RGB_RECEIVE_OPTIONS, kind: 'blinded' }} utxos={{ loading: false, list }} />);
  expect(screen.getByText('Works right away. The sender sees the bitcoin address you receive on.')).toBeTruthy();
  expect(screen.getByText('Hides that address from the sender. Uses a free receive slot.')).toBeTruthy();
  expect(screen.getByText('1 free now.')).toBeTruthy();
  expect(screen.queryByText('Add slots')).toBeNull();
  expect(screen.queryByText(/blinded|witness|UTXO/i)).toBeNull();
  expect(screen.getByLabelText('Private').props.accessibilityState.checked).toBe(true);
});

test('slots that cannot be read can be read again', () => {
  const onLoadUtxos = jest.fn();
  const screen = render(<RgbInvoiceOptions onClose={onClose} support={all} options={{ ...DEFAULT_RGB_RECEIVE_OPTIONS, kind: 'blinded' }} onChange={jest.fn()}
    requestExpirySeconds={3600} utxos={{ loading: false, error: 'Could not read the slots.' }} onLoadUtxos={onLoadUtxos} />);
  expect(screen.getByText('Could not read the slots.')).toBeTruthy();
  fireEvent.press(screen.getByText('Try again'));
  expect(onLoadUtxos).toHaveBeenCalledTimes(1);
});
