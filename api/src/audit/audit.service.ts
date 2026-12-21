import { Global, Injectable, Module } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { logger } from '../common/json-logger';

export type AuditAction = 'ALERT_DECISION' | 'EXPORT' | 'EXPORT_REQUEST' | 'EXPORT_APPROVAL' | 'CUSTOMER_VIEW';

/** Writes to audit.event_log (forwarded to Sentinel in production). Never include personal identifiers in details. */
@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  async record(userId: string, action: AuditAction, entity: string, entityId: string | null, details?: Record<string, unknown>): Promise<void> {
    const p = new SqlParams();
    await this.db.query(
      `INSERT INTO audit.event_log (user_id, action, entity, entity_id, details)
       VALUES (${p.str(userId, 100)}, ${p.str(action, 50)}, ${p.str(entity, 50)}, ${entityId === null ? 'NULL' : p.str(entityId, 100)},
               ${details ? p.str(JSON.stringify(details).slice(0, 2000), 2000) : 'NULL'})`,
      p,
    );
  }

  /** Best-effort variant for read audits: failure is logged but does not fail the request. */
  async recordQuietly(userId: string, action: AuditAction, entity: string, entityId: string | null, details?: Record<string, unknown>): Promise<void> {
    try {
      await this.record(userId, action, entity, entityId, details);
    } catch (err) {
      logger.error({ msg: 'audit write failed', action, entity, error: (err as Error).message }, undefined, 'Audit');
    }
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
