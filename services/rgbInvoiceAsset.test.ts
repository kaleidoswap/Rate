jest.mock('./protocols', () => ({}));
import { nameInvoiceAsset, rgbTransferCheck } from './rgbWallet';

const ASSET = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV';
const OPEN = 'rgb:~/~/~/sbc:wvout:abc?expiry=1&endpoints=x';
const NAMED = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV/~/~/sbc:wvout:abc?expiry=1&endpoints=x';
const request = { recipient_id: 'sbc:wvout:abc', assignment: { type: 'Any' }, expiration_timestamp: 1, transport_endpoints: ['x'] };
const device = (decode: (code: string) => unknown) => ({ protocolName: 'RGB_L1', account: { decodeRgbInvoice: async (code: string) => decode(code) } });

it('names the asset when the wallet reads back the same request', async () => {
  expect(await nameInvoiceAsset(device(code => ({ ...request, asset_id: code === NAMED ? ASSET : null })), OPEN, ASSET)).toBe(NAMED);
});

it('keeps the original when the named code differs, cannot be read, or already names one', async () => {
  expect(await nameInvoiceAsset(device(code => (code === NAMED ? { ...request, asset_id: ASSET, recipient_id: 'other' } : request)), OPEN, ASSET)).toBe(OPEN);
  expect(await nameInvoiceAsset(device(code => (code === NAMED ? { ...request, asset_id: null } : request)), OPEN, ASSET)).toBe(OPEN);
  expect(await nameInvoiceAsset(device(() => { throw new Error('bad'); }), OPEN, ASSET)).toBe(OPEN);
  expect(await nameInvoiceAsset(device(() => request), NAMED, ASSET)).toBe(NAMED);
});

it('reports a running check of RGB transfers, and its end even when it fails', async () => {
  expect(rgbTransferCheck({ protocolName: 'RGB_L1', account: { transferCheck: () => null } })).toBeNull();
  await expect(rgbTransferCheck({ protocolName: 'RGB_L1', account: { transferCheck: () => Promise.reject(new Error('x')) } })).resolves.toBeUndefined();
});
