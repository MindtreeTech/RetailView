import { Injectable } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { ScopeService } from '../auth/scope.service';
import type { UserContext } from '../auth/auth.types';
import { lastYear, num, pctChange, periodEndingToday, ratio, round } from '../common/period';
import { StoreStatus, storeStatus } from './store-status';

export interface StoreComparisonItem {
  storeId: number;
  storeName: string;
  region: string;
  format: string | null;
  netSales: number;
  vsLyPct: number | null;
  conversion: number | null;
  avgBasket: number | null;
  availability: number | null;
  status: StoreStatus;
}

export interface StoreComparisonQueryInput {
  days: number;
  region?: string;
  format?: string;
  storeId?: number;
}

@Injectable()
export class StoresService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scope: ScopeService,
    private readonly cache: CacheService,
  ) {}

  async list(user: UserContext, q: { region?: string; storeId?: number }) {
    const p = new SqlParams();
    const preds = await this.scope.locationPredicates(user, 'l', p, q);
    const rows = await this.db.query<{ location_id: number; location_name: string; region: string; format: string | null; location_type: string }>(
      `SELECT l.location_id, l.location_name, l.region, l.format, l.location_type
         FROM ops.location l
        WHERE l.location_type IN ('STORE', 'ONLINE') AND ${preds.join(' AND ')}
        ORDER BY CASE WHEN l.location_type = 'ONLINE' THEN 1 ELSE 0 END, l.location_name`,
      p,
    );
    return {
      items: rows.map((r) => ({ storeId: r.location_id, storeName: r.location_name, region: r.region, format: r.format, locationType: r.location_type })),
    };
  }

  async comparison(user: UserContext, q: StoreComparisonQueryInput): Promise<{ items: StoreComparisonItem[] }> {
    return this.cache.wrap(this.cache.key('stores-comparison', user, { ...q }), () => this.loadComparison(user, q));
  }

  private async loadComparison(user: UserContext, q: StoreComparisonQueryInput): Promise<{ items: StoreComparisonItem[] }> {
    const cur = periodEndingToday(q.days);
    const ly = lastYear(cur);
    const p = new SqlParams();
    const preds = await this.scope.locationPredicates(user, 'l', p, q);
    if (q.format) preds.push(`l.format = ${p.str(q.format, 20)}`);
    const curFrom = p.date(cur.from), curTo = p.date(cur.to), lyFrom = p.date(ly.from), lyTo = p.date(ly.to);

    const rows = await this.db.query<{
      location_id: number; location_name: string; region: string; format: string | null;
      cur_sales: number | null; cur_txn: number | null; cur_visitors: number | null; ly_sales: number | null;
      ranged: number | null; available: number | null;
    }>(
      `WITH sales AS (
          SELECT ld.location_id,
                 SUM(CASE WHEN ld.sales_date BETWEEN ${curFrom} AND ${curTo} THEN ld.net_sales END)    AS cur_sales,
                 SUM(CASE WHEN ld.sales_date BETWEEN ${curFrom} AND ${curTo} THEN ld.transactions END) AS cur_txn,
                 SUM(CASE WHEN ld.sales_date BETWEEN ${curFrom} AND ${curTo} THEN ld.visitors END)     AS cur_visitors,
                 SUM(CASE WHEN ld.sales_date BETWEEN ${lyFrom} AND ${lyTo} THEN ld.net_sales END)      AS ly_sales
            FROM ops.location_daily ld
           WHERE ld.sales_date BETWEEN ${lyFrom} AND ${lyTo} OR ld.sales_date BETWEEN ${curFrom} AND ${curTo}
           GROUP BY ld.location_id
       ), stock AS (
          SELECT sp.location_id,
                 SUM(CASE WHEN sp.expected_to_stock = 1 THEN 1 ELSE 0 END)                     AS ranged,
                 SUM(CASE WHEN sp.expected_to_stock = 1 AND sp.on_hand > 0 THEN 1 ELSE 0 END)  AS available
            FROM ops.stock_position sp
           GROUP BY sp.location_id
       )
       SELECT l.location_id, l.location_name, l.region, l.format,
              s.cur_sales, s.cur_txn, s.cur_visitors, s.ly_sales, st.ranged, st.available
         FROM ops.location l
         LEFT JOIN sales s ON s.location_id = l.location_id
         LEFT JOIN stock st ON st.location_id = l.location_id
        WHERE l.location_type IN ('STORE', 'ONLINE') AND ${preds.join(' AND ')}
        ORDER BY ISNULL(s.cur_sales, 0) DESC`,
      p,
    );

    return {
      items: rows.map((r) => {
        const sales = num(r.cur_sales);
        const vsLyPct = pctChange(r.cur_sales === null ? null : sales, r.ly_sales === null ? null : num(r.ly_sales));
        const availability = ratio(num(r.available), num(r.ranged));
        return {
          storeId: r.location_id,
          storeName: r.location_name,
          region: r.region,
          format: r.format,
          netSales: round(sales, 2),
          vsLyPct,
          conversion: ratio(num(r.cur_txn), num(r.cur_visitors)),
          avgBasket: num(r.cur_txn) > 0 ? round(sales / num(r.cur_txn), 2) : null,
          availability,
          status: storeStatus(vsLyPct, availability),
        };
      }),
    };
  }
}
