import { Injectable, NotFoundException } from '@nestjs/common';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { locationScopeClause } from '../auth/access';
import type { UserContext } from '../auth/auth.types';
import { addDays, isoDateOrNull, num, numOrNull, ratio, round, todayUtc } from '../common/period';

export const SUPPLIER_WINDOW_DAYS = 90;

export interface SupplierItem {
  supplierId: string;
  supplierName: string;
  category: string;
  fillRate: number | null;
  onTimeRate: number | null;
  avgLeadTimeDays: number | null;
  qualityReturnRate: number | null;
  openPos: number;
  latePos: number;
  status: string;
}

type SummaryRow = {
  supplier_id: string; supplier_name: string; category: string; fill_rate: number | null; on_time_rate: number | null;
  avg_lead_time_days: number | null; quality_return_rate: number | null; open_pos: number; late_pos: number; status: string;
};

function toItem(r: SummaryRow): SupplierItem {
  return {
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    category: r.category,
    fillRate: numOrNull(r.fill_rate),
    onTimeRate: numOrNull(r.on_time_rate),
    avgLeadTimeDays: r.avg_lead_time_days === null ? null : round(num(r.avg_lead_time_days), 1),
    qualityReturnRate: numOrNull(r.quality_return_rate),
    openPos: num(r.open_pos),
    latePos: num(r.late_pos),
    status: r.status,
  };
}

