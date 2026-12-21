/** Minimum reportable group: no customer result is ever shown for fewer than 100 people. */
export const MIN_GROUP_SIZE = 100;

export const SEGMENT_NAMES: Record<string, string> = {
  LOYAL_FAMILIES: 'Loyal families',
  STYLE_SEEKERS: 'Style seekers',
  VALUE_SHOPPERS: 'Value shoppers',
  OCCASIONAL_GIFTERS: 'Occasional gifters',
  AT_RISK: 'At risk',
};

export const SEGMENT_NOTE = 'Reports use groups of at least 100 customers. Individual records need extra permission.';

export type Trend = 'GROWING' | 'STABLE' | 'FALLING';

export interface SegmentRow {
  segment: string;
  customers: number;
  salesShare: number | null;
  avgAnnualSpend: number | null;
  visitsPerYear: number | null;
  trend: Trend | null;
}

export function displaySegmentName(code: string): string {
  return SEGMENT_NAMES[code.toUpperCase()] ?? code;
}

/** Drops any group smaller than MIN_GROUP_SIZE (server-side), reporting how many were suppressed. */
export function suppressSmallGroups(rows: SegmentRow[], minGroupSize = MIN_GROUP_SIZE): { items: SegmentRow[]; suppressedGroups: number } {
  const items = rows.filter((r) => Number.isFinite(r.customers) && r.customers >= minGroupSize);
  return { items, suppressedGroups: rows.length - items.length };
}
