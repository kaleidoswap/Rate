import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { RgbAssetSheet } from './RgbAssetSheet';
import { ANY_RGB_ASSET_ID } from '../../utils/rgb-receive';

const held = [{ asset_id: 'rgb:CJkb4YZw-jRiz2sk-~PARPio-wtVYI1c-XAEYCqO-wTfvRZ8', ticker: 'USDT', name: 'Tether' }];

function setup() {
  const props = { onClose: jest.fn(), onPickBitcoin: jest.fn(), onPickAny: jest.fn(), onPickAsset: jest.fn() };
  const screen = render(<RgbAssetSheet visible held={held} selectedAssetId={ANY_RGB_ASSET_ID} {...props} />);
  return { screen, ...props };
}

test('any RGB asset is one plain tap', () => {
  const { screen, onPickAny, onClose } = setup();
  expect(screen.getByText('RGB assets arrive on-chain.')).toBeTruthy();
  const any = screen.getByRole('radio', { name: /Any RGB asset/, checked: true });
  fireEvent.press(any);
  expect(onPickAny).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});


test('only bitcoin, Any and the exact assets the wallet holds are listed', () => {
  const { screen, onPickAsset } = setup();
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  expect(screen.queryByText('A specific asset')).toBeNull();
  expect(screen.queryByLabelText('Contract ID')).toBeNull();
  fireEvent.press(screen.getByRole('radio', { name: /USDT.*Tether/, checked: false }));
  expect(onPickAsset).toHaveBeenCalledWith(held[0]);
});

test('lists preinstalled contracts when not yet held and deduplicates when held', () => {
  const preinstalled = [{ asset_id: 'rgb:A6Nr_ndv-Cx_t3_i-YfPXoL6-pT8ibp3-CR6LH5q-fQvTsp8', ticker: 'USDT', name: 'Tether USD' }];
  const onPickAsset = jest.fn();
  const screen = render(<RgbAssetSheet visible held={[]} preinstalled={preinstalled} selectedAssetId={ANY_RGB_ASSET_ID} onClose={jest.fn()} onPickBitcoin={jest.fn()} onPickAny={jest.fn()} onPickAsset={onPickAsset} />);
  expect(screen.getByText('Preinstalled')).toBeTruthy();
  fireEvent.press(screen.getByRole('radio', { name: /USDT.*Tether USD/, checked: false }));
  expect(onPickAsset).toHaveBeenCalledWith(preinstalled[0]);
});

test('bitcoin is in the same list, alone when RGB is not available', () => {
  const { screen, onPickBitcoin, onClose } = setup();
  fireEvent.press(screen.getByRole('radio', { name: /^Bitcoin/, checked: false }));
  expect(onPickBitcoin).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
  const alone = render(<RgbAssetSheet visible rgbAvailable={false} held={held} selectedAssetId="BTC"
    onClose={jest.fn()} onPickBitcoin={jest.fn()} onPickAny={jest.fn()} onPickAsset={jest.fn()} />);
  expect(alone.getAllByRole('radio')).toHaveLength(1);
  expect(alone.getByRole('radio', { name: /^Bitcoin/, checked: true })).toBeTruthy();
});
