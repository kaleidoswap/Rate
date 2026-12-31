/** What a person can compare in an RGB invoice: its recipient and expiry. */
export interface RgbInvoiceDisplay {
  /** Shortened recipient ID; the part that differs between two invoices. */
  recipient?: string;
  /** Unix milliseconds, when the invoice carries one. */
  expiresAt?: number;
}

/**
 * Reads the wallet decoder's result, never text cut out of the invoice, so the
 * review can't name a different recipient than the one that is paid.
 */
export function rgbInvoiceDisplay(decoded: { recipient_id?: unknown; expiration_timestamp?: unknown } | null | undefined): RgbInvoiceDisplay {
  const id = typeof decoded?.recipient_id === 'string' ? decoded.recipient_id.split(':').pop()! : '';
  const expiry = Number(decoded?.expiration_timestamp);
  return {
    ...(id.length >= 16 ? { recipient: `${id.slice(0, 8)}…${id.slice(-7)}` } : {}),
    ...(Number.isSafeInteger(expiry) && expiry > 0 ? { expiresAt: expiry * 1000 } : {}),
  };
}
