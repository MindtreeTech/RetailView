/** Date helpers. The local stack uses the UTC date as the business date (see CONTRACT.md §1). */

export const LY_OFFSET_DAYS = 364; // same weekday last year

export interface Period {
  from: string; // YYYY-MM-DD
  to: string;
  days: number;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function todayUtc(now: Date = new Date()): string {
  return toIsoDate(now);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toIsoDate(d);
}

/** Period of `days` days ending today (inclusive). */
export function periodEndingToday(days: number, now: Date = new Date()): Period {
  const to = todayUtc(now);
  return { from: addDays(to, -(days - 1)), to, days };
}

export function lastYear(p: Period): Period {
  return { from: addDays(p.from, -LY_OFFSET_DAYS), to: addDays(p.to, -LY_OFFSET_DAYS), days: p.days };
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** (current - previous) / previous, null when there is no comparable base. */
export function pctChange(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (previous === 0) return null;
  return round((current - previous) / Math.abs(previous), 4);
}

export function ratio(numerator: number | null | undefined, denominator: number | null | undefined): number | null {
  if (numerator === null || numerator === undefined || !denominator) return null;
  return round(numerator / denominator, 4);
}

export function round(value: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

export function num(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function isoDateOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return toIsoDate(value);
  return String(value).slice(0, 10);
}

export function isoTimestampOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}
