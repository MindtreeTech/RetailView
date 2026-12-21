import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { ScopeService } from '../auth/scope.service';
import { locationScopeClause } from '../auth/access';
import type { UserContext } from '../auth/auth.types';
import { isoDateOrNull, isoTimestampOrNull, num, numOrNull, ratio, round } from '../common/period';
import type { Paged } from '../common/query.dto';
import { AlertDecision, AlertStatus, resolveDecision } from './alert-decision';

export const OVERSTOCK_COVER_DAYS = 84; // 12 weeks

export interface StockKpis {
  availability: number | null;
  availabilityTarget: number | null;
  outOfStock: number;
  atRisk7d: number;
  overstockValue: number;
  lowConfidenceCount: number;
  lastUpdated: string | null;
}

export interface StockAlertDto {
  alertId: number;
  productId: string;
  productName: string | null;
  category: string | null;
  locationId: number;
  locationName: string | null;
  onHand: number;
  daysLeft: number | null;
  incomingQty: number | null;
  incomingDate: string | null;
  issue: string;
  priority: number;
  actionType: string;
  suggestedAction: string;
  status: AlertStatus;
  statusReason: string | null;
  lowConfidence: boolean;
  createdAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface StockFilter {
  region?: string;
  storeId?: number;
  category?: string;
}

export interface AlertQueryInput extends StockFilter {
  issue?: string;
  status: string; // OPEN | ACCEPTED | DISMISSED | DONE | CLOSED | ALL
  page: number;
  pageSize: number;
}

const ALERT_SELECT = `
  SELECT a.alert_id, a.product_id, p.product_name, p.category, a.location_id, l.location_name,
         a.on_hand, a.days_left, a.incoming_qty, a.incoming_date, a.issue, a.priority, a.action_type,
         a.suggested_action, a.status, a.status_reason, a.created_at, a.decided_by, a.decided_at,
         CAST(ISNULL(sp.low_confidence, 0) AS BIT) AS low_confidence
    FROM ops.stock_alert a
    JOIN ops.location l ON l.location_id = a.location_id
    LEFT JOIN ops.product p ON p.product_id = a.product_id
    LEFT JOIN ops.stock_position sp ON sp.product_id = a.product_id AND sp.location_id = a.location_id`;

type AlertRow = {
  alert_id: number | string; product_id: string; product_name: string | null; category: string | null;
  location_id: number; location_name: string | null; on_hand: number; days_left: number | null;
  incoming_qty: number | null; incoming_date: Date | null; issue: string; priority: number; action_type: string;
  suggested_action: string; status: AlertStatus; status_reason: string | null; created_at: Date | null;
  decided_by: string | null; decided_at: Date | null; low_confidence: boolean | number; total?: number;
};

export function toAlertDto(r: AlertRow): StockAlertDto {
  return {
    alertId: Number(r.alert_id),
    productId: r.product_id,
    productName: r.product_name,
    category: r.category,
    locationId: r.location_id,
    locationName: r.location_name,
    onHand: num(r.on_hand),
    daysLeft: numOrNull(r.days_left),
    incomingQty: numOrNull(r.incoming_qty),
    incomingDate: isoDateOrNull(r.incoming_date),
    issue: r.issue,
    priority: num(r.priority),
    actionType: r.action_type,
    suggestedAction: r.suggested_action,
    status: r.status,
    statusReason: r.status_reason,
    lowConfidence: !!r.low_confidence,
    createdAt: isoTimestampOrNull(r.created_at),
    decidedBy: r.decided_by,
    decidedAt: isoTimestampOrNull(r.decided_at),
  };
}

@Injectable()
export class StockService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scope: ScopeService,
    private readonly cache: CacheService,
    private readonly audit: AuditService,
  ) {}

  async kpis(user: UserContext, q: StockFilter): Promise<StockKpis> {
    return this.cache.wrap(this.cache.key('stock-kpis', user, { ...q }), async () => {
      const p = new SqlParams();
      const preds = await this.scope.locationPredicates(user, 'l', p, q);
      if (q.category) preds.push(`pr.category = ${p.str(q.category, 50)}`);
      const [r] = await this.db.query<Record<string, number | Date | null>>(
        `SELECT
            SUM(CASE WHEN sp.expected_to_stock = 1 THEN 1 ELSE 0 END)                                        AS ranged,
            SUM(CASE WHEN sp.expected_to_stock = 1 AND sp.on_hand > 0 THEN 1 ELSE 0 END)                     AS available,
            SUM(CASE WHEN sp.expected_to_stock = 1 AND sp.on_hand <= 0 THEN 1 ELSE 0 END)                    AS out_of_stock,
            SUM(CASE WHEN sp.expected_to_stock = 1 AND sp.on_hand > 0 AND sp.days_of_cover < 7 THEN 1 ELSE 0 END) AS at_risk,
            SUM(CASE WHEN sp.days_of_cover > ${OVERSTOCK_COVER_DAYS}
                     THEN (sp.on_hand - ${OVERSTOCK_COVER_DAYS} * sp.avg_daily_sales_28d) * ISNULL(sp.unit_cost, pr.unit_cost)
                     ELSE 0 END)                                                                             AS overstock_value,
            SUM(CASE WHEN sp.low_confidence = 1 THEN 1 ELSE 0 END)                                           AS low_confidence,
            MAX(sp.updated_at)                                                                               AS last_updated,
            (SELECT target FROM ops.measure_target WHERE measure = 'availability')                           AS target
           FROM ops.stock_position sp
           JOIN ops.location l ON l.location_id = sp.location_id
           LEFT JOIN ops.product pr ON pr.product_id = sp.product_id
          WHERE l.location_type IN ('STORE', 'ONLINE') AND ${preds.join(' AND ')}`,
        p,
      );
      return {
        availability: ratio(num(r?.available), num(r?.ranged)),
        availabilityTarget: numOrNull(r?.target),
        outOfStock: num(r?.out_of_stock),
        atRisk7d: num(r?.at_risk),
        overstockValue: round(num(r?.overstock_value), 2),
        lowConfidenceCount: num(r?.low_confidence),
        lastUpdated: isoTimestampOrNull(r?.last_updated),
      };
    });
  }

  async alerts(user: UserContext, q: AlertQueryInput): Promise<Paged<StockAlertDto>> {
    const p = new SqlParams();
    const preds = await this.scope.locationPredicates(user, 'l', p, q);
    if (q.category) preds.push(`p.category = ${p.str(q.category, 50)}`);
    if (q.issue) preds.push(`a.issue = ${p.str(q.issue, 20)}`);
    if (q.status !== 'ALL') preds.push(`a.status = ${p.str(q.status, 12)}`);
    const offset = (q.page - 1) * q.pageSize;
    const rows = await this.db.query<AlertRow>(
      `${ALERT_SELECT.replace('SELECT a.alert_id', 'SELECT COUNT(*) OVER () AS total, a.alert_id')}
        WHERE ${preds.join(' AND ')}
        ORDER BY a.priority, CASE WHEN a.days_left IS NULL THEN 1 ELSE 0 END, a.days_left, a.alert_id
        OFFSET ${p.int(offset)} ROWS FETCH NEXT ${p.int(q.pageSize)} ROWS ONLY`,
      p,
    );
    let total = rows.length ? num(rows[0].total) : 0;
    if (!rows.length && offset > 0) {
      const count = new SqlParams('c');
      const countPreds = await this.scope.locationPredicates(user, 'l', count, q);
      if (q.category) countPreds.push(`p.category = ${count.str(q.category, 50)}`);
      if (q.issue) countPreds.push(`a.issue = ${count.str(q.issue, 20)}`);
      if (q.status !== 'ALL') countPreds.push(`a.status = ${count.str(q.status, 12)}`);
      const [c] = await this.db.query<{ total: number }>(
        `SELECT COUNT(*) AS total FROM ops.stock_alert a
           JOIN ops.location l ON l.location_id = a.location_id
           LEFT JOIN ops.product p ON p.product_id = a.product_id
          WHERE ${countPreds.join(' AND ')}`,
        count,
      );
      total = num(c?.total);
    }
    return { items: rows.map(toAlertDto), page: q.page, pageSize: q.pageSize, total };
  }

  private async findAlert(user: UserContext, alertId: number): Promise<AlertRow> {
    const p = new SqlParams();
    const rows = await this.db.query<AlertRow>(
      `${ALERT_SELECT} WHERE a.alert_id = ${p.bigint(alertId)} AND ${locationScopeClause(user, 'a.location_id', p)}`,
      p,
    );
    // Out-of-scope alerts are reported as not found so their existence is not disclosed.
    if (!rows.length) throw new NotFoundException(`Alert ${alertId} not found`);
    return rows[0];
  }

  /** Records a person's decision on a suggested action. Never creates or changes purchase orders. */
  async decide(user: UserContext, alertId: number, decision: AlertDecision, reason?: string): Promise<StockAlertDto> {
    const alert = await this.findAlert(user, alertId);
    const next = resolveDecision(alert.status, decision, reason);
    const p = new SqlParams();
    const result = await this.db.execute(
      `UPDATE ops.stock_alert
          SET status = ${p.str(next.status, 12)},
              status_reason = ${next.reason === null ? 'status_reason' : p.str(next.reason, 400)},
              decided_by = ${p.str(user.userId, 100)},
              decided_at = SYSUTCDATETIME(),
              updated_at = SYSUTCDATETIME()
        WHERE alert_id = ${p.bigint(alertId)} AND status = ${p.str(alert.status, 12)}`,
      p,
    );
    if (result.rowsAffected === 0) throw new ConflictException('Alert was changed by someone else, please refresh');
    await this.audit.record(user.userId, 'ALERT_DECISION', 'stock_alert', String(alertId), {
      decision,
      from: alert.status,
      to: next.status,
      reason: next.reason,
      productId: alert.product_id,
      locationId: alert.location_id,
      issue: alert.issue,
      actionType: alert.action_type,
    });
    return toAlertDto(await this.findAlert(user, alertId));
  }
}
