import type { QueryResult } from '../src/database/database.service';
import { SqlParams } from '../src/database/sql-params';

export interface CapturedQuery {
  text: string;
  params: Record<string, unknown>;
}

const PERSONAS = [
  ['exec@retailview.local', 'Erin Executive', 'EXECUTIVE', 'ALL', '*'],
  ['rm.nsw@retailview.local', 'Riley Regional (NSW)', 'REGIONAL_MANAGER', 'REGION', 'NSW'],
  ['sm.101@retailview.local', 'Sam Store Manager 101', 'STORE_MANAGER', 'STORE', '101'],
  ['marketing@retailview.local', 'Max Marketing', 'MARKETING_ANALYST', 'ALL', '*'],
  ['admin@retailview.local', 'Alex Admin', 'ADMIN', 'ALL', '*'],
].map(([user_id, display_name, role, scope_type, scope_value]) => ({ user_id, display_name, email: user_id, role, scope_type, scope_value }));

const LOCATIONS: Record<number, { location_id: number; region: string; location_type: string }> = {
  101: { location_id: 101, region: 'NSW', location_type: 'STORE' },
  102: { location_id: 102, region: 'NSW', location_type: 'STORE' },
  120: { location_id: 120, region: 'VIC', location_type: 'STORE' },
  900: { location_id: 900, region: 'NATIONAL', location_type: 'ONLINE' },
};

/**
 * In-memory stand-in for DatabaseService: answers by recognising the SQL each service sends,
 * and records every query and its bound parameters for assertions.
 */
export class FakeDatabase {
  readonly captured: CapturedQuery[] = [];
  alertStatus = 'OPEN';
  isReady = true;

  private paramsOf(p: SqlParams): Record<string, unknown> {
    return Object.fromEntries(p.all().map((x) => [x.name, x.value]));
  }

  async query<T>(text: string, params: SqlParams = new SqlParams()): Promise<T[]> {
    return (await this.execute<T>(text, params)).rows;
  }

  async queryOptional<T>(text: string, params: SqlParams = new SqlParams()): Promise<T[]> {
    return this.query<T>(text, params);
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async execute<T>(text: string, params: SqlParams = new SqlParams()): Promise<QueryResult<T>> {
    const values = this.paramsOf(params);
    this.captured.push({ text, params: values });
    const rows = (r: unknown[]): QueryResult<T> => ({ rows: r as T[], rowsAffected: r.length });

    if (text.includes('FROM ops.user_scope WHERE LOWER(user_id)')) {
      const id = String(Object.values(values)[0]);
      return rows(PERSONAS.filter((p) => p.user_id === id));
    }
    if (text.includes('FROM ops.user_scope ORDER BY')) return rows(PERSONAS);
    if (text.includes('FROM ops.location WHERE location_id =')) {
      const loc = LOCATIONS[Number(Object.values(values)[0])];
      return rows(loc ? [loc] : []);
    }
    if (text.includes('AS cur_online')) {
      return rows([{ cur_sales: 4820000, cur_cogs: 2960000, ly_sales: 4621000, cur_all: 4820000, cur_online: 1301400, ly_all: 4621000, ly_online: 1155250 }]);
    }
    if (text.includes('FROM ops.location_daily ld') && text.includes('cur_txn') && !text.includes('WITH sales')) {
      return rows([{ cur_sales: 4820000, cur_txn: 70468, ly_sales: 4621000, ly_txn: 68459 }]);
    }
    if (text.includes("measure = 'gross_margin'")) return rows([{ target: 0.38, last_updated: new Date('2026-12-09T03:00:00Z') }]);
    if (text.includes('WITH sales AS')) {
      return rows([
        { location_id: 101, location_name: 'Bondi Junction', region: 'NSW', format: 'SUPERSTORE', cur_sales: 412000, cur_txn: 5567, cur_visitors: 23200, ly_sales: 380700, ranged: 100, available: 97 },
        { location_id: 102, location_name: 'Parramatta', region: 'NSW', format: 'STANDARD', cur_sales: 198000, cur_txn: 3245, cur_visitors: 19100, ly_sales: 203300, ranged: 100, available: 87 },
      ]);
    }
    if (text.includes('FROM ops.stock_alert a') && text.includes('WHERE a.alert_id =')) {
      return rows([
        {
          alert_id: 7, product_id: 'P000123', product_name: 'Air fryer 5L', category: 'Kitchen', location_id: 101, location_name: 'Bondi Junction',
          on_hand: 4, days_left: 0.8, incoming_qty: null, incoming_date: null, issue: 'STOCK_OUT_RISK', priority: 1, action_type: 'TRANSFER',
          suggested_action: 'Transfer 40 from Sydney DC', status: this.alertStatus, status_reason: null, created_at: new Date('2026-12-09T01:00:00Z'),
          decided_by: null, decided_at: null, low_confidence: 0,
        },
      ]);
    }
    if (text.startsWith('UPDATE ops.stock_alert')) {
      this.alertStatus = String(Object.values(values)[0]);
      return { rows: [], rowsAffected: 1 };
    }
    if (text.includes('FROM mart.customer_segment_summary')) {
      return rows([
        { segment: 'VALUE_SHOPPERS', customers: 398000, sales_share: 0.22, avg_annual_spend: 340, visits_per_year: 6, trend: 'STABLE' },
        { segment: 'LOYAL_FAMILIES', customers: 212000, sales_share: 0.31, avg_annual_spend: 890, visits_per_year: 14, trend: 'GROWING' },
        { segment: 'STYLE_SEEKERS', customers: 42, sales_share: 0.01, avg_annual_spend: 620, visits_per_year: 9, trend: 'GROWING' },
      ]);
    }
    if (text.includes('INSERT INTO audit.') || text.startsWith('UPDATE audit.')) return { rows: [], rowsAffected: 1 };
    return rows([]);
  }

  queriesMatching(fragment: string): CapturedQuery[] {
    return this.captured.filter((q) => q.text.includes(fragment));
  }
}
