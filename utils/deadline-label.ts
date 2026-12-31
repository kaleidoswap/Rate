/** "13:32" today, "Jan 2, 13:32" on another day; the phone's own time format. */
export function deadlineLabel(deadline: number | undefined, now = Date.now()): string {
  if (!deadline) return 'it expires';
  const at = new Date(deadline);
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === new Date(now).toDateString()
    ? time : `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}
