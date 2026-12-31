/** "Today, 02:10", "Yesterday, 18:40", else the plain date. */
export function formatDayTime(at: number, t: (text: string) => string = text => text, now = Date.now()): string {
  const date = new Date(at);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (at >= midnight.getTime()) return t('Today, {time}').replace('{time}', time);
  if (at >= yesterday.getTime()) return t('Yesterday, {time}').replace('{time}', time);
  return date.toLocaleDateString();
}
