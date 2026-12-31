import { rgbInvoiceDisplay } from './rgb-invoice-display';

it('shows the part of the decoded recipient that differs between two invoices', () => {
  expect(rgbInvoiceDisplay({ recipient_id: 'sbc:wvout:BYk5NaaaaaaaaaaaaaaaaaRQkJAQ', expiration_timestamp: 1798677169 }))
    .toEqual({ recipient: 'BYk5Naaa…aRQkJAQ', expiresAt: 1798677169000 });
  expect(rgbInvoiceDisplay({ recipient_id: 'Befnbbbbbbbbbbbbbbbbbbbntrq6lg' })).toEqual({ recipient: 'Befnbbbb…ntrq6lg' });
});
it.each([undefined, null, {}, { recipient_id: 'tiny', expiration_timestamp: 0 }])('shows nothing the decoder did not give (%p)', value => {
  expect(rgbInvoiceDisplay(value)).toEqual({});
});
