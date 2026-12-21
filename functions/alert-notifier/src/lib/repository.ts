import sql from 'mssql';
import type { NotifierConfig } from './config';
import { MAX_NOTIFY_PRIORITY } from './planner';
import type { PendingAlert, ScopeEntry } from './types';

let poolPromise: Promise<sql.ConnectionPool> | null = null;

/** Shared pool across invocations of the same host process. */
export function getPool(config: NotifierConfig): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool({
      server: config.db.host,
      port: config.db.port,
      database: config.db.database,
      user: config.db.user,
      password: config.db.password,
      options: { encrypt: config.db.encrypt, trustServerCertificate: config.db.trustServerCertificate, appName: 'retailview-alert-notifier' },
      pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
    });
    poolPromise = pool.connect().catch((err: Error) => {
      poolPromise = null; // retry on the next invocation
      throw err;
    });
  }
  return poolPromise;
}

export async function loadPendingAlerts(pool: sql.ConnectionPool, batchSize: number): Promise<PendingAlert[]> {
  const result = await pool
    .request()
    .input('batch', sql.Int, batchSize)
    .input('maxPriority', sql.TinyInt, MAX_NOTIFY_PRIORITY)
    .query(`
      SELECT TOP (@batch) a.alert_id, a.product_id, p.product_name, a.location_id, l.location_name, l.region, l.location_type,
             a.issue, a.priority, a.on_hand, a.days_left, a.suggested_action
        FROM ops.stock_alert a
        JOIN ops.location l ON l.location_id = a.location_id
        LEFT JOIN ops.product p ON p.product_id = a.product_id
       WHERE a.status = 'OPEN' AND a.priority <= @maxPriority AND a.notified_at IS NULL
       ORDER BY a.priority, a.days_left, a.alert_id`);
  return result.recordset.map((r) => ({
    alertId: Number(r.alert_id),
    productId: r.product_id,
    productName: r.product_name,
    locationId: r.location_id,
    locationName: r.location_name,
    region: r.region,
    locationType: r.location_type,
    issue: r.issue,
    priority: Number(r.priority),
    onHand: Number(r.on_hand),
    daysLeft: r.days_left === null ? null : Number(r.days_left),
    suggestedAction: r.suggested_action,
  }));
}

export async function loadDirectory(pool: sql.ConnectionPool): Promise<ScopeEntry[]> {
  const result = await pool.request().query(`
    SELECT user_id, display_name, email, role, scope_type, scope_value
      FROM ops.user_scope
     WHERE role IN ('STORE_MANAGER', 'REGIONAL_MANAGER', 'SUPPLY_CHAIN_PLANNER')`);
  return result.recordset.map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    email: r.email,
    role: r.role,
    scopeType: r.scope_type,
    scopeValue: r.scope_value,
  }));
}

/** Marks alerts as notified; only alerts still un-notified are touched (safe if two runs overlap). */
export async function markNotified(pool: sql.ConnectionPool, alertIds: number[]): Promise<number> {
  let updated = 0;
  for (let i = 0; i < alertIds.length; i += 500) {
    const chunk = alertIds.slice(i, i + 500);
    const req = pool.request();
    const names = chunk.map((id, j) => {
      req.input(`id${j}`, sql.BigInt, id);
      return `@id${j}`;
    });
    const res = await req.query(
      `UPDATE ops.stock_alert SET notified_at = SYSUTCDATETIME() WHERE notified_at IS NULL AND alert_id IN (${names.join(', ')})`,
    );
    updated += res.rowsAffected.reduce((a, b) => a + b, 0);
  }
  return updated;
}
