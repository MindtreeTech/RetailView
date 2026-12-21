import { Injectable } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { ScopeService } from '../auth/scope.service';
import type { UserContext } from '../auth/auth.types';
import { addDays, datesBetween, isoDateOrNull, isoTimestampOrNull, LY_OFFSET_DAYS, lastYear, num, pctChange, periodEndingToday, ratio, round, todayUtc } from '../common/period';
import type { PeriodQuery } from '../common/query.dto';

export interface SalesKpis {
  from: string;
  to: string;
  netSales: number;
  netSalesLy: number;
  netSalesVsLyPct: number | null;
  onlineShare: number | null;
  onlineShareChangePts: number | null;
  avgBasket: number | null;
  avgBasketVsLyPct: number | null;
  grossMargin: number | null;
  grossMarginTarget: number | null;
  lastUpdated: string | null;
}

/** Sales measures per the approved glossary (CONTRACT §7 business rules). */
@Injectable()
export class SalesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scope: ScopeService,
    private readonly cache: CacheService,
  ) {}

  /** WHERE predicates on ops.sales_daily d JOIN ops.location l, excluding date and channel. */
  private async salesPredicates(user: UserContext, q: PeriodQuery, p: SqlParams): Promise<string[]> {
    const preds = await this.scope.locationPredicates(user, 'l', p, q);
    if (q.category) preds.push(`d.category = ${p.str(q.category, 50)}`);
    return preds;
  }

  async kpis(user: UserContext, q: PeriodQuery): Promise<SalesKpis> {
    return this.cache.wrap(this.cache.key('sales-kpis', user, { ...q }), () => this.loadKpis(user, q));
  }

  private async loadKpis(user: UserContext, q: PeriodQuery): Promise<SalesKpis> {
    const cur = periodEndingToday(q.days);
    const ly = lastYear(cur);
    const p = new SqlParams();
    const preds = await this.salesPredicates(user, q, p);
    const curFrom = p.date(cur.from), curTo = p.date(cur.to), lyFrom = p.date(ly.from), lyTo = p.date(ly.to);
    const inCur = `d.sales_date BETWEEN ${curFrom} AND ${curTo}`;
    const inLy = `d.sales_date BETWEEN ${lyFrom} AND ${lyTo}`;
    const chan = q.channel ? `d.channel = ${p.str(q.channel, 10)}` : '1 = 1';

    const [sales] = await this.db.query<Record<string, number | null>>(
      `SELECT
          SUM(CASE WHEN ${inCur} AND ${chan} THEN d.net_sales END)       AS cur_sales,
          SUM(CASE WHEN ${inCur} AND ${chan} THEN d.cost_of_goods END)   AS cur_cogs,
          SUM(CASE WHEN ${inLy}  AND ${chan} THEN d.net_sales END)       AS ly_sales,
          SUM(CASE WHEN ${inCur} THEN d.net_sales END)                   AS cur_all,
          SUM(CASE WHEN ${inCur} AND d.channel = 'ONLINE' THEN d.net_sales END) AS cur_online,
          SUM(CASE WHEN ${inLy}  THEN d.net_sales END)                   AS ly_all,
          SUM(CASE WHEN ${inLy}  AND d.channel = 'ONLINE' THEN d.net_sales END) AS ly_online
         FROM ops.sales_daily d
         JOIN ops.location l ON l.location_id = d.location_id
        WHERE (${inCur} OR ${inLy}) AND ${preds.join(' AND ')}`,
      p,
    );

    // Average basket uses location-level baskets (a basket can span categories).
    const p2 = new SqlParams('b');
    const preds2 = await this.scope.locationPredicates(user, 'l', p2, q);
    if (q.channel) preds2.push(`l.location_type = ${p2.str(q.channel === 'ONLINE' ? 'ONLINE' : 'STORE', 10)}`);
    const bCurFrom = p2.date(cur.from), bCurTo = p2.date(cur.to), bLyFrom = p2.date(ly.from), bLyTo = p2.date(ly.to);
    const [basket] = await this.db.query<Record<string, number | null>>(
      `SELECT
          SUM(CASE WHEN ld.sales_date BETWEEN ${bCurFrom} AND ${bCurTo} THEN ld.net_sales END)    AS cur_sales,
          SUM(CASE WHEN ld.sales_date BETWEEN ${bCurFrom} AND ${bCurTo} THEN ld.transactions END) AS cur_txn,
          SUM(CASE WHEN ld.sales_date BETWEEN ${bLyFrom} AND ${bLyTo} THEN ld.net_sales END)      AS ly_sales,
          SUM(CASE WHEN ld.sales_date BETWEEN ${bLyFrom} AND ${bLyTo} THEN ld.transactions END)   AS ly_txn
         FROM ops.location_daily ld
         JOIN ops.location l ON l.location_id = ld.location_id
        WHERE l.location_type IN ('STORE', 'ONLINE') AND ${preds2.join(' AND ')}`,
      p2,
    );

    const [meta] = await this.db.query<{ target: number | null; last_updated: Date | null }>(
      `SELECT (SELECT target FROM ops.measure_target WHERE measure = 'gross_margin') AS target,
              (SELECT MAX(x.updated_at) FROM (SELECT MAX(updated_at) AS updated_at FROM ops.sales_summary
                                              UNION ALL SELECT MAX(updated_at) FROM ops.sales_daily) x) AS last_updated`,
    );

    const curSales = num(sales?.cur_sales);
    const lySales = num(sales?.ly_sales);
    const shareNow = ratio(num(sales?.cur_online), num(sales?.cur_all));
    const shareLy = ratio(num(sales?.ly_online), num(sales?.ly_all));
    const basketNow = basket && num(basket.cur_txn) > 0 ? round(num(basket.cur_sales) / num(basket.cur_txn), 2) : null;
    const basketLy = basket && num(basket.ly_txn) > 0 ? round(num(basket.ly_sales) / num(basket.ly_txn), 2) : null;

    return {
      from: cur.from,
      to: cur.to,
      netSales: round(curSales, 2),
      netSalesLy: round(lySales, 2),
      netSalesVsLyPct: pctChange(curSales, lySales),
      onlineShare: shareNow,
      onlineShareChangePts: shareNow !== null && shareLy !== null ? round(shareNow - shareLy, 4) : null,
      avgBasket: basketNow,
      avgBasketVsLyPct: pctChange(basketNow, basketLy),
      grossMargin: curSales !== 0 ? round((curSales - num(sales?.cur_cogs)) / curSales, 4) : null,
      grossMarginTarget: meta?.target !== null && meta?.target !== undefined ? num(meta.target) : null,
      lastUpdated: isoTimestampOrNull(meta?.last_updated),
    };
  }

  async daily(user: UserContext, q: PeriodQuery): Promise<{ points: { date: string; netSales: number; netSalesLy: number }[] }> {
    return this.cache.wrap(this.cache.key('sales-daily', user, { ...q }), async () => {
      const cur = periodEndingToday(q.days);
      const ly = lastYear(cur);
      const p = new SqlParams();
      const preds = await this.salesPredicates(user, q, p);
      if (q.channel) preds.push(`d.channel = ${p.str(q.channel, 10)}`);
      const rows = await this.db.query<{ sales_date: Date | string; net_sales: number }>(
        `SELECT d.sales_date, SUM(d.net_sales) AS net_sales
           FROM ops.sales_daily d
           JOIN ops.location l ON l.location_id = d.location_id
          WHERE (d.sales_date BETWEEN ${p.date(cur.from)} AND ${p.date(cur.to)}
                 OR d.sales_date BETWEEN ${p.date(ly.from)} AND ${p.date(ly.to)})
            AND ${preds.join(' AND ')}
          GROUP BY d.sales_date`,
        p,
      );
      const byDate = new Map(rows.map((r) => [isoDateOrNull(r.sales_date)!, num(r.net_sales)]));
      return {
        points: datesBetween(cur.from, cur.to).map((date) => ({
          date,
          netSales: round(byDate.get(date) ?? 0, 2),
          netSalesLy: round(byDate.get(addDays(date, -LY_OFFSET_DAYS)) ?? 0, 2),
        })),
      };
    });
  }

  async categories(user: UserContext, q: PeriodQuery, limit: number) {
    return this.cache.wrap(this.cache.key('sales-categories', user, { ...q, limit }), async () => {
      const cur = periodEndingToday(q.days);
      const ly = lastYear(cur);
      const p = new SqlParams();
      const preds = await this.salesPredicates(user, q, p);
      if (q.channel) preds.push(`d.channel = ${p.str(q.channel, 10)}`);
      const inCur = `d.sales_date BETWEEN ${p.date(cur.from)} AND ${p.date(cur.to)}`;
      const inLy = `d.sales_date BETWEEN ${p.date(ly.from)} AND ${p.date(ly.to)}`;
      const rows = await this.db.query<{ category: string; cur_sales: number | null; cur_cogs: number | null; ly_sales: number | null }>(
        `SELECT TOP (${p.int(limit)}) d.category,
                SUM(CASE WHEN ${inCur} THEN d.net_sales END)     AS cur_sales,
                SUM(CASE WHEN ${inCur} THEN d.cost_of_goods END) AS cur_cogs,
                SUM(CASE WHEN ${inLy}  THEN d.net_sales END)     AS ly_sales
           FROM ops.sales_daily d
           JOIN ops.location l ON l.location_id = d.location_id
          WHERE (${inCur} OR ${inLy}) AND ${preds.join(' AND ')}
          GROUP BY d.category
          ORDER BY SUM(CASE WHEN ${inCur} THEN d.net_sales END) DESC`,
        p,
      );
      return {
        items: rows
          .filter((r) => r.cur_sales !== null)
          .map((r) => {
            const s = num(r.cur_sales);
            return {
              category: r.category,
              netSales: round(s, 2),
              growthPct: pctChange(s, r.ly_sales === null ? null : num(r.ly_sales)),
              grossMargin: s !== 0 ? round((s - num(r.cur_cogs)) / s, 4) : null,
            };
          }),
      };
    });
  }

  async hourly(user: UserContext, q: PeriodQuery, date?: string) {
    const day = date ?? todayUtc();
    return this.cache.wrap(this.cache.key('sales-hourly', user, { ...q, day }), async () => {
      const p = new SqlParams();
      const preds = await this.scope.locationPredicates(user, 'l', p, q);
      if (q.category) preds.push(`s.category = ${p.str(q.category, 50)}`);
      if (q.channel) preds.push(`s.channel = ${p.str(q.channel, 10)}`);
      const d = p.date(day);
      const rows = await this.db.query<{ sales_hour: Date; net_sales: number; transactions: number }>(
        `SELECT s.sales_hour, SUM(s.net_sales) AS net_sales, SUM(s.transactions) AS transactions
           FROM ops.sales_summary s
           JOIN ops.location l ON l.location_id = s.location_id
          WHERE s.sales_hour >= CAST(${d} AS DATETIME2) AND s.sales_hour < DATEADD(DAY, 1, CAST(${d} AS DATETIME2))
            AND ${preds.join(' AND ')}
          GROUP BY s.sales_hour
          ORDER BY s.sales_hour`,
        p,
      );
      return {
        points: rows.map((r) => ({ hour: isoTimestampOrNull(r.sales_hour), netSales: round(num(r.net_sales), 2), transactions: num(r.transactions) })),
      };
    });
  }
}