/** Supplier results (FR-7). Summary is calculated daily by the pipelines (rolling 90 days). */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly cache: CacheService,
  ) {}

  async kpis(user: UserContext, category?: string) {
    return this.cache.wrap(this.cache.key('supplier-kpis', user, { category }), async () => {
      const today = todayUtc();
      const p = new SqlParams();
      const catPred = category ? `s.category = ${p.str(category, 50)}` : '1 = 1';
      const scope = locationScopeClause(user, 'po.location_id', p);
      const windowStart = p.date(addDays(today, -SUPPLIER_WINDOW_DAYS));
      const t = p.date(today);
      const [po] = await this.db.query<Record<string, number | null>>(
        `SELECT
            SUM(CASE WHEN po.status IN ('RECEIVED','PARTIAL') AND po.order_date >= ${windowStart} THEN po.received_qty END) AS received,
            SUM(CASE WHEN po.status IN ('RECEIVED','PARTIAL') AND po.order_date >= ${windowStart} THEN po.ordered_qty END)  AS ordered,
            SUM(CASE WHEN po.received_date IS NOT NULL AND po.received_date >= ${windowStart} AND po.received_date <= po.due_date THEN 1 ELSE 0 END) AS on_time,
            SUM(CASE WHEN po.received_date IS NOT NULL AND po.received_date >= ${windowStart} THEN 1 ELSE 0 END)            AS delivered,
            COUNT(DISTINCT CASE WHEN po.status IN ('OPEN','PARTIAL') THEN po.po_number END)                                 AS open_pos,
            COUNT(DISTINCT CASE WHEN po.status IN ('OPEN','PARTIAL') AND po.due_date < ${t} THEN po.po_number END)          AS late_pos
           FROM ops.purchase_order po
           JOIN ops.supplier s ON s.supplier_id = po.supplier_id
          WHERE ${catPred} AND ${scope}`,
        p,
      );
      const p2 = new SqlParams('s');
      const cat2 = category ? `category = ${p2.str(category, 50)}` : '1 = 1';
      const [sup] = await this.db.query<Record<string, number | null>>(
        `SELECT COUNT(*) AS active, SUM(CASE WHEN status = 'REVIEW' THEN 1 ELSE 0 END) AS on_review,
                (SELECT target FROM ops.measure_target WHERE measure = 'fill_rate') AS fill_target,
                (SELECT target FROM ops.measure_target WHERE measure = 'on_time_delivery') AS on_time_target
           FROM ops.supplier_summary WHERE ${cat2}`,
        p2,
      );
      return {
        fillRate: ratio(num(po?.received), num(po?.ordered)),
        fillRateTarget: numOrNull(sup?.fill_target),
        onTimeRate: ratio(num(po?.on_time), num(po?.delivered)),
        onTimeTarget: numOrNull(sup?.on_time_target),
        openPos: num(po?.open_pos),
        latePos: num(po?.late_pos),
        activeSuppliers: num(sup?.active),
        suppliersOnReview: num(sup?.on_review),
      };
    });
  }

  async list(user: UserContext, category?: string): Promise<{ items: SupplierItem[] }> {
    return this.cache.wrap(this.cache.key('supplier-list', user, { category }), async () => {
      const p = new SqlParams();
      const rows = await this.db.query<SummaryRow>(
        `SELECT supplier_id, supplier_name, category, fill_rate, on_time_rate, avg_lead_time_days, quality_return_rate,
                open_pos, late_pos, status
           FROM ops.supplier_summary
          WHERE ${category ? `category = ${p.str(category, 50)}` : '1 = 1'}
          ORDER BY CASE status WHEN 'REVIEW' THEN 0 WHEN 'WATCH' THEN 1 WHEN 'GOOD' THEN 2 ELSE 3 END, supplier_name`,
        p,
      );
      return { items: rows.map(toItem) };
    });
  }

  async detail(user: UserContext, supplierId: string) {
    const p = new SqlParams();
    const summary = await this.db.query<SummaryRow>(
      `SELECT s.supplier_id, s.supplier_name, s.category, ss.fill_rate, ss.on_time_rate, ss.avg_lead_time_days,
              ss.quality_return_rate, ISNULL(ss.open_pos, 0) AS open_pos, ISNULL(ss.late_pos, 0) AS late_pos,
              ISNULL(ss.status, 'GOOD') AS status
         FROM ops.supplier s
         LEFT JOIN ops.supplier_summary ss ON ss.supplier_id = s.supplier_id
        WHERE s.supplier_id = ${p.str(supplierId, 10)}`,
      p,
    );
    if (!summary.length) throw new NotFoundException(`Supplier ${supplierId} not found`);

    const today = todayUtc();
    const q = new SqlParams('q');
    const sid = q.str(supplierId, 10);
    const t = q.date(today);
    const scope = locationScopeClause(user, 'po.location_id', q);
    const pos = await this.db.query<{
      po_number: string; po_line: number; product_id: string; product_name: string | null; location_id: number;
      location_name: string | null; ordered_qty: number; received_qty: number; order_date: Date; due_date: Date;
      received_date: Date | null; status: string; is_late: number;
    }>(
      `SELECT TOP (200) po.po_number, po.po_line, po.product_id, pr.product_name, po.location_id, l.location_name,
              po.ordered_qty, po.received_qty, po.order_date, po.due_date, po.received_date, po.status,
              CASE WHEN (po.received_date IS NOT NULL AND po.received_date > po.due_date)
                     OR (po.received_date IS NULL AND po.status IN ('OPEN','PARTIAL') AND po.due_date < ${t})
                   THEN 1 ELSE 0 END AS is_late
         FROM ops.purchase_order po
         LEFT JOIN ops.product pr ON pr.product_id = po.product_id
         LEFT JOIN ops.location l ON l.location_id = po.location_id
        WHERE po.supplier_id = ${sid} AND po.order_date >= ${q.date(addDays(today, -SUPPLIER_WINDOW_DAYS))} AND ${scope}
        ORDER BY CASE WHEN po.status IN ('OPEN','PARTIAL') THEN 0 ELSE 1 END, po.due_date DESC, po.po_number, po.po_line`,
      q,
    );

    const r = new SqlParams('r');
    const trendRows = await this.db.query<{ month: Date; received: number | null; ordered: number | null; on_time: number; delivered: number }>(
      `SELECT DATEFROMPARTS(YEAR(po.due_date), MONTH(po.due_date), 1) AS month,
              SUM(CASE WHEN po.status IN ('RECEIVED','PARTIAL') THEN po.received_qty END) AS received,
              SUM(CASE WHEN po.status IN ('RECEIVED','PARTIAL') THEN po.ordered_qty END)  AS ordered,
              SUM(CASE WHEN po.received_date IS NOT NULL AND po.received_date <= po.due_date THEN 1 ELSE 0 END) AS on_time,
              SUM(CASE WHEN po.received_date IS NOT NULL THEN 1 ELSE 0 END) AS delivered
         FROM ops.purchase_order po
        WHERE po.supplier_id = ${r.str(supplierId, 10)}
          AND po.due_date >= ${r.date(addDays(today, -365))} AND po.due_date <= ${r.date(today)}
          AND ${locationScopeClause(user, 'po.location_id', r)}
        GROUP BY DATEFROMPARTS(YEAR(po.due_date), MONTH(po.due_date), 1)
        ORDER BY month`,
      r,
    );

    return {
      supplier: toItem(summary[0]),
      purchaseOrders: pos.map((x) => ({
        poNumber: x.po_number,
        poLine: x.po_line,
        productId: x.product_id,
        productName: x.product_name,
        locationId: x.location_id,
        locationName: x.location_name,
        orderedQty: num(x.ordered_qty),
        receivedQty: num(x.received_qty),
        orderDate: isoDateOrNull(x.order_date),
        dueDate: isoDateOrNull(x.due_date),
        receivedDate: isoDateOrNull(x.received_date),
        status: x.status,
        isLate: !!x.is_late,
      })),
      trend: trendRows.map((x) => ({
        month: isoDateOrNull(x.month)!.slice(0, 7),
        fillRate: ratio(num(x.received), num(x.ordered)),
        onTimeRate: ratio(num(x.on_time), num(x.delivered)),
      })),
    };
  }
}
