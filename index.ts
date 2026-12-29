// Polyfills - must be imported first
import 'react-native-get-random-values';
// Arkade settle encodes a PSBT through @scure/base, which calls TextEncoder.encode.
// Hermes can expose TextEncoder without a working encode, and settle then fails with
// "Writer(magic): TypeError: undefined is not a function" while the boarding output stays unspent.
{
  let usable = false;
  try {
    usable = typeof (global as any).TextEncoder === 'function' && new (global as any).TextEncoder().encode('psbt').length === 4;
  } catch { usable = false; }
  if (!usable) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const polyfill = require('text-encoding');
    (global as any).TextEncoder = polyfill.TextEncoder;
    (global as any).TextDecoder = polyfill.TextDecoder;
  }
}
import { Buffer } from 'buffer';
// @ts-expect-error — no types for this polyfill
import { EventSourcePolyfill } from 'event-source-polyfill';
// Wrap EventSource with longer heartbeat timeout to avoid noisy reconnect errors
(global as any).EventSource = class extends EventSourcePolyfill {
  constructor(url: string, opts?: any) {
    super(url, { ...opts, heartbeatTimeout: 300000 }); // 5 min instead of 45s
  }
};

// Arkade's indexer uses FetchEventSource, which constructs EventTarget. Hermes
// does not provide it, and the missing constructor is logged on every subscribe.
if (typeof (global as any).EventTarget === 'undefined') {
  (global as any).EventTarget = class EventTarget {
    private listeners = new Map<string, Set<(event: any) => void>>();
    addEventListener(type: string, listener: (event: any) => void) {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }
    removeEventListener(type: string, listener: (event: any) => void) {
      this.listeners.get(type)?.delete(listener);
    }
    dispatchEvent(event: { type: string }) {
      this.listeners.get(event.type)?.forEach(listener => listener(event));
      return true;
    }
  };
}

// Make Buffer available globally
if (typeof global !== 'undefined') {
  global.Buffer = Buffer;
}

// Polyfill crypto.getRandomValues
import * as Crypto from 'expo-crypto';
if (typeof crypto === 'undefined') {
  global.crypto = {} as any;
}
if (!global.crypto.getRandomValues) {
  global.crypto.getRandomValues = Crypto.getRandomValues as any;
}

// Global unhandled-promise-rejection guard.
// Defense-in-depth so a stray rejection (e.g. from the on-device AI / QVAC
// pipeline) is logged instead of bubbling up as a red-screen crash. NOTE: a
// Bare worklet that aborts natively (AddonError) runs in a separate runtime and
// CANNOT be caught here — that's why on-device AI is opt-in (off by default).
const globalAny = global as any;
if (globalAny?.HermesInternal?.hasPromise?.() && globalAny.HermesInternal.enablePromiseRejectionTracker) {
  globalAny.HermesInternal.enablePromiseRejectionTracker({
    allRejections: true,
    onUnhandled: (id: number, error: unknown) => {
      console.warn('[unhandledRejection]', id, error);
    },
    onHandled: () => {},
  });
}

// Silence the Arkade ContractWatcher's recoverable reconnect noise. The watcher
// (in @arkade-os/sdk) logs `ContractWatcher connection failed: …` (often
// "subscription not found" — the indexer expired the SSE subscription) on every
// failed re-subscribe, then immediately schedules a reconnect AND runs failsafe
// polling, so Arkade funds are still detected. The per-attempt error is therefore
// non-actionable churn that floods the console. We drop only that exact line and
// pass everything else (including the watcher's terminal "Max reconnection
// attempts reached" error) straight through.
{
  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === 'string' && first.startsWith('ContractWatcher connection failed')) {
      return;
    }
    originalConsoleError(...args);
  };
}

import { registerRootComponent } from 'expo';
import { defineBackgroundPaymentCheck } from './services/paymentNotifications';
import { startWalletStartup } from './utils/walletPerformance';

startWalletStartup();

// The OS can wake a closed app to check for payments; the task must be defined
// before React mounts so it exists in that headless launch too.
defineBackgroundPaymentCheck();

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
