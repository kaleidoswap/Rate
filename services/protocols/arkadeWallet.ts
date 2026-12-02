import type { Wallet } from '@arkade-os/sdk';

/**
 * The @arkade-os/sdk wallet behind the engine's ArkadeWdkAdapter. The engine keeps
 * it private (`rawWallet`, a getter that throws while disconnected), so the app
 * reads it here only, typed: an SDK API change then fails the typecheck instead
 * of a payment.
 */
export function arkadeWalletOf(adapter: unknown): Wallet | null {
  try {
    return ((adapter as { rawWallet?: Wallet | null } | null | undefined)?.rawWallet) ?? null;
  } catch {
    return null;
  }
}

/** Like {@link arkadeWalletOf}, but throws `message` when Arkade isn't connected. */
export function requireArkadeWallet(adapter: unknown, message = 'Connect Arkade first.'): Wallet {
  const wallet = arkadeWalletOf(adapter);
  if (!wallet) throw new Error(message);
  return wallet;
}

/** The Ark server URL the wallet's operator provider talks to; not part of the SDK's typed surface. */
export function arkadeServerUrlOf(adapter: unknown): string | undefined {
  const wallet = arkadeWalletOf(adapter) as unknown as { arkProvider?: { serverUrl?: string } } | null;
  return wallet?.arkProvider?.serverUrl;
}
