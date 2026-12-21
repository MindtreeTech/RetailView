import { Inject, Injectable, OnApplicationShutdown, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import sql from 'mssql';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { logger } from '../common/json-logger';
import { SqlParams } from './sql-params';

/** SQL Server error 208: invalid object name (e.g. a dbt mart table that has not been built yet). */
export const SQL_INVALID_OBJECT = 208;

export interface QueryResult<T> {
  rows: T[];
  rowsAffected: number;
}

/**
 * Thin wrapper over an mssql connection pool. Connects in the background with retry, so the API
 * starts (and reports health) before the database is ready; queries fail fast with 503 until then.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private pool: sql.ConnectionPool | null = null;
  private connecting: Promise<void> | null = null;
  private stopped = false;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onModuleInit(): void {
    this.connecting = this.connectWithRetry();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.pool) await this.pool.close().catch(() => undefined);
  }

  get isReady(): boolean {
    return !!this.pool?.connected;
  }

  private async connectWithRetry(): Promise<void> {
    const { db } = this.config;
    let attempt = 0;
    while (!this.stopped) {
      attempt += 1;
      try {
        const pool = new sql.ConnectionPool({
          server: db.host,
          port: db.port,
          database: db.database,
          user: db.user,
          password: db.password,
          options: { encrypt: db.encrypt, trustServerCertificate: db.trustServerCertificate, appName: 'retailview-api' },
          pool: { max: db.poolMax, min: 0, idleTimeoutMillis: 30000 },
          requestTimeout: 30000,
          connectionTimeout: 15000,
        });
        pool.on('error', (err: Error) => logger.error({ msg: 'database pool error', error: err.message }, undefined, 'Database'));
        await pool.connect();
        this.pool = pool;
        logger.log({ msg: 'database connected', host: db.host, database: db.database, attempt }, 'Database');
        return;
      } catch (err) {
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
        logger.warn(
          { msg: 'database not ready, retrying', attempt, delayMs: delay, error: (err as Error).message },
          'Database',
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  private requirePool(): sql.ConnectionPool {
    if (!this.pool || !this.pool.connected) {
      throw new ServiceUnavailableException('Database is not available yet, please retry shortly');
    }
    return this.pool;
  }

  async query<T = Record<string, unknown>>(text: string, params: SqlParams = new SqlParams()): Promise<T[]> {
    return (await this.execute<T>(text, params)).rows;
  }

  async execute<T = Record<string, unknown>>(text: string, params: SqlParams = new SqlParams()): Promise<QueryResult<T>> {
    const request = this.requirePool().request();
    for (const p of params.all()) request.input(p.name, p.type as sql.ISqlType, p.value);
    const result = await request.query<T>(text);
    return {
      rows: (result.recordset ?? []) as T[],
      rowsAffected: (result.rowsAffected ?? []).reduce((a, b) => a + b, 0),
    };
  }

  /** Like query(), but returns [] when a referenced table does not exist yet (e.g. dbt has not run). */
  async queryOptional<T = Record<string, unknown>>(text: string, params: SqlParams = new SqlParams()): Promise<T[]> {
    try {
      return await this.query<T>(text, params);
    } catch (err) {
      if ((err as { number?: number }).number === SQL_INVALID_OBJECT) {
        logger.warn({ msg: 'table not available yet', error: (err as Error).message }, 'Database');
        return [];
      }
      throw err;
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }
}
