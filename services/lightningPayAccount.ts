/**
 * Which account pays a Lightning invoice when the user has not chosen one
 * (a zap, a quick payment to a contact).
 *
 * The protocol manager's "active protocol" is whichever account connected
 * first at startup, with or without funds, so paying through it can pick an
 * empty account while another one holds the money. This picks by what the
 * accounts hold instead.
 */
import { protocolManager, rgbNodeConnected } from './protocols';

export type LightningPayAccount = 'SPARK' | 'RGB_LN' | 'BARK' | 'ARKADE';

export interface LightningPayCandidate {
  protocol: LightningPayAccount;
  name: string;
  connected: boolean;
  /** Spendable sats; undefined while the balance has not been read yet. */
  spendableSat?: number;
}

type Balances = Partial<Record<string, { confirmed?: number } | undefined>> | undefined;

/**
 * Most direct first: Spark and the RGB Lightning node pay an invoice
 * themselves; Bark and Arkade reach Lightning through their own bridge.
 */
const ORDER: { protocol: LightningPayAccount; name: string; balanceKey: string }[] = [
  { protocol: 'SPARK', name: 'Spark', balanceKey: 'SPARK' },
  { protocol: 'RGB_LN', name: 'RGB Lightning node', balanceKey: 'RGB' },
  { protocol: 'BARK', name: 'Bark', balanceKey: 'BARK' },
  { protocol: 'ARKADE', name: 'Arkade', balanceKey: 'ARKADE' },
];

/** The connected accounts that can pay Lightning, with what the wallet knows of their balance. */
export function lightningPayCandidates(byProtocol: Balances): LightningPayCandidate[] {
  return ORDER.map(({ protocol, name, balanceKey }) => {
    // The 'RGB' balance is the node's only while a node is the RGB account; the wallet on this phone has no Lightning.
    const connected = protocol === 'RGB_LN'
      ? rgbNodeConnected()
      : !!protocolManager.getAdapterIfAvailable(protocol)?.isConnected();
    const confirmed = byProtocol?.[balanceKey]?.confirmed;
    return { protocol, name, connected, spendableSat: typeof confirmed === 'number' ? confirmed : undefined };
  });
}

/**
 * The first connected account, in order, that holds `amountSats`. An account
 * whose balance is not known yet is tried only when no account is known to
 * hold enough. Null when nothing connected can pay.
 */
export function pickLightningPayAccount(amountSats: number, candidates: LightningPayCandidate[]): LightningPayCandidate | null {
  const connected = candidates.filter(c => c.connected);
  return connected.find(c => c.spendableSat !== undefined && c.spendableSat >= amountSats)
    ?? connected.find(c => c.spendableSat === undefined)
    ?? null;
}

/** Why nothing can pay, in the user's terms. */
export function lightningPayShortfall(amountSats: number, candidates: LightningPayCandidate[]): string {
  const connected = candidates.filter(c => c.connected);
  if (!connected.length) return 'No account that pays Lightning is connected.';
  const richest = connected.reduce((a, b) => ((b.spendableSat ?? 0) > (a.spendableSat ?? 0) ? b : a));
  return `Not enough bitcoin to send ${amountSats.toLocaleString('en-US')} sats. ${richest.name} has ${(richest.spendableSat ?? 0).toLocaleString('en-US')} sats.`;
}
