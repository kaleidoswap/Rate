/**
 * Must load before wallet SDKs. @scure/base picks TextEncoder once, when its
 * module starts, and Arkade settle encodes the PSBT magic through that coder.
 * A TextEncoder whose encode() is missing throws "undefined is not a function"
 * and the confirmed boarding output never becomes spendable.
 */
function installTextEncoding(): void {
  let usable = false;
  try {
    const Encoder = (global as any).TextEncoder;
    usable = typeof Encoder === 'function' && new Encoder().encode('psbt').length === 4;
  } catch {
    usable = false;
  }
  if (usable) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const polyfill = require('text-encoding');
  (global as any).TextEncoder = polyfill.TextEncoder;
  (global as any).TextDecoder = polyfill.TextDecoder;
}

installTextEncoding();
