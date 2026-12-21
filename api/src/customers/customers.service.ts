import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import type { UserContext } from '../auth/auth.types';
import { isoDateOrNull, num, numOrNull, round } from '../common/period';
import { displaySegmentName, MIN_GROUP_SIZE, SEGMENT_NOTE, SegmentRow, suppressSmallGroups, Trend } from './segments';

export interface CustomerKpis {
  activeCustomers: number;
  repeatRate: number | null;
  repeatRateChangePts: number | null;
  marketingConsentRate: number | null;
  minGroupSize: number;
  asOfDate: string | null;
}

export interface SegmentsResponse {
  items: SegmentRow[];
  suppressedGroups: number;
  note: string;
}

/**
 * Consent-aware customer results. Reads aggregated dbt marts only (Snowflake in production),
 * never individual customers, and enforces the minimum group size on the server.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly cache: CacheService,
    private readonly audit: AuditService,
  ) {}

  async kpis(user: UserContext): Promise<CustomerKpis> {
    return this.cache.wrap(this.cache.key('customer-kpis', user, {}), async () => {
      const rows = await this.db.queryOptional<{
        active_customers: number; repeat_rate: number | null; repeat_rate_prev: number | null;
        marketing_consent_rate: number | null; as_of_date: Date | null;
      }>(
        `SELECT TOP (1) active_customers, repeat_rate, repeat_rate_prev, marketing_consent_rate, as_of_date
           FROM mart.customer_kpi ORDER BY as_of_date DESC`,
      );
      const r = rows[0];
      const active = num(r?.active_customers);
      // Suppress rates computed over fewer than the minimum group.
      const reportable = active >= MIN_GROUP_SIZE;
      const repeat = reportable ? numOrNull(r?.repeat_rate) : null;
      const repeatPrev = reportable ? numOrNull(r?.repeat_rate_prev) : null;
      return {
        activeCustomers: reportable ? active : 0,
        repeatRate: repeat,
        repeatRateChangePts: repeat !== null && repeatPrev !== null ? round(repeat - repeatPrev, 4) : null,
        marketingConsentRate: reportable ? numOrNull(r?.marketing_consent_rate) : null,
        minGroupSize: MIN_GROUP_SIZE,
        asOfDate: isoDateOrNull(r?.as_of_date),
      };
    });
  }

  async segments(user: UserContext): Promise<SegmentsResponse> {
    const result = await this.cache.wrap(this.cache.key('customer-segments', user, {}), async () => {
      const rows = await this.db.queryOptional<{
        segment: string; customers: number; sales_share: number | null; avg_annual_spend: number | null;
        visits_per_year: number | null; trend: string | null;
      }>(
        `SELECT s.segment, s.customers, s.sales_share, s.avg_annual_spend, s.visits_per_year, s.trend
           FROM mart.customer_segment_summary s
          WHERE s.as_of_date = (SELECT MAX(as_of_date) FROM mart.customer_segment_summary)
          ORDER BY s.customers DESC`,
      );
      const mapped: SegmentRow[] = rows.map((r) => ({
        segment: displaySegmentName(r.segment),
        customers: num(r.customers),
        salesShare: numOrNull(r.sales_share),
        avgAnnualSpend: r.avg_annual_spend === null ? null : round(num(r.avg_annual_spend), 2),
        visitsPerYear: r.visits_per_year === null ? null : round(num(r.visits_per_year), 1),
        trend: (r.trend?.toUpperCase() as Trend | undefined) ?? null,
      }));
      const { items, suppressedGroups } = suppressSmallGroups(mapped);
      return { items, suppressedGroups, note: SEGMENT_NOTE };
    });
    await this.audit.recordQuietly(user.userId, 'CUSTOMER_VIEW', 'customer_segment_summary', null, {
      segments: result.items.length,
      suppressedGroups: result.suppressedGroups,
    });
    return result;
  }
}
