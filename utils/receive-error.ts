/**
 * Plain wording for a receive request that failed to prepare.
 * RGB failures keep the RGB mapper. Every other account must show its own cause:
 * the RGB mapper's fallback talks about cancelling a transfer, which is unrelated.
 */
import { rgbReceiveErrorMessage } from './rgb-receive';

export function receivePrepareErrorMessage(
  message: string,
  opts: { rgb: boolean; advanced: boolean; onDevice: boolean },
): string {
  if (opts.rgb) return rgbReceiveErrorMessage(message, { advanced: opts.advanced, onDevice: opts.onDevice });
  if (/was cancelled|canceled/i.test(message)) return 'The receive request stopped before the wallet answered. Try again.';
  if (/timed out|timeout/i.test(message)) return 'The wallet took too long to prepare this request. Try again.';
  if (/Network request failed|Failed to fetch|network/i.test(message)) return 'Couldn’t reach the network. Check your connection and try again.';
  if (/not connected|disconnected/i.test(message)) return 'This account is not connected. Reconnect it in Settings and try again.';
  const plain = message.replace(/^Failed to generate address:\s*/i, '').trim();
  if (plain && plain.length < 180 && !/undefined is not|Cannot read propert/i.test(plain)) return plain;
  return 'The receive request couldn’t be created. Try again.';
}
