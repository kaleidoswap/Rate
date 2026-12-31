import { MOVE_ACCOUNT_NAME, moveRoute, type Move } from '../services/moveFunds';
import { makerMinutes, type MakerSwapRow } from './maker-swap-progress';

const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;

/** A move as the swap status view shows it. */
export function moveRow(move: Move): MakerSwapRow {
  const [from, to] = [MOVE_ACCOUNT_NAME[move.from], MOVE_ACCOUNT_NAME[move.to]];
  const instant = !!moveRoute(move.from, move.to)?.instant;
  const row = {
    id: move.id, createdAt: move.createdAt, summary: `${sats(move.sats)} from ${from} to ${to}`,
    pay: { ticker: 'BTC', network: from, text: sats(move.totalSat) }, receive: { ticker: 'BTC', network: to, text: sats(move.sats) },
    costSat: move.feeSat, txid: instant ? undefined : move.reference,
  };
  if (move.state === 'arrived') return { ...row, label: 'Completed', tone: 'done', completed: true, tookMs: move.doneAt ? move.doneAt - move.createdAt : undefined };
  if (move.state === 'returned') return { ...row, label: 'Not completed', detail: move.detail, tone: 'done' };
  if (move.state === 'sending') return { ...row, label: 'Checking your payment', detail: move.detail ?? 'Do not start it again: it may have been sent.', tone: 'attention' };
  return {
    ...row, label: instant ? 'A few seconds' : 'Waiting for the network', tone: 'active', step: 1,
    minutesLeft: instant ? undefined : makerMinutes(move.from === 'onchain' && move.to === 'spark' ? 3 : 1, move.network),
    steps: [
      { title: `Sent from ${from}`, detail: `${sats(move.totalSat)} with the cost` },
      instant ? { title: 'Crossing Lightning', detail: 'Usually a few seconds' } : { title: 'Confirming on the Bitcoin network', detail: 'Usually the longest step' },
      { title: `In your ${to} account`, detail: 'Ready to spend' },
    ],
  };
}
