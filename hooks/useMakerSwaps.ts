import { useCallback, useEffect, useRef, useState } from 'react';
import { arkadeSideOpen, followArkadeSwaps } from '../services/arkadeSwaps';
import { activeWalletSwaps, advanceOpenSwaps, needsWork } from '../services/makerSwaps';
import { isMakerSwapOpen, lightningInvoiceSats, loadMakerV2Swaps } from '../services/makerV2';
import { settleMakerSwapsNow } from '../services/makerV2SettlementLive';
import { makerSwapRows, type MakerSwapRow } from '../utils/maker-swap-progress';

const PASS_MS = 10_000;

/** This network's maker swaps, kept moving while the screen is open. `onMoved` runs when one changes state. */
export function useMakerSwaps(network: string, enabled: boolean, onMoved: () => void): { swaps: MakerSwapRow[]; reload: () => Promise<void> } {
  const [swaps, setSwaps] = useState<MakerSwapRow[]>([]);
  const moved = useRef(onMoved);
  moved.current = onMoved;
  const labels = useRef(new Map<string, string>());
  const alive = useRef(true);
  const reload = useCallback(async () => {
    const [lightning, onchain] = await Promise.all([loadMakerV2Swaps(), activeWalletSwaps()]);
    if (!alive.current) return;
    const rows = makerSwapRows({ lightning, onchain, network, now: Date.now(), lightningSatsOf: swap => lightningInvoiceSats(swap.invoice) });
    const changed = rows.some(row => labels.current.has(row.id) && labels.current.get(row.id) !== row.label);
    labels.current = new Map(rows.map(row => [row.id, row.label]));
    setSwaps(rows);
    if (changed) moved.current();
  }, [network]);
  useEffect(() => {
    alive.current = true;
    if (!enabled) { setSwaps([]); return; }
    let running = false;
    const pass = async () => {
      if (running) return;
      running = true;
      try {
        await reload();
        // Each kind on its own: one that cannot run now must not hold the other.
        const work: Promise<void>[] = [];
        if ((await loadMakerV2Swaps()).some(isMakerSwapOpen)) work.push(settleMakerSwapsNow());
        const onchain = await activeWalletSwaps();
        if (onchain.some(needsWork)) work.push(advanceOpenSwaps());
        if (onchain.some(arkadeSideOpen)) work.push(followArkadeSwaps());
        if (work.length) { await Promise.allSettled(work); await reload(); }
      } catch { /* the next pass tries again */ } finally { running = false; }
    };
    void pass();
    const timer = setInterval(() => { void pass(); }, PASS_MS);
    return () => { alive.current = false; clearInterval(timer); };
  }, [enabled, reload]);
  return { swaps, reload };
}
