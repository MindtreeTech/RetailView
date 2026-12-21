import { displaySegmentName, MIN_GROUP_SIZE, SegmentRow, suppressSmallGroups } from './segments';

const seg = (segment: string, customers: number): SegmentRow => ({
  segment,
  customers,
  salesShare: 0.1,
  avgAnnualSpend: 300,
  visitsPerYear: 4,
  trend: 'STABLE',
});

describe('customer segment privacy rules', () => {
  it('uses a minimum group of 100', () => {
    expect(MIN_GROUP_SIZE).toBe(100);
  });

  it('suppresses groups below the minimum and counts them', () => {
    const { items, suppressedGroups } = suppressSmallGroups([seg('Loyal families', 212), seg('Tiny', 99), seg('Edge', 100), seg('Zero', 0)]);
    expect(items.map((i) => i.segment)).toEqual(['Loyal families', 'Edge']);
    expect(suppressedGroups).toBe(2);
  });

  it('maps segment codes to display names and keeps unknown names', () => {
    expect(displaySegmentName('LOYAL_FAMILIES')).toBe('Loyal families');
    expect(displaySegmentName('at_risk')).toBe('At risk');
    expect(displaySegmentName('Value shoppers')).toBe('Value shoppers');
  });
});
