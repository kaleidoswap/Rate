// Looks again at Flashnet swaps the provider had not confirmed when the app
// last saw them, and records what became of them. Mounted once, next to the
// other recovery components in App.tsx; renders nothing.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { updateHistoryEntry, type SwapExecution } from '../store/slices/swapSlice';
import { canCheckFlashnetSwap, checkFlashnetSwap } from '../services/orchestra/flashnetSwapStatus';

const RECHECK_MS = 60_000;

/** One pass over the unconfirmed swaps that can be asked about. Exported for the detail sheet's "Check again". */
export async function recheckFlashnetSwap(
  swap: SwapExecution,
  dispatch: ReturnType<typeof useAppDispatch>,
): Promise<{ status: 'completed' | 'failed' | 'pending'; message?: string }> {
  if (!canCheckFlashnetSwap(swap.provider_order)) return { status: 'pending' };
  const result = await checkFlashnetSwap(swap.provider_order);
  dispatch(updateHistoryEntry({
    rfq_id: swap.rfq_id,
    patch: {
      provider_order: result.order,
      ...(result.status !== 'pending' ? { status: result.status } : {}),
      ...(result.status === 'failed' ? { error_message: result.message } : {}),
      ...(result.status === 'completed' ? { error_message: undefined } : {}),
    },
  }));
  return { status: result.status, message: result.message };
}

export function FlashnetSwapRecovery() {
  const dispatch = useAppDispatch();
  const history = useAppSelector(state => state.swap.swapHistory);
  const unlocked = useAppSelector(state => state.wallet.isUnlocked);
  const open = (history ?? []).filter(swap => swap.venue === 'flashnet' && swap.status === 'pending' && canCheckFlashnetSwap(swap.provider_order));
  const openRef = useRef(open);
  openRef.current = open;
  const running = useRef(false);
  const count = open.length;

  useEffect(() => {
    if (!unlocked || count === 0) return;
    const pass = async () => {
      if (running.current) return;
      running.current = true;
      try {
        for (const swap of openRef.current) await recheckFlashnetSwap(swap, dispatch).catch(() => undefined);
      } finally { running.current = false; }
    };
    void pass();
    const timer = setInterval(() => { void pass(); }, RECHECK_MS);
    const subscription = AppState?.addEventListener?.('change', state => { if (state === 'active') void pass(); });
    return () => { clearInterval(timer); subscription?.remove(); };
  }, [unlocked, count, dispatch]);

  return null;
}
