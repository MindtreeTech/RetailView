export interface NotifierConfig {
  db: { host: string; port: number; database: string; user: string; password: string; encrypt: boolean; trustServerCertificate: boolean };
  smtp: { host: string; port: number; secure: boolean; user?: string; password?: string };
  from: string;
  portalUrl: string;
  batchSize: number;
  sendRetries: number;
}

const int = (v: string | undefined, d: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
};
const bool = (v: string | undefined, d: boolean) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(v.toLowerCase()));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NotifierConfig {
  return {
    db: {
      host: env.RV_DB_HOST ?? 'localhost',
      port: int(env.RV_DB_PORT, 1433),
      database: env.RV_DB_NAME ?? 'RetailView',
      user: env.RV_NOTIFIER_DB_USER ?? 'rv_notifier',
      password: env.RV_NOTIFIER_DB_PASSWORD ?? 'RvLocal#Ntf2026',
      encrypt: bool(env.RV_DB_ENCRYPT, true),
      trustServerCertificate: bool(env.RV_DB_TRUST_SERVER_CERTIFICATE, true),
    },
    smtp: {
      host: env.SMTP_HOST ?? 'localhost',
      port: int(env.SMTP_PORT, 1025),
      secure: bool(env.SMTP_SECURE, false),
      user: env.SMTP_USER || undefined,
      password: env.SMTP_PASSWORD || undefined,
    },
    from: env.NOTIFY_FROM ?? 'alerts@retailview.local',
    portalUrl: env.PORTAL_URL ?? 'http://localhost:4200',
    batchSize: int(env.NOTIFY_BATCH_SIZE, 500),
    sendRetries: int(env.NOTIFY_SEND_RETRIES, 3),
  };
}
