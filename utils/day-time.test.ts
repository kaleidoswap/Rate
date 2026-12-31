import { formatDayTime } from './day-time';

test('names today and yesterday by the calendar day, and dates the rest', () => {
  const now = new Date(2026, 0, 2, 0, 30).getTime();
  expect(formatDayTime(new Date(2026, 0, 2, 0, 5).getTime(), undefined, now)).toMatch(/^Today, /);
  expect(formatDayTime(new Date(2026, 0, 1, 23, 59).getTime(), undefined, now)).toMatch(/^Yesterday, /);
  expect(formatDayTime(new Date(2025, 11, 31, 23, 59).getTime(), undefined, now)).toBe(new Date(2025, 11, 31).toLocaleDateString());
  expect(formatDayTime(now, text => text.replace('Today', 'Oggi'), now)).toMatch(/^Oggi, /);
});
