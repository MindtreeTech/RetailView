/**
 * Display formatters (AUD, percentages, points). Pure functions so they are easy to test
 * and reuse in templates (via pipes) and in AG Grid value formatters.
 */

export const DASH = '—';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** $4.82M, $388K, $68.40 (values under $1,000 keep cents). */
export function compactCurrency(value: number | null | undefined, decimals = 2): string {
  if (!isNum(value)) return DASH;
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(decimals)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(decimals)}M`;
  if (abs >= 1_000) return `${sign}$${trim(abs / 1_000, 0)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

/** $68.40 / $1,284.00 */
export function currency(value: number | null | undefined, decimals = 2): string {
  if (!isNum(value)) return DASH;
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/** 0.386 -> "38.6%" */
export function percent(value: number | null | undefined, decimals = 1): string {
  if (!isNum(value)) return DASH;
  return `${(value * 100).toFixed(decimals)}%`;
}

/** 0.043 -> "+4.3%", -0.015 -> "-1.5%" */
export function signedPercent(value: number | null | undefined, decimals = 1): string {
  if (!isNum(value)) return DASH;
  const pct = value * 100;
  const rounded = Number(pct.toFixed(decimals));
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}${Math.abs(rounded).toFixed(decimals)}%`;
}

/** 0.02 -> "+2 points", -0.005 -> "-0.5 points" */
export function points(value: number | null | undefined, decimals = 1): string {
  if (!isNum(value)) return DASH;
  const pts = Number((value * 100).toFixed(decimals));
  const sign = pts > 0 ? '+' : pts < 0 ? '-' : '';
  const text = Number.isInteger(pts) ? Math.abs(pts).toString() : Math.abs(pts).toFixed(decimals);
  return `${sign}${text} ${Math.abs(pts) === 1 ? 'point' : 'points'}`;
}

/** 1420000 -> "1.42M", 212000 -> "212K", 846 -> "846" */
export function compactNumber(value: number | null | undefined, decimals = 2): string {
  if (!isNum(value)) return DASH;
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(decimals)}M`;
  if (abs >= 10_000) return `${sign}${trim(abs / 1_000, 0)}K`;
  return `${sign}${new Intl.NumberFormat('en-AU').format(Math.round(abs))}`;
}

/** 1284 -> "1,284" */
export function integer(value: number | null | undefined): string {
  if (!isNum(value)) return DASH;
  return new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 }).format(value);
}

/** 2.14 -> "2.1" */
export function decimal(value: number | null | undefined, decimals = 1): string {
  if (!isNum(value)) return DASH;
  return value.toFixed(decimals);
}

/** "2026-11-06" -> "6 Nov" (or "6 Nov 2026" with year) */
export function shortDate(value: string | null | undefined, withYear = false): string {
  if (!value) return DASH;
  const d = parseDate(value);
  if (!d) return DASH;
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(d);
}

/** ISO timestamp -> "14:05" local time, or "6 Nov, 14:05" when not today. */
export function timeOfDay(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return DASH;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return DASH;
  const time = new Intl.DateTimeFormat('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  if (d.toDateString() === now.toDateString()) return time;
  return `${new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short' }).format(d)}, ${time}`;
}

/** Minutes -> "12 min" / "2 h 5 min" */
export function duration(minutes: number | null | undefined): string {
  if (!isNum(minutes)) return DASH;
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Direction of a change, for arrow/text cues that do not rely on colour. */
export function direction(value: number | null | undefined): 'up' | 'down' | 'flat' {
  if (!isNum(value) || Math.abs(value) < 0.0005) return 'flat';
  return value > 0 ? 'up' : 'down';
}

/** "STOCK_OUT_RISK" -> "Stock-out risk"; "ON_TRACK" -> "On track". */
export function humanise(code: string | null | undefined): string {
  if (!code) return DASH;
  const special: Record<string, string> = {
    STOCK_OUT_RISK: 'Stock-out risk',
    OUT_OF_STOCK: 'Out of stock',
    EXPEDITE_PO: 'Expedite PO',
    REVIEW_MARKDOWN: 'Review markdown',
    NO_ACTION: 'No action',
  };
  if (special[code]) return special[code];
  const words = code.toLowerCase().split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function trim(value: number, decimals: number): string {
  // Keep at most `decimals` places but drop trailing zeros: 4.80 -> 4.8, 1.30 -> 1.3
  return Number(value.toFixed(decimals)).toString();
}

function parseDate(value: string): Date | null {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
