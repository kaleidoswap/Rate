import { useCallback, useMemo, useState } from 'react';
import { Alert } from '../../utils/appAlert';
import { feedback } from '../../utils/feedback';
import { listRgbUtxos, summarizeUtxos, type RgbUtxo } from '../../utils/rgb-receive';
import { rgbWalletErrorMessage, rgbWalletSupport, type RgbTransfer } from '../../utils/rgb-wallet';
import { cancelRgbTransfer, listRgbTransfers } from '../../services/rgbWallet';

/** The RGB wallet's outputs by use, and the unpaid invoices that can be cancelled. */
export function useRgbSlots(adapter: any, onChanged?: () => void) {
  const support = rgbWalletSupport(adapter);
  const [state, setState] = useState<{ loading: boolean; error?: string; list?: RgbUtxo[] }>({ loading: false });
  const [unpaidInvoices, setUnpaidInvoices] = useState<RgbTransfer[]>([]);
  const [cancellingUnpaid, setCancellingUnpaid] = useState(false);

  const load = useCallback(async () => {
    if (!support.listUtxos) return;
    setState(s => ({ ...s, loading: true, error: undefined }));
    try {
      const [list, transfers] = await Promise.all([
        listRgbUtxos(adapter),
        support.listTransfers && support.cancelTransfer
          ? listRgbTransfers(adapter, null).catch(() => [] as RgbTransfer[])
          : Promise.resolve([] as RgbTransfer[]),
      ]);
      setState({ loading: false, list });
      setUnpaidInvoices(
        transfers.filter(tr => tr.status === 'waiting-counterparty' && tr.direction === 'incoming' && tr.batchTransferIdx != null),
      );
    } catch {
      setState({ loading: false, error: 'Couldn’t load your slots. Pull to try again.' });
    }
  }, [adapter, support.listUtxos, support.listTransfers, support.cancelTransfer]);

  const cancelUnpaidInvoices = (invoices = unpaidInvoices) => {
    if (!invoices.length || cancellingUnpaid) return;
    feedback.select();
    const count = invoices.length;
    Alert.alert(
      `Cancel ${count} unpaid invoice${count === 1 ? '' : 's'}?`,
      'This cancels unpaid RGB receive requests and frees their reserved slots so you can reuse them right away.',
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Free slots',
          style: 'destructive',
          onPress: async () => {
            setCancellingUnpaid(true);
            try {
              const seen = new Set<number>();
              for (const tr of invoices) {
                if (tr.batchTransferIdx == null || seen.has(tr.batchTransferIdx)) continue;
                seen.add(tr.batchTransferIdx);
                await cancelRgbTransfer(adapter, tr.batchTransferIdx);
              }
              feedback.success();
              onChanged?.();
              await load();
            } catch (e) {
              Alert.alert('Could not free slots', rgbWalletErrorMessage(e, 'cancel'));
            } finally {
              setCancellingUnpaid(false);
            }
          },
        },
      ],
    );
  };

  const summary = useMemo(() => (state.list ? summarizeUtxos(state.list) : null), [state.list]);
  return { support, state, summary, load, unpaidInvoices, cancellingUnpaid, cancelUnpaidInvoices };
}
