export type StoreStatus = 'LEADING' | 'ON_TRACK' | 'ATTENTION';

/** Store comparison status thresholds agreed with regional managers (DA-07, CONTRACT §7). */
export const STORE_STATUS_RULES = {
  leadingMinVsLy: 0.05,
  leadingMinAvailability: 0.95,
  attentionBelowVsLy: 0,
  attentionBelowAvailability: 0.9,
} as const;

/**
 * LEADING if vs-LY >= +5% and availability >= 95%;
 * ATTENTION if vs-LY < 0% or availability < 90%;
 * otherwise ON_TRACK. A missing measure never triggers LEADING and is ignored for ATTENTION.
 */
export function storeStatus(vsLyPct: number | null, availability: number | null): StoreStatus {
  const r = STORE_STATUS_RULES;
  if ((vsLyPct !== null && vsLyPct < r.attentionBelowVsLy) || (availability !== null && availability < r.attentionBelowAvailability)) {
    return 'ATTENTION';
  }
  if (vsLyPct !== null && availability !== null && vsLyPct >= r.leadingMinVsLy && availability >= r.leadingMinAvailability) {
    return 'LEADING';
  }
  return 'ON_TRACK';
}
