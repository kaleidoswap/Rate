import { deadlineLabel } from './deadline-label';
import { updatedLabel } from './updated-label';

const now = new Date(2026, 11, 31, 12, 0).getTime();

test('says how old a balance is', () => {
  expect(updatedLabel(now + 5_000, now)).toBe('Updated just now');
  expect(updatedLabel(now - 59_000, now)).toBe('Updated just now');
  expect(updatedLabel(now - 120_000, now)).toBe('Updated 2 min ago');
  expect(updatedLabel(now - 3 * 3_600_000, now)).toBe('Updated 3 h ago');
  expect(updatedLabel(now - 48 * 3_600_000, now)).toMatch(/29/);
});

test('names the day of a deadline only when it is not today', () => {
  const today = deadlineLabel(now + 3_600_000, now);
  expect(today).not.toContain(',');
  expect(deadlineLabel(now + 24 * 3_600_000, now)).toMatch(/, /);
  expect(deadlineLabel(undefined, now)).toBe('it expires');
});
