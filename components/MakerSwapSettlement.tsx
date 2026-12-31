// Finishes swaps with the KaleidoSwap maker in the background (claims a confirmed lockup, takes
// back an expired one) and follows moves between the wallet's own accounts. Mounted once in App.tsx; renders nothing.
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAppSelector } from '../store/hooks';
import { useFeature } from '../hooks/useFeature';
import { advanceOpenSwaps } from '../services/makerSwaps';
import { followArkadeSwaps } from '../services/arkadeSwaps';
import { followMoves } from '../services/moveFunds';
import { loadMakerV2Swaps } from '../services/makerV2';
import { needsSettlement } from '../services/makerV2Settlement';
import { settleMakerSwapsNow } from '../services/makerV2SettlementLive';

const PASS_MS = 60_000;

export function MakerSwapSettlement() {
  const unlocked = useAppSelector(state => state.wallet.isUnlocked);
  const enabled = useFeature('makerSwaps');
  useEffect(() => {
    if (!unlocked) return;
    let stopped = false;
    const pass = async () => {
      if (stopped) return;
      void followMoves().catch(() => undefined);
      if (!enabled) return;
      void followArkadeSwaps().catch(() => undefined);
      // No saved swap with work left: no network call at all.
      const open = (await loadMakerV2Swaps().catch(() => [])).some(needsSettlement);
      if (open && !stopped) void settleMakerSwapsNow().catch(() => undefined);
      if (!stopped) await advanceOpenSwaps().catch(() => undefined); // the wallet may not be connected yet
    };
    void pass();
    const timer = setInterval(() => { void pass(); }, PASS_MS);
    const subscription = AppState?.addEventListener?.('change', state => { if (state === 'active') void pass(); });
    return () => { stopped = true; clearInterval(timer); subscription?.remove(); };
  }, [unlocked, enabled]);
  return null;
}
