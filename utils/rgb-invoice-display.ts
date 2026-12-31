/** What a person can compare in an RGB invoice: its recipient and expiry. Display only, never used to pay. */
export interface RgbInvoiceDisplay {
  /** Shortened recipient ID; the part that differs between two invoices. */
  recipient: string;
  /** Unix milliseconds, when the invoice carries one. */
  expiresAt?: number;
}

/** rgb:contract/schema/amount/<chain>:<kind>:<recipient>?expiry=…; null when it doesn't read like one. */
export function rgbInvoiceDisplay(invoice: string | undefined): RgbInvoiceDisplay | null {
  const text = invoice?.trim() ?? '';
  if (!/^rgb:/i.test(text)) return null;
  const [path, query = ''] = text.split('?', 2);
  const id = path.split('/').pop()!.split(':').pop()!;
  if (!path.includes('/') || id.length < 16) return null;
  const expiry = Number(/(?:^|&)expiry=(\d+)(?:&|$)/.exec(query)?.[1]);
  return {
    recipient: `${id.slice(0, 8)}…${id.slice(-7)}`,
    ...(Number.isSafeInteger(expiry) && expiry > 0 ? { expiresAt: expiry * 1000 } : {}),
  };
}
