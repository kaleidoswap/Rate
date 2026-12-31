import { useCallback, useEffect, useRef, useState } from 'react';
import { isMakerSwapOpen, loadMakerV2Swaps, type MakerV2SwapRecord } from '../services/makerV2';
import { settleMakerSwapsNow } from '../services/makerV2SettlementLive';
import { makerSwapProgress, visibleMakerSwaps } from '../utils/maker-swap-progress';

const PASS_MS = 10_000;

/** This network's maker swaps, kept moving while the screen is open. `onMoved` runs when one changes state. */
export function useMakerSwaps(network: string, enabled: boolean, onMoved: () => void): { swaps: MakerV2SwapRecord[]; reload: () => Promise<void> } {
  const [swaps, setSwaps] = useState<MakerV2SwapRecord[]>([]);
  const moved = useRef(onMoved);
  moved.current = onMoved;
  const labels = useRef(new Map<string, string>());
  const alive = useRef(true);
  const read = useCallback(async () => {
    const shown = visibleMakerSwaps(await loadMakerV2Swaps(), network, Date.now());
    if (!alive.current) return shown;
    const changed = shown.some(s => labels.current.has(s.id) && labels.current.get(s.id) !== makerSwapProgress(s).label);
    labels.current = new Map(shown.map(s => [s.id, makerSwapProgress(s).label]));
    setSwaps(shown);
    if (changed) moved.current();
    return shown;
  }, [network]);
  const reload = useCallback(async () => { await read(); }, [read]);
  useEffect(() => {
    alive.current = true;
    if (!enabled) { setSwaps([]); return; }
    let running = false;
    const pass = async () => {
      if (running) return;
      running = true;
      try {
        if ((await read()).some(isMakerSwapOpen)) { await settleMakerSwapsNow(); if (alive.current) await read(); }
      } catch { /* the next pass tries again */ } finally { running = false; }
    };
    void pass();
    const timer = setInterval(() => { void pass(); }, PASS_MS);
    return () => { alive.current = false; clearInterval(timer); };
  }, [enabled, read]);
  return { swaps, reload };
}
