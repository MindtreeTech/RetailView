import { app, InvocationContext, Timer } from '@azure/functions';
import { loadConfig } from '../lib/config';
import { createSmtpSender } from '../lib/mailer';
import { getPool, loadDirectory, loadPendingAlerts, markNotified } from '../lib/repository';
import { runNotifier } from '../lib/run';

const config = loadConfig();
const sender = createSmtpSender(config);

/**
 * Stock alert notifier (BE-12). Runs on NOTIFY_SCHEDULE (NCRONTAB, default every minute in compose),
 * reads new OPEN alerts written by the Databricks alert job and emails the responsible people.
 * It only reads alerts and sets notified_at: it never changes alert decisions or purchase orders.
 */
export async function alertNotifier(timer: Timer, context: InvocationContext): Promise<void> {
  if (timer.isPastDue) context.warn('timer is past due, running now');
  const pool = await getPool(config);
  await runNotifier({
    loadPendingAlerts: () => loadPendingAlerts(pool, config.batchSize),
    loadDirectory: () => loadDirectory(pool),
    markNotified: (ids) => markNotified(pool, ids),
    sender,
    portalUrl: config.portalUrl,
    sendRetries: config.sendRetries,
    log: {
      info: (msg, data) => context.log(JSON.stringify({ msg, ...data })),
      warn: (msg, data) => context.warn(JSON.stringify({ msg, ...data })),
      error: (msg, data) => context.error(JSON.stringify({ msg, ...data })),
    },
  });
}

app.timer('alertNotifier', {
  schedule: '%NOTIFY_SCHEDULE%',
  runOnStartup: false,
  useMonitor: true,
  handler: alertNotifier,
});
