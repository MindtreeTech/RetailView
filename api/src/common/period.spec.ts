import { addDays, datesBetween, lastYear, pctChange, periodEndingToday, ratio } from './period';

describe('period helpers', () => {
  const now = new Date('2026-12-09T05:00:00Z');

  it('builds a period ending today (inclusive)', () => {
    expect(periodEndingToday(7, now)).toEqual({ from: '2026-12-03', to: '2026-12-09', days: 7 });
    expect(periodEndingToday(1, now)).toEqual({ from: '2026-12-09', to: '2026-12-09', days: 1 });
  });

  it('compares to the same weekday last year (minus 364 days)', () => {
    const ly = lastYear(periodEndingToday(7, now));
    expect(ly).toEqual({ from: '2025-12-04', to: '2025-12-10', days: 7 });
    expect(new Date(`${ly.to}T00:00:00Z`).getUTCDay()).toBe(new Date('2026-12-09T00:00:00Z').getUTCDay());
  });

  it('handles month and leap boundaries', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('returns fractions and null when there is no base', () => {
    expect(pctChange(104.3, 100)).toBeCloseTo(0.043, 4);
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(null, 10)).toBeNull();
    expect(ratio(27, 100)).toBe(0.27);
    expect(ratio(5, 0)).toBeNull();
  });
});
