import { rgbInvoiceDisplay } from './rgb-invoice-display';

const invoice = (id: string, query = '?expiry=1798677169&endpoints=rpcs://proxy.example/json-rpc') => `rgb:~/~/~/sbc:wvout:${id}${query}`;

it('shows the part that differs between two invoices, not the shared prefix and proxy', () => {
  const a = rgbInvoiceDisplay(invoice('BYk5NaaaaaaaaaaaaaaaaaRQkJAQ'))!;
  const b = rgbInvoiceDisplay(invoice('Befnbbbbbbbbbbbbbbbbbbbntrq6lg'))!;
  expect(a).toEqual({ recipient: 'BYk5Naaa…aRQkJAQ', expiresAt: 1798677169000 });
  expect(b.recipient).not.toBe(a.recipient);
  expect(a.recipient).not.toMatch(/json-rpc|wvout/);
});
it('leaves the expiry out when the invoice has none', () => {
  expect(rgbInvoiceDisplay(invoice('BYk5NaaaaaaaaaaaaaaaaaRQkJAQ', ''))).toEqual({ recipient: 'BYk5Naaa…aRQkJAQ' });
});
it.each([undefined, '', 'lnbc1abc', 'rgb:short', 'rgb:~/~/~/tiny'])('ignores what is not a readable RGB invoice (%s)', value => {
  expect(rgbInvoiceDisplay(value)).toBeNull();
});
