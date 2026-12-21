export type AuthMode = 'dev' | 'entra';

export interface AppConfig {
  port: number;
  db: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    encrypt: boolean;
    trustServerCertificate: boolean;
    poolMax: number;
  };
  redisUrl: string | null;
  cacheTtlSeconds: number;
  auth: {
    mode: AuthMode;
    devSecret: string;
    devTokenTtlSeconds: number;
    entraTenantId: string;
    entraAudience: string;
    entraClientId: string;
  };
  corsOrigins: string[];
  powerBi: {
    workspaceId: string;
    enabled: boolean;
  };
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const mode = (env.AUTH_MODE ?? 'dev').toLowerCase();
  if (mode !== 'dev' && mode !== 'entra') {
    throw new Error(`AUTH_MODE must be "dev" or "entra", got "${env.AUTH_MODE}"`);
  }
  const config: AppConfig = {
    port: int(env.PORT, 3000),
    db: {
      host: env.RV_DB_HOST ?? 'localhost',
      port: int(env.RV_DB_PORT, 1433),
      database: env.RV_DB_NAME ?? 'RetailView',
      user: env.RV_API_DB_USER ?? 'rv_api',
      password: env.RV_API_DB_PASSWORD ?? 'RvLocal#Api2026',
      // Azure SQL requires encryption; the local container uses a self-signed certificate.
      encrypt: bool(env.RV_DB_ENCRYPT, true),
      trustServerCertificate: bool(env.RV_DB_TRUST_SERVER_CERTIFICATE, true),
      poolMax: int(env.RV_DB_POOL_MAX, 20),
    },
    redisUrl: env.REDIS_URL ? env.REDIS_URL : null,
    cacheTtlSeconds: int(env.CACHE_TTL_SECONDS, 60),
    auth: {
      mode,
      devSecret: env.JWT_DEV_SECRET ?? 'local-dev-only-change-me',
      devTokenTtlSeconds: int(env.JWT_DEV_TTL_SECONDS, 8 * 3600),
      entraTenantId: env.ENTRA_TENANT_ID ?? '',
      entraAudience: env.ENTRA_API_AUDIENCE ?? '',
      entraClientId: env.ENTRA_CLIENT_ID ?? '',
    },
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:4200')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    powerBi: {
      workspaceId: env.POWERBI_WORKSPACE_ID ?? '',
      enabled: bool(env.POWERBI_ENABLED, false),
    },
  };
  if (config.auth.mode === 'entra' && (!config.auth.entraTenantId || !config.auth.entraAudience)) {
    throw new Error('AUTH_MODE=entra requires ENTRA_TENANT_ID and ENTRA_API_AUDIENCE');
  }
  return config;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
