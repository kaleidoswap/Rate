/**
 * Must load before wallet SDKs.
 *
 * Arkade settle encodes a PSBT with @scure/base. That coder calls
 * String.prototype.isWellFormed. On this Hermes build the method is reported as
 * a function, but calling it throws "undefined is not a function", and the
 * confirmed boarding output never becomes spendable.
 *
 * @scure/base also selects TextEncoder when its module starts, so a missing
 * encode() has to be replaced before that import.
 */
function installWellFormed(): void {
  try {
    if (typeof ''.isWellFormed === 'function' && 'psbt'.isWellFormed() === true) return;
  } catch { /* replace a method that exists but cannot be called */ }
  Object.defineProperty(String.prototype, 'isWellFormed', {
    configurable: true,
    writable: true,
    value(this: string) {
      try { return encodeURI(String(this)) !== null; } catch { return false; }
    },
  });
}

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

installWellFormed();
installTextEncoding();
