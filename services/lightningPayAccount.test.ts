jest.mock('./protocols', () => ({ protocolManager: { getAdapterIfAvailable: jest.fn() }, rgbNodeConnected: jest.fn(() => false) }));
import { protocolManager, rgbNodeConnected } from './protocols';
import { lightningPayCandidates, lightningPayShortfall, pickLightningPayAccount, type LightningPayCandidate } from './lightningPayAccount';

const account = (protocol: LightningPayCandidate['protocol'], connected: boolean, spendableSat?: number): LightningPayCandidate =>
  ({ protocol, name: protocol, connected, spendableSat });

test('an empty Arkade never pays while Spark holds the amount', () => {
  const candidates = [account('SPARK', true, 50_000), account('ARKADE', true, 0)];
  expect(pickLightningPayAccount(1_000, candidates)?.protocol).toBe('SPARK');
  // Order of connection plays no part: the same answer with Arkade listed first.
  expect(pickLightningPayAccount(1_000, [...candidates].reverse())?.protocol).toBe('SPARK');
});

test('the most direct account that holds the amount pays, and a funded bridge pays when Spark cannot', () => {
  expect(pickLightningPayAccount(1_000, [account('SPARK', true, 500), account('ARKADE', true, 5_000)])?.protocol).toBe('ARKADE');
  expect(pickLightningPayAccount(1_000, [account('SPARK', false, 50_000), account('ARKADE', true, 5_000)])?.protocol).toBe('ARKADE');
});

test('an unread balance is tried only when no account is known to hold enough', () => {
  expect(pickLightningPayAccount(1_000, [account('SPARK', true), account('ARKADE', true, 5_000)])?.protocol).toBe('ARKADE');
  expect(pickLightningPayAccount(1_000, [account('SPARK', true), account('ARKADE', true, 0)])?.protocol).toBe('SPARK');
});

test('nothing able to pay is said in plain words', () => {
  const candidates = [account('SPARK', true, 300), account('ARKADE', true, 0)];
  expect(pickLightningPayAccount(1_000, candidates)).toBeNull();
  expect(lightningPayShortfall(1_000, candidates)).toBe('Not enough bitcoin to send 1,000 sats. SPARK has 300 sats.');
  expect(lightningPayShortfall(1_000, [account('SPARK', false, 300)])).toBe('No account that pays Lightning is connected.');
});

test('candidates come from the connected adapters and their confirmed balances; RGB counts only as a node', () => {
  (protocolManager.getAdapterIfAvailable as jest.Mock).mockImplementation((p: string) => (p === 'SPARK' || p === 'ARKADE' ? { isConnected: () => true } : undefined));
  const list = lightningPayCandidates({ SPARK: { confirmed: 2_000 }, RGB: { confirmed: 9_000 }, ARKADE: { confirmed: 0 } });
  expect(list.map(c => [c.protocol, c.connected, c.spendableSat])).toEqual([
    ['SPARK', true, 2_000], ['RGB_LN', false, 9_000], ['BARK', false, undefined], ['ARKADE', true, 0],
  ]);
  (rgbNodeConnected as jest.Mock).mockReturnValue(true);
  expect(lightningPayCandidates({ RGB: { confirmed: 9_000 } }).find(c => c.protocol === 'RGB_LN')?.connected).toBe(true);
});
